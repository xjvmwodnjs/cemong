'use strict';
// 사내 착륙 점검. 받은 키트가 이 PC와 사내 환경에서 쓸 준비가 됐는지 관문별로 보고, 막힌 곳과 다음 할 일을 알려준다.
// 앱 코드와 설정은 고치지 않는다. 사내 AI는 --ai를 붙였을 때만 부른다.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { maskText } = require('../app/main/log');
const { createChecks, ok, fail, skip } = require('./landing/checks');
const { runConformance } = require('./landing/conformance');
const { kitGate, pcGate } = require('./landing/pc');
const { filesGate, loadLanding, exportPolicy, writePolicy } = require('./landing/files');
const { connectionsGate } = require('./landing/network');
const { teamGate } = require('./landing/team');
const { checkSealed } = require('./landing/sealed');
const { readSheet } = require('./align/sheet');
const { askLlm } = require('../work/lib/try');

const ROOT = path.resolve(__dirname, '..');
const PASS_RATE = 0.8; // docs/EVAL.md의 기준(35문항 중 28개)
const TAG = { ok: '정상', warn: '주의', fail: '막힘', skip: '건너뜀' };

const HELP = `사내 착륙 점검
  landing.cmd                  사내 AI를 부르지 않고 전부 점검 (1~3분)
  landing.cmd --ai             사내 AI까지 점검 (AI를 5~8번 부름)
  landing.cmd --quick          앱 자체 시험은 빼고 점검 (1분 안팎)
  landing.cmd --only=pc,files  고른 관문만: ${'kit pc files opencode ai team links tests quality'}
  landing.cmd --sealed=파일    문서 보안(DRM)이 걸린 파일이 사내 OpenCode로 열리는지만 점검 (AI도 안 부르고 내용도 안 보여 줘요)
  landing.cmd --export-policy  지금 이 PC의 설정으로 팀용 policy.json 만들기
결과는 landing-report.md와 landing-report.json에 저장돼요.`;

// 기계가 볼 수 없어 사람이 확인하고 남길 일. 넷째 값은 맞춤표 [확인받은 것]의 칸 이름이다.
const MANUAL = [
  ['보안 담당', '서명 없는 실행 파일과 데이터 흐름을 검토했다', 'docs/SECURITY.md', '실행 파일과 데이터 흐름'],
  ['AI 운영 담당', '다른 프로그램이 사내 OpenCode를 불러 써도 된다', 'docs/OPENCODE_SETUP.md', 'OpenCode 불러 쓰기'],
  ['AI 운영 담당', '분당 호출 한도가 쓸 사람 수에 맞는다', 'policy.json의 opencode.maxCallsPerMinute', '분당 한도'],
  ['팀장', '무엇을 보고 저장하는지 팀원에게 알렸다', 'docs/PRIVACY.md', '팀원에게 알림'],
  ['시험하는 사람', '실제 메일 파일 3개를 끌어다 놓아 요약이 나온다', 'docs/CHECKLIST.md', '메일 파일 시험'],
  ['시험하는 사람', '캐릭터를 끌고, 빠른 창 단축키를 누르고, 승인·거절을 직접 눌러 봤다', 'docs/CHECKLIST.md', '캐릭터와 승인 시험'],
  ['시험하는 사람', '모니터 배율 125·150%와 모니터 2대에서 제자리에 보인다', 'docs/CHECKLIST.md', '모니터 시험'],
  ['팀장', '2~3명이 2주 먼저 써 보기로 했다', 'docs/DEPLOY.md', '먼저 써 볼 사람']
];

function readArgs(argv) {
  const known = ['--ai', '--quick', '--export-policy', '--help'];
  const value = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const wrong = argv.filter((a) => !known.includes(a) && !/^--(only|data|dir|report|sealed)=./.test(a));
  if (wrong.length) throw new Error(`모르는 옵션이에요: ${wrong.join(' ')}\n\n${HELP}`);
  const only = value('only')?.split(',').filter(Boolean);
  const names = Object.keys(GATES);
  if (only?.some((id) => !names.includes(id))) throw new Error(`관문 이름은 ${names.join(', ')} 가운데 골라요.`);
  return {
    ai: argv.includes('--ai') || Boolean(only?.includes('ai')), quick: argv.includes('--quick'), help: argv.includes('--help'), exportPolicy: argv.includes('--export-policy'), only, sealed: value('sealed'),
    dataDir: path.resolve(value('data') || path.join(process.env.APPDATA || '', 'CEmong')), dir: path.resolve(value('dir') || ROOT), reportDir: value('report') && path.resolve(value('report'))
  };
}

