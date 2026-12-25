'use strict';
// 사내 맞춤 도구. 맞춤표 한 장(align/맞춤표.txt)을 채우면 팀 설정과 사내 연결 파일을 만들어 준다. 코드는 고치지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { readSheet, render, DIR, FILE } = require('./align/sheet');
const { SECTIONS } = require('./align/fields');
const { build, digest } = require('./align/build');
const { readFileIn } = require('./align/links');
const { readApi } = require('./align/openapi');
const { letters } = require('./align/ask');
const { validate } = require('./specs-validate');
const { readRule } = require('../app/main/sync/rules');
const { normalize } = require('../app/main/integrations/schema');
const { fromOpencode } = require('../app/main/integrations/fromOpencode');
const { runInApp } = require('../work/lib/try');

const ROOT = path.resolve(__dirname, '..');
const HELP = `사내 맞춤 도구
  align.cmd                     맞춤표를 만들어요. 이미 있으면 무엇이 바뀌는지 보여 줘요(파일은 그대로)
  align.cmd show                위와 같아요. 창이 멈춰 기다리지 않아요(사내 AI가 부를 때)
  align.cmd apply               맞춤표대로 policy.json과 connections.json을 만들어요
  align.cmd apply --again=mail  손으로 고친 연결도 맞춤표 값으로 다시 만들어요
  align.cmd ask                 비어 있는 칸을 담당자에게 물어볼 글로 만들어요
  align.cmd api 문서.json       API 문서에 어떤 기능이 있는지 봐요
  align.cmd fit mail            연결을 한 번 불러 자동으로 가져올 칸을 맞춰요
  align.cmd mcp opencode.json   OpenCode에 적어 둔 MCP 연결을 가져와요
  align.cmd sheet               새 버전에서 늘어난 칸을 내 맞춤표에 더해요
값은 모두 align 폴더에 있어요. 새 버전을 받으면 align 폴더, policy.json, connections.json을 옮겨요.`;

const stampOf = (d = new Date()) => d.toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-');
const at = (root, ...p) => path.join(root, ...p);

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw new Error(`${path.basename(file)}을 읽지 못했어요(${e.code}).`); }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new Error(`${path.basename(file)}의 문법이 깨져 있어요: ${e.message.slice(0, 120)}. 고치거나 다른 이름으로 바꾼 뒤 다시 해요.`); }
}
// 쓰다 만 파일이 남지 않게 옆에 쓴 뒤 이름을 바꾼다.
function writeSafe(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, text, 'utf8');
  try { fs.renameSync(temp, file); } catch (e) { fs.rmSync(temp, { force: true }); throw new Error(`${path.basename(file)}을 쓰지 못했어요(${e.code}). 다른 프로그램이 열고 있으면 닫아요.`); }
}
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
function keepCopy(root, names) {
  const dir = at(root, DIR, '사본', stampOf());
  for (const name of names) { const from = at(root, name); if (!fs.existsSync(from)) continue; fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(from, path.join(dir, path.basename(name))); }
  return fs.existsSync(dir) ? path.relative(root, dir) : '';
}
const readLast = (root) => { try { return JSON.parse(fs.readFileSync(at(root, DIR, '.last.json'), 'utf8')); } catch { return {}; } };

function compute(root, sheet, again) {
  const r = build({ sheet, root, policy: readJson(at(root, 'policy.json')), connections: readJson(at(root, 'connections.json')), last: readLast(root), again });
  const schema = (name) => JSON.parse(fs.readFileSync(at(ROOT, 'specs', name), 'utf8'));
  // 쓰기 전에 앱과 같은 눈으로 한 번 더 본다. 규격에 안 맞는 파일은 만들지 않는다.
  if (r.policy) r.problems.push(...validate(schema('policy.schema.json'), r.policy).map((e) => `policy.json ${e}`));
  if (r.connections) {
    r.problems.push(...validate(schema('connections.schema.json'), r.connections).map((e) => `connections.json ${e}`));
    for (const rule of r.connections.sync || []) { try { readRule(rule); } catch (e) { r.problems.push(`connections.json 자동으로 가져오기 ${rule?.id}: ${e.message}`); } }
  }
  return r;
}