function runApp(args, env, ms) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env, windowsHide: true });
    let out = '';
    for (const s of [child.stdout, child.stderr]) { s.setEncoding('utf8'); s.on('data', (d) => { out = (out + d).slice(-200000); }); }
    const timer = setTimeout(() => child.kill(), ms);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 1, out: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function testsGate({ check }) {
  await check('unit', '자동 시험', async () => {
    const r = await runApp(['--test', '--test-timeout=120000', 'tests/*.test.js'], { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, 300000);
    const count = (word) => Number(r.out.match(new RegExp(`^(?:ℹ|#) ${word} (\\d+)`, 'm'))?.[1] || 0);
    const names = [...new Set([...r.out.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]))];
    return r.code === 0 && count('pass') ? ok(`${count('pass')}개 모두 통과`) : fail(`${count('fail') || '여러'}개 실패: ${names.slice(0, 3).join(' / ') || r.out.trim().split('\n').at(-1)?.slice(0, 160)}`, 'test.cmd를 돌려 전체 내용을 봐요. 코드를 고친 뒤라면 그 변경부터 되돌려 봐요.');
  }, 310000);
  await check('smoke', '앱 켜서 화면 돌려 보기', async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const r = await runApp(['.', '--demo', '--smoke'], env, 180000);
    return r.code === 0 && r.out.includes('SMOKE OK') ? ok('대화·승인·팀·설정 화면 정상') : fail(r.out.trim().split('\n').slice(-3).join(' / ').slice(0, 240) || `종료 코드 ${r.code}`, '창이 아예 안 뜨면 보안 프로그램의 차단 기록을, 원격 PC라면 화면 가속 설정을 확인해요.');
  }, 190000);
}

function latestQuality(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse(); } catch { return null; }
  for (const name of names) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (r.manifest.mode !== 'mock' && r.summary?.total >= 20 && r.rows.length === r.manifest.jobs.length) return { ...r.summary, model: r.manifest.model, at: name.slice(0, 10) };
    } catch { /* 쓰다 만 결과는 넘어간다 */ }
  }
  return null;
}

async function qualityGate({ check }) {
  await check('quality', '질문 35개로 답 품질 재기', () => {
    const q = latestQuality(path.join(ROOT, 'eval', 'results'));
    if (!q) return skip('아직 안 쟀음. 사내 AI가 연결되면 eval.cmd를 한 번 돌려요(10~20분, AI를 45번쯤 부름)');
    const text = `${q.at} · ${q.model} · ${q.passed}/${q.total} · 평균 ${(q.averageMs / 1000).toFixed(1)}초`;
    return q.passRate >= PASS_RATE ? ok(text) : fail(`${text} (기준 ${Math.ceil(q.total * PASS_RATE)}개)`, 'eval/results의 최근 .md에서 실패한 문항을 보고 docs/EVAL.md의 순서로 고쳐요.');
  });
}

// 그림을 보는 모델. 없어도 되는 것이라 없으면 건너뛴다.
async function imageGate({ options, add }) {
  for (const item of await (options.askLlm || askLlm)(ROOT, 'image')) add(item.status === 'warn' ? { ...item, ...skip(`${item.detail}. 그림 속 글자는 이 PC에서 읽어요`) } : item);
}

async function openCodeGate({ landing, options, add }) {
  const { engine, opencode } = landing.config.get();
  if (engine.kind !== 'opencode') {
    add({ id: 'opencode', label: '사내 OpenCode', ...skip('사내 LLM API로 대화하는 설정이라 건너뜀') });
    if (options.ai) for (const item of await (options.askLlm || askLlm)(ROOT)) add({ ...item, label: `사내 LLM API: ${item.label}` }); // 로그인과 키는 앱만 열 수 있어 앱이 부른다
    if (options.ai) await imageGate({ options, add });
    return;
  }
  const r = await runConformance({ opencode, fake: options.gates.includes('opencode'), real: options.ai, onItem: add });
  options.facts = r.facts;
  if (options.ai) await imageGate({ options, add });
}

// 순서가 곧 착륙 순서다. 앞이 막히면 뒤도 대개 막힌다.
const GATES = {
  kit: ['받은 파일', kitGate],
  pc: ['이 PC', pcGate],
  files: ['팀 설정 파일', filesGate],
  opencode: ['사내 OpenCode', openCodeGate],
  ai: ['사내 AI', null], // OpenCode 관문에서 이어서 본다
  team: ['팀 공유 폴더', teamGate],
  links: ['사내 연결', connectionsGate],
  tests: ['앱 자체 시험', testsGate],
  quality: ['답 품질', qualityGate]
};

async function runLanding(options, { onItem = () => {}, onStage = () => {} } = {}) {
  const landing = loadLanding(options);
  const all = [];
  options.gates = (options.only || Object.keys(GATES)).filter((id) => !(options.quick && id === 'tests') && (id !== 'ai' || options.ai));
  const proxied = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].some((k) => process.env[k] || process.env[k.toLowerCase()]);
  const patterns = landing.config.policy().redactPatterns || [];
  const hide = (text) => maskText(text, { extraPatterns: patterns });
  for (const [id, [title, gate]] of Object.entries(GATES)) {
    const wanted = options.gates.includes(id) || (id === 'opencode' && options.gates.includes('ai'));
    if (!wanted || !gate) continue;
    onStage(title);
    const add = (item) => { const row = { fix: '', ms: 0, ...item, gate: id, stage: title, detail: hide(item.detail || ''), ...(item.fix ? { fix: hide(item.fix) } : {}) }; all.push(row); onItem(row); };
    const { check } = createChecks(add);
    // 관문 하나가 뜻밖에 멈춰도 나머지를 마저 보고 보고서를 남긴다.
    try { await gate({ check: (key, label, fn, ms) => check(key, title, label, fn, ms), add, landing, options, root: ROOT, dataDir: options.dataDir, proxied }); } catch (e) {
      add({ id: `${id}_crash`, label: '점검을 끝내지 못함', ...fail(e.message || String(e), '임시 폴더(%TEMP%)와 이 폴더에 쓸 수 있는지 확인하고 다시 돌려요. 계속되면 이 줄을 담당자에게 보내요.') });
    }
  }
  return { items: all, facts: options.facts || {}, gates: options.gates };
}

const count = (items, status) => items.filter((i) => i.status === status).length;
function verdict(items) {
  const blocked = items.find((i) => i.status === 'fail');
  const careful = items.find((i) => i.status === 'warn' && i.fix);
  if (blocked) return { ready: false, line: `막힌 곳 ${count(items, 'fail')}개`, next: `[${blocked.stage} · ${blocked.label}] ${blocked.fix || blocked.detail}` };
  if (careful) return { ready: true, line: `막힌 곳 없음, 살펴볼 곳 ${count(items, 'warn')}개`, next: `[${careful.stage} · ${careful.label}] ${careful.fix}` };
  return { ready: true, line: '모두 정상', next: '사람이 확인할 일을 마치고 2~3명부터 시작해요.' };
}

// 맞춤표에 적어 둔 답. 표가 없거나 읽지 못하면 빈칸으로 둔다.
function confirmed(dir) {
  try { return readSheet(dir)?.values['확인받은 것'] || {}; } catch { return {}; }
}