function count(sheet) {
  let all = 0;
  let filled = 0;
  for (const s of SECTIONS) {
    const own = sheet.values[s.name] || {};
    // 붙이지 않는 시스템의 빈칸은 세지 않는다.
    if ((s.connection || s.database) && !Object.keys(own).length) continue;
    for (const f of s.fields) { if (s.connection || s.database || f.optional || f.needs ? own[f.key] === undefined : false) continue; all += 1; if (own[f.key] !== undefined) filled += 1; }
  }
  return { all, filled };
}

// '[연결 위키] 같은 말'이 여러 번 나오면 구역 이름만 모아 한 줄로 보여 준다.
function grouped(lines) {
  const by = new Map();
  for (const l of lines) { const m = /^\[([^\]]+)\] ([\s\S]*)$/.exec(l); const k = m ? m[2] : l; if (!by.has(k)) by.set(k, []); if (m) by.get(k).push(m[1]); }
  return [...by].map(([text, names]) => (names.length ? `[${names.join(', ')}] ${text}` : text));
}

function show(sheet, r, say) {
  const { all, filled } = count(sheet);
  say(`맞춤표: ${FILE}  (채운 칸 ${filled}/${all})`);
  const list = (title, items) => { if (items.length) { say(`\n■ ${title}`); items.forEach((x) => say(`  - ${x}`)); } };
  list('고칠 것', [...sheet.problems.map((p) => `${p.line}번째 줄 ${p.text}`), ...r.problems]);
  list('팀 설정(policy.json)에서 바뀌는 것', r.changes.policy);
  list('사내 연결(connections.json)에서 바뀌는 것', r.changes.connections);
  list('그대로 둔 것', r.kept);
  list('알아 둘 것', grouped(r.notes));
  list('아직 부족한 것', r.todo);
}