function report({ items, facts, gates }, { version, at, answers = {} }) {
  const v = verdict(items);
  const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const notRun = Object.keys(GATES).filter((id) => !gates.includes(id)).map((id) => GATES[id][0]);
  const md = [
    '# CE몽 사내 착륙 점검 결과', '',
    `- 점검한 때: ${at}`, `- 버전: ${version}${facts.version ? ` · OpenCode ${facts.version}` : ''}`,
    `- 결과: **${v.line}** (정상 ${count(items, 'ok')} · 주의 ${count(items, 'warn')} · 막힘 ${count(items, 'fail')} · 건너뜀 ${count(items, 'skip')})`,
    `- 다음 할 일: ${v.next}`, ...(notRun.length ? [`- 이번에 안 본 관문: ${notRun.join(', ')}`] : []), '',
    '| 관문 | 항목 | 결과 | 내용 | 할 일 |', '|---|---|---|---|---|',
    ...items.map((i) => `| ${i.stage} | ${cell(i.label)} | ${TAG[i.status]} | ${cell(i.detail)} | ${cell(i.fix || '')} |`), '',
    '## 사람이 확인할 일', '', '맞춤표(align/맞춤표.txt)의 [확인받은 것]에 맡은 일과 날짜를 적으면 여기에 옮겨져요. 모두 채워지면 나눠줘도 좋아요.', '',
    ...MANUAL.map(([who, what, where, key]) => `- [${answers[key] ? 'x' : ' '}] **${who}** · ${what} (${where}) — 맡은 일/날짜: ${answers[key] ? cell(answers[key].text) : ''}`), '',
    '이 보고서에는 대화 내용과 비밀값이 들어 있지 않아요. 사용자 폴더 이름과 연락처 모양은 가렸어요.', ''
  ].join('\n');
  return { md, json: { schema: 1, version, at, ready: v.ready, next: v.next, facts, gates, items, manual: MANUAL.map(([who, what, where, key]) => ({ who, what, where, done: Boolean(answers[key]), ...(answers[key] ? { date: answers[key].date } : {}) })) } };
}

function save({ md, json }, dirs) {
  for (const dir of dirs.filter(Boolean)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'landing-report.md'), md, 'utf8');
      fs.writeFileSync(path.join(dir, 'landing-report.json'), JSON.stringify(json, null, 2) + '\n', 'utf8');
      return path.join(dir, 'landing-report.md');
    } catch { /* 읽기 전용이면 다음 폴더에 쓴다 */ }
  }
  return null;
}

async function main(argv) {
  const options = readArgs(argv);
  if (options.help) { console.log(HELP); return 0; }
  if (options.exportPolicy) {
    const { config } = loadLanding(options);
    if (config.policy().broken) throw new Error('지금 있는 policy.json에 오류가 있어요. 먼저 landing.cmd --only=files로 고칠 곳을 확인해요.');
    const { policy, notes } = exportPolicy(config.get());
    const name = writePolicy({ dir: options.dir, policy });
    console.log(`만들었어요: ${name}${name === 'policy.json' ? '' : ' (이미 있는 policy.json은 그대로 뒀어요. 비교해서 옮겨요)'}\n개인 설정(이름, 말투, 캐릭터, 내 폴더)은 넣지 않았어요.${notes.map((n) => `\n- ${n}`).join('')}\n나눠주기 전에 landing.cmd --only=files로 확인해요.`);
    return 0;
  }
  const print = (i) => console.log(`  [${TAG[i.status]}] ${i.label}: ${i.detail}${i.fix ? `\n         → ${i.fix}` : ''}`);
  if (options.sealed) { const seen = []; await checkSealed({ file: options.sealed, config: loadLanding(options).config.get(), add: (i) => { seen.push(i); print(i); } }); return seen.some((i) => i.status === 'fail') ? 1 : 0; }
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  console.log(`CE몽 v${version} 사내 착륙 점검${options.ai ? '' : ' (사내 AI는 부르지 않아요. 부르려면 --ai)'}`);
  const result = await runLanding(options, {
    onStage: (title) => console.log(`\n■ ${title}`),
    onItem: print
  });
  const at = new Date().toLocaleString('sv-SE').slice(0, 16);
  const file = save(report(result, { version, at, answers: confirmed(options.dir) }), [options.reportDir, options.dir, options.dataDir]);
  const v = verdict(result.items);
  console.log(`\n결과: ${v.line}\n다음 할 일: ${v.next}\n${file ? `보고서: ${file}` : '보고서를 저장하지 못했어요. 위 내용을 복사해요.'}`);
  return v.ready ? 0 : 1;
}

module.exports = { readArgs, runLanding, verdict, report, latestQuality, GATES, MANUAL };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
}