function openSheet(root) {
  if (process.env.CEMONG_NO_PAUSE || root !== ROOT) return;
  try { spawn('notepad.exe', [at(root, FILE)], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* 메모장이 없으면 직접 연다 */ }
}

function first(root, say) {
  writeSafe(at(root, FILE), render());
  say(`맞춤표를 만들었어요: ${FILE}\n아는 칸만 채우고 저장한 뒤 align.cmd를 다시 실행해요. 모르는 칸은 align.cmd ask가 물어볼 글을 만들어 줘요.`);
  openSheet(root);
  return 0;
}

// 공유 폴더에 팀 파일이 없을 때만 새로 넣는다. 이미 있는 팀 파일은 다른 사람도 쓰고 있어 덮지 않는다.
function writeTeam(root, team, share, say) {
  if (!team) return;
  const text = json(team);
  writeSafe(at(root, DIR, 'team.json'), text);
  const there = share && path.join(share, 'team.json');
  try {
    if (!there || !fs.statSync(share).isDirectory()) throw new Error();
    fs.writeFileSync(there, text, { encoding: 'utf8', flag: 'wx' });
    say('팀 이름, 고객, 분류를 공유 폴더의 team.json에 넣었어요.');
  } catch (e) {
    if (e.code === 'EEXIST') { let old = ''; try { old = json(JSON.parse(fs.readFileSync(there, 'utf8').replace(/^\uFEFF/, ''))); } catch { /* 깨진 파일도 다른 것으로 본다 */ } if (old !== text) say(`공유 폴더에 이미 team.json이 있어 그대로 뒀어요. 바꾸려면 ${path.join(DIR, 'team.json')}과 견줘 직접 고쳐요.`); } else say(`${share ? '공유 폴더에 닿지 않아' : '공유 폴더를 아직 적지 않아'} ${path.join(DIR, 'team.json')}에 만들어 뒀어요. 팀 폴더가 생기면 그 안에 복사해요.`);
  }
}

async function apply(root, again, say) {
  const sheet = readSheet(root);
  if (!sheet) return first(root, say);
  const r = compute(root, sheet, again);
  show(sheet, r, say);
  if (sheet.problems.length || r.problems.length) { say('\n고칠 것이 있어 아무 파일도 바꾸지 않았어요.'); return 1; }
  const changed = [...(r.changes.policy.length ? ['policy.json'] : []), ...(r.changes.connections.length ? ['connections.json'] : [])];
  const copy = changed.length ? keepCopy(root, changed) : '';
  if (changed.includes('policy.json')) { if (r.policy) writeSafe(at(root, 'policy.json'), json(r.policy)); else fs.rmSync(at(root, 'policy.json'), { force: true }); }
  if (changed.includes('connections.json') && r.connections) writeSafe(at(root, 'connections.json'), json(r.connections));
  writeSafe(at(root, DIR, '.last.json'), json(r.last));
  say(changed.length ? `\n${changed.join(', ')}을 새로 썼어요.${copy ? ` 전의 것은 ${copy}에 있어요.` : ''}` : '\n바뀐 것이 없어 파일을 그대로 뒀어요.');
  const team = sheet.values.팀 || {};
  writeTeam(root, r.team, team['공유 폴더'], say);
  after(r, team).forEach((x, i) => say(`${i ? '' : '\n■ 다음에 할 일\n'}  ${i + 1}. ${x}`));
  return 0;
}

function after(r, team) {
  const secrets = r.links.flatMap((l) => { try { const e = normalize(l.entry, l.bucket, 'team', '', false); return ['oauth', 'web'].includes(e.auth.type) ? [`${e.label}: 로그인`] : e.secretSpecs.length ? [`${e.label}: 비밀 칸 ${e.secretSpecs.length}개`] : []; } catch { return []; } });
  const months = team['끝난 과제 보관 개월'];
  return [
    'landing.cmd --only=files,links 로 규격과 주소를 확인해요.',
    ...(r.links.length ? [`run.cmd로 앱을 켜고 설정 → 사내 연결에서 연결마다 "연결 확인"을 눌러 봐요.${secrets.length ? ` 넣을 것이 있는 연결: ${secrets.join(', ')}` : ''}`] : []),
    ...r.links.filter((l) => l.wantsSync).map((l) => (l.sync ? `앱을 끄고 work.cmd try sync:${l.entry.id} 로 ${l.entry.label}이 제대로 오는지 봐요.` : `앱을 끄고 align.cmd fit ${l.entry.id} 로 ${l.entry.label}의 칸을 맞춰요.`)),
    ...(r.links.some((l) => l.entry.for === 'llm') ? ['앱의 설정 → 사내 AI → 고급에서 "사내 API 직접"을 고르고 "연결 확인"을 눌러 사내 LLM API가 답하는지 봐요.'] : []),
    ...(r.links.some((l) => l.entry.for === 'ledger') ? ['앱을 끄고 ledger.cmd check 로 과제 저장 서버가 약속을 지키는지 봐요.', ...(team['공유 폴더'] ? [`공유 폴더에 쌓아 둔 과제 기록이 있으면 옮겨요. 키트의 서버면 서버를 끄고 server.cmd import ${team['공유 폴더']}, 다른 서버면 ledger.cmd backup 사본 "--dir=${team['공유 폴더']}" 다음에 ledger.cmd restore 사본폴더 --yes`] : [])] : []),
    ...(team['팀 이름'] || months !== undefined ? [`관리자가 될 사람이 한 번: ledger.cmd team${team['팀 이름'] ? ` "--name=${team['팀 이름'].replace(/"/g, '')}"` : ''}${months !== undefined ? ` --keep=${months}` : ''} --manager=me`] : []),
    'work.cmd list 에서 답이 채워진 카드를 봐요. 남은 일은 work.cmd next 로 이어 가요.'
  ];
}

function preview(root, say) {
  const sheet = readSheet(root);
  if (!sheet) return first(root, say);
  const r = compute(root, sheet, []);
  show(sheet, r, say);
  if (sheet.problems.length || r.problems.length) { say('\n고칠 것부터 고친 뒤 다시 실행해요.'); return 1; }
  const any = r.changes.policy.length + r.changes.connections.length;
  say(any ? '\n이대로 쓰려면 align.cmd apply' : `\n지금 파일과 맞춤표가 같아요.${r.todo.length ? '' : ' 더 채울 것이 있으면 맞춤표에 적고 다시 실행해요.'}`);
  return 0;
}

function ask(root, say) {
  const text = letters(readSheet(root));
  if (!text) { say('물어볼 것이 없어요. 모두 채워져 있어요.'); return 0; }
  const file = path.join(DIR, '물어볼것.txt');
  writeSafe(at(root, file), `\uFEFF${text}`);
  say(`${text}\n저장한 곳: ${file}`);
  return 0;
}

function api(root, name, say) {
  if (!name) throw new Error('문서 파일 이름을 함께 적어요. 예: align.cmd api mail.json');
  const doc = readApi(readFileIn(root, name, 'API 문서'));
  const list = (title, items) => { if (items.length) { say(`\n■ ${title} ${items.length}개`); items.slice(0, 80).forEach((x) => say(`  ${x.tool.name.padEnd(28)} ${x.tool.method.padEnd(6)} ${x.no || x.tool.description}`)); if (items.length > 80) say(`  … ${items.length - 80}개 더`); } };
  say(`${doc.title || name}  로그인: ${doc.login.login || '문서에 없음'}${doc.login.header ? `(헤더 ${doc.login.header})` : ''}`);
  list('읽기(승인 없이)', doc.items.filter((x) => x.read && !x.no));
  list('바꾸거나 보내기(이름을 적었을 때만 넣고, 부를 때마다 승인)', doc.items.filter((x) => !x.read && !x.no));
  list('못 쓰는 것', doc.items.filter((x) => x.no));
  say(`\n쓸 것을 골라 맞춤표의 "쓸 기능"에 이름을 적어요. "API 문서 = ${path.basename(name)}"도 함께 적어요.`);
  return 0;
}

function addConnections(root, change) {
  const file = readJson(at(root, 'connections.json')) || { schema: 1 };
  change(file);
  keepCopy(root, ['connections.json']);
  writeSafe(at(root, 'connections.json'), json(file));
}

function mcp(root, name, say) {
  if (!name) throw new Error('OpenCode 설정 파일을 함께 적어요. 예: align.cmd mcp C:\\일\\opencode.json');
  let config;
  try { config = JSON.parse(readFileIn(root, name, 'OpenCode 설정').replace(/^\uFEFF/, '')); } catch (e) { throw new Error(e instanceof SyntaxError ? '설정 파일이 JSON이 아니에요. 설명 줄(//)이 있으면 지우고 다시 해요.' : e.message); }
  const { mcp: found, skipped } = fromOpencode(config);
  const now = readJson(at(root, 'connections.json')) || {};
  const taken = new Set(['mcp', 'api', 'db'].flatMap((k) => (Array.isArray(now[k]) ? now[k] : []).map((e) => String(e.id).toLowerCase())));
  const fresh = found.filter((e) => !taken.has(e.id));
  for (const e of fresh) normalize(e, 'mcp', 'team', e.id, false);
  if (fresh.length) addConnections(root, (c) => { c.mcp = [...(c.mcp || []), ...fresh]; });
  fresh.forEach((e) => say(`가져옴: ${e.id}${e.secretHeaders || e.secretEnv || e.auth ? ' (키나 로그인은 앱 설정에서 넣어요)' : ''}`));
  found.filter((e) => taken.has(e.id)).forEach((e) => say(`건너뜀: ${e.id}는 이미 있어요.`));
  skipped.forEach((s) => say(`건너뜀: ${s.id} - ${s.reason}`));
  say(fresh.length ? '\nalign.cmd apply 를 한 번 더 하면 허용 주소에도 들어가요. 그다음 앱의 설정 → 사내 연결에서 켜요.' : '\n새로 가져온 것이 없어요.');
  return 0;
}

const KIND = Object.fromEntries(SECTIONS.filter((s) => s.connection && s.sync).map((s) => [s.id, s]));
async function fit(root, id, say, run = runInApp) {
  const known = KIND[id] || readSheet(root)?.sections.find((s) => s.own && readSheet(root).values[s.name]['영문 이름'] === id);
  if (!known) throw new Error(`맞출 수 있는 것: ${Object.keys(KIND).join(', ')} 또는 맞춤표에 직접 더한 연결의 영문 이름`);
  let out = '';
  say('앱을 창 없이 잠깐 켜서 한 번 불러 봐요. 1분쯤 걸려요.');
  await run(root, { name: `fit:${id}`, args: { kind: known.sync, label: known.label } }, (t) => { out = t; });
  const found = /^SYNC (\{.*\})$/m.exec(out);
  say(out.replace(/^SYNC .*$/m, '').trim());
  if (!found) return 1;
  const rule = JSON.parse(found[1]);
  readRule(rule);
  addConnections(root, (c) => { c.sync = [...(c.sync || []).filter((r) => r.id !== id), rule]; });
  const last = readLast(root);
  last.links = { ...last.links, [id]: { ...last.links?.[id], sync: digest(rule), fit: true } };
  writeSafe(at(root, DIR, '.last.json'), json(last));
  say(`\nconnections.json에 저장했어요. work.cmd try sync:${id} 로 제대로 오는지 보고, 앱의 설정 → 사내 연결에서 자동으로 가져오기를 켜요.`);
  return 0;
}

function renew(root, say) {
  const sheet = readSheet(root);
  if (!sheet) return first(root, say);
  if (sheet.problems.length) { sheet.problems.forEach((p) => say(`${p.line}번째 줄 ${p.text}`)); say('\n고칠 것부터 고친 뒤 다시 실행해요.'); return 1; }
  const copy = keepCopy(root, [FILE]);
  writeSafe(at(root, FILE), render(sheet.raw));
  say(`새 모양의 맞춤표로 옮겨 적었어요. 직접 적은 설명 줄(#)은 옮기지 않았어요. 전의 것은 ${copy}에 있어요.`);
  return 0;
}

async function main(argv, { root = ROOT, say = console.log, run } = {}) {
  const [name = '', value, ...rest] = argv.filter((a) => !a.startsWith('--'));
  const options = argv.filter((a) => a.startsWith('--'));
  const again = options.filter((a) => a.startsWith('--again=')).flatMap((a) => a.slice(8).split(',')).map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (options.includes('--help') || name === 'help') { say(HELP); return 0; }
  const wrong = [...options.filter((a) => !/^--again=./.test(a)), ...rest];
  if (wrong.length || !['', 'show', 'apply', 'ask', 'api', 'mcp', 'fit', 'sheet'].includes(name)) throw new Error(`모르는 말이에요: ${wrong[0] || name}\n\n${HELP}`);
  if (name === 'apply') return apply(root, again, say);
  if (name === 'ask') return ask(root, say);
  if (name === 'api') return api(root, value, say);
  if (name === 'mcp') return mcp(root, value, say);
  if (name === 'fit') return fit(root, String(value || '').toLowerCase(), say, run);
  if (name === 'sheet') return renew(root, say);
  return preview(root, say);
}
module.exports = { main, HELP };

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
