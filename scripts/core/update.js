'use strict';
// 새 틀 넣기와 되돌리기. 사내 것(site, 정책, 연결, 맞춤표, 답)은 읽지도 쓰지도 않는다.
// 순서: 온전한지 확인 → 지금 것 보관 → 바꾸기 → 시험 → 하나라도 실패하면 스스로 되돌리기.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EXE, args } = require('../../app/main/powershell');
const { MANIFEST, STATE, isCore, leadsAway, digest, sha, readManifest, compare, fingerprint } = require('./owner');

const { reapply } = require('./fixes');
const HOME = ['work', '.core'];
const stop = (message) => Object.assign(new Error(message), { friendly: true });
const put = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
const drop = (file) => { fs.rmSync(file, { force: true }); try { fs.rmdirSync(path.dirname(file)); } catch { /* 비지 않은 폴더는 둔다 */ } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const numbers = (v) => String(v).split('.').map(Number);
const older = (a, b) => { const [x, y] = [numbers(a), numbers(b)]; for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };

// 압축이면 풀고, 폴더면 그대로. kit-manifest.json이 있는 폴더를 돌려준다.
function open(from, temp) {
  if (!fs.existsSync(from)) throw stop(`그런 파일이나 폴더가 없어요: ${from}`);
  let dir = from;
  if (fs.statSync(from).isFile()) {
    if (!/\.zip$/i.test(from)) throw stop('ZIP 파일이나 푼 폴더를 알려 주세요.');
    fs.rmSync(temp, { recursive: true, force: true });
    const r = spawnSync(EXE, args('-Command', 'Expand-Archive -LiteralPath $env:CORE_ZIP -DestinationPath $env:CORE_OUT -Force'), { windowsHide: true, encoding: 'utf8', env: { ...process.env, CORE_ZIP: from, CORE_OUT: temp } });
    if (r.status !== 0) throw stop('ZIP을 풀지 못했어요. 탐색기에서 직접 푼 뒤 그 폴더를 알려 주세요.');
    dir = temp;
  }
  if (!fs.existsSync(path.join(dir, MANIFEST))) { const inner = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()); if (inner.length === 1) dir = path.join(dir, inner[0].name); }
  return dir;
}

// 들어온 것이 온전한 틀인지, 사내 것을 건드리지 않는지 먼저 다 본다. 하나라도 이상하면 아무것도 바꾸지 않는다.
function inspect(root, dir) {
  const next = readManifest(dir);
  if (!next) throw stop('틀 꾸러미가 아니에요(kit-manifest.json의 core 표가 없음). 0.13.0부터 쓸 수 있어요.');
  const names = Object.keys(next.core);
  const bad = names.filter((rel) => !isCore(rel));
  if (bad.length) throw stop(`틀이 아닌 파일이 들어 있어서 넣지 않았어요: ${bad.slice(0, 3).join(', ')}`);
  const remove = Object.keys(readManifest(root)?.core || {}).filter((rel) => isCore(rel) && !Object.hasOwn(next.core, rel) && fs.existsSync(path.join(root, rel)));
  const away = [...names, ...remove].filter((rel) => leadsAway(root, rel));
  if (away.length) throw stop(`틀 폴더 안에 다른 곳으로 이어진 폴더(링크)가 있어서 넣지 않았어요: ${away[0]}`);
  const missing = []; const broken = []; const write = [];
  for (const rel of names) {
    const [from, to] = [path.join(dir, rel), path.join(root, rel)];
    const same = fs.existsSync(to) && digest(to) === next.core[rel];
    if (fs.existsSync(from)) { if (digest(from) !== next.core[rel]) broken.push(rel); else if (!same) write.push(rel); } else if (!same) missing.push(rel);
  }
  if (broken.length) throw stop(`꾸러미의 파일이 상했어요. 다시 받아 주세요: ${broken.slice(0, 3).join(', ')}`);
  if (missing.length) throw stop(`이 꾸러미는 바뀐 파일만 담은 것이라 지금 틀에 맞지 않아요. 전체 틀 꾸러미를 받아 주세요. 모자란 파일 ${missing.length}개: ${missing.slice(0, 3).join(', ')}`);
  return { next, write, remove };
}

const list = (dir, at = '') => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));
const CLASH = '회사 것을 계속 쓰려면 회사 파일의 이름을 바꾸고';
/* 방금 넣은 틀이 회사에서 만든 파일을 덮었는가. 0.18.0 전의 도구는 이것을 몰라서 말없이 덮었다.
   새 틀에 딸려 온 시험(tests/core.test.js)이 이것을 불러 보고, 덮었으면 실패해서 옛 도구가 스스로 되돌리게 한다. */
function covered(root) {
  const prev = path.join(root, ...HOME, 'prev');
  const record = readJson(path.join(prev, 'record.json'));
  const before = readJson(path.join(prev, 'files', MANIFEST))?.core;
  if (!record || !before) return [];
  return list(path.join(prev, 'files')).filter((rel) => isCore(rel) && !Object.hasOwn(before, rel) && !(record.replaced || []).includes(rel));
}

function runTests(root, files) {
  const own = fs.existsSync(path.join(root, 'site', 'tests')) ? ['site/tests/*.test.js'] : [];
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=120000', '--test-reporter=tap', ...(files || ['tests/*.test.js', ...own])], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 80 * 1024 * 1024 });
  const out = r.stdout || '';
  const failed = [...new Set([...out.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1].trim()))];
  const where = [...new Set([...out.matchAll(/location: '.*?(site[\\/]+)?tests[\\/]+([\w.가-힣-]+\.test\.js):/g)].map((m) => `${m[1] ? 'site/' : ''}tests/${m[2]}`))];
  return { ok: r.status === 0, failed, files: where, pass: Number(/^# pass (\d+)/m.exec(out)?.[1] || 0) };
}

function mergeState(root, dir) {
  const [mine, theirs] = [readJson(path.join(root, STATE)), readJson(path.join(dir, STATE))];
  if (!theirs) return;
  fs.writeFileSync(path.join(root, STATE), `${JSON.stringify({ ...theirs, ...(mine || {}), done: { ...theirs.done, ...(mine?.done || {}) } }, null, 2)}\n`);
}

// 바꾸기 전 모습을 work/.core/prev에 둔다. 도중에 꺼져도 undo로 돌아갈 수 있게 기록을 먼저 쓴다.
function apply(root, dir, { next, write, remove }, replaced = []) {
  const prev = path.join(root, ...HOME, 'prev');
  const before = readManifest(root);
  const made = write.filter((rel) => !fs.existsSync(path.join(root, rel)));
  const guide = path.join(root, 'AGENTS.md');
  const copied = fs.existsSync(guide) && fs.existsSync(path.join(root, 'docs', 'GLM_GUIDE.md')) && digest(guide) === digest(path.join(root, 'docs', 'GLM_GUIDE.md')); // 사내에서 고쳤으면 그대로 둔다
  fs.rmSync(prev, { recursive: true, force: true });
  for (const rel of [...write, ...remove]) if (!made.includes(rel)) put(path.join(root, rel), path.join(prev, 'files', rel));
  for (const rel of [MANIFEST, STATE, ...(copied ? ['AGENTS.md'] : [])]) if (fs.existsSync(path.join(root, rel))) put(path.join(root, rel), path.join(prev, 'files', rel));
  fs.writeFileSync(path.join(prev, 'record.json'), JSON.stringify({ from: before?.version || '', to: next.version, made, replaced, hadManifest: Boolean(before) }, null, 1));
  for (const rel of write) put(path.join(dir, rel), path.join(root, rel));
  for (const rel of remove) drop(path.join(root, rel));
  if (copied) put(path.join(root, 'docs', 'GLM_GUIDE.md'), guide);
  mergeState(root, dir);
  fs.copyFileSync(path.join(dir, MANIFEST), path.join(root, MANIFEST));
  return { made };
}

function undo(root) {
  const prev = path.join(root, ...HOME, 'prev');
  const record = readJson(path.join(prev, 'record.json'));
  if (!record) throw stop('되돌릴 것이 없어요.');
  for (const rel of record.made) if (isCore(rel) && !leadsAway(root, rel)) drop(path.join(root, rel));
  const files = fs.existsSync(path.join(prev, 'files')) ? list(path.join(prev, 'files')) : [];
  const done = readJson(path.join(root, STATE)); // 그사이 끝낸 카드는 잃지 않는다
  for (const rel of files) put(path.join(prev, 'files', rel), path.join(root, rel));
  if (done && readJson(path.join(root, STATE))) { const old = readJson(path.join(root, STATE)); fs.writeFileSync(path.join(root, STATE), `${JSON.stringify({ ...old, ...done, done: { ...old.done, ...done.done } }, null, 2)}\n`); }
  if (!record.hadManifest) fs.rmSync(path.join(root, MANIFEST), { force: true });
  fs.rmSync(prev, { recursive: true, force: true });
  return { ...record, count: files.length };
}

// print: 보낸 사람이 알려 준 지문. null이면 무엇이 바뀌는지만 보여 준다. 꾸러미에는 실행되는 코드가 들어 있으니 넣기 전에 견준다.
function update({ root, from, say, print, keep = false, force = false, replace = false, test = runTests }) {
  const temp = path.join(root, ...HOME, 'new');
  try {
    const dir = open(path.resolve(from), temp);
    const plan = inspect(root, dir);
    const now = compare(root);
    const { next, write, remove } = plan;
    if (now && older(next.version, now.version) && !force) throw stop(`지금 틀(${now.version})이 더 새것이에요. 그래도 넣으려면 --force를 붙이세요.`);
    say(`지금 틀 ${now?.version || '(표 없음)'} → 새 틀 ${next.version} (지문 ${fingerprint(next)})`);
    if (!write.length && now && !remove.length) { say('바뀐 것이 없어요.'); return { ok: true, count: 0 }; }
    // 회사가 틀 자리에 만든 파일과 이름이 같은 새 틀 파일. 돌고 있는 회사 서버를 말없이 바꿔 버릴 수 있어서 먼저 묻는다.
    const clash = (now?.added || []).filter((rel) => write.includes(rel));
    const clashed = `회사에서 만든 파일과 이름이 같은 새 틀 파일이 ${clash.length}개 있어요: ${clash.slice(0, 8).join(', ')}`;
    if (print === null) {
      if (clash.length) say(`조심하세요. ${clashed}\n${CLASH}, 새 틀 것을 쓰려면 아래 명령 끝에 --replace를 붙이세요(회사 것은 site에 남겨 둬요).\n`);
      say(`바뀌는 파일 ${write.length}개, 없어지는 파일 ${remove.length}개\n${[...write, ...remove.map((f) => `${f} (없어짐)`)].slice(0, 60).map((f) => `  ${f}`).join('\n')}${write.length + remove.length > 60 ? `\n  이 밖에 ${write.length + remove.length - 60}개` : ''}`);
      say(`\n아직 넣지 않았어요. 위의 지문이 보낸 사람이 알려 준 것과 같으면 이렇게 넣어요:\n  core.cmd update "${from}" ${fingerprint(next)}`);
      return { ok: true, count: 0, waiting: true };
    }
    if (print !== undefined && String(print).toLowerCase().replace(/[^0-9a-f]/g, '') !== fingerprint(next).replace(/-/g, '')) throw stop('지문이 달라서 넣지 않았어요. 보낸 것과 다른 꾸러미예요. 다시 받아 주세요.');
    if (clash.length && !replace) throw stop(`${clashed}\n아무것도 바꾸지 않았어요. ${CLASH}, 새 틀 것을 쓰려면 끝에 --replace를 붙여 다시 해 주세요(회사 것은 site에 남겨 둬요).`);
    // 사내에서 틀을 직접 고친 것이 있으면 덮기 전에 따로 남긴다.
    const mine = (now?.changed || []).filter((rel) => write.includes(rel) || !Object.hasOwn(next.core, rel)).concat(clash);
    if (mine.length) {
      const keepAt = path.join('site', '틀에서-고친-것', `${now.version}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}`);
      for (const rel of mine) put(path.join(root, rel), path.join(root, keepAt, rel));
      say(`사내에서 고치거나 만든 파일 ${mine.length}개는 새것으로 바뀌어요. 쓰던 모습은 ${keepAt.replace(/\\/g, '/')}에 남겼어요: ${mine.slice(0, 5).join(', ')}`);
    }
    const { made } = apply(root, dir, plan, clash);
    say(`파일 ${write.length}개를 바꿨어요(새로 ${made.length}, 지움 ${remove.length}). 사내 것은 건드리지 않았어요. 시험하는 중이에요(1분쯤)...`);
    const exe = path.join(root, 'runtime', 'electron.exe');
    const want = next.later?.['runtime/electron.exe'] || next.files?.['runtime/electron.exe'];
    if (want && fs.existsSync(exe) && sha(fs.readFileSync(exe)) !== want.sha256) say('알림: 새 틀은 다른 판의 실행기로 시험했어요. docs/RUNTIME.txt를 봐 주세요.');
    // 사내에서 급히 고쳐 적어 둔 것(core.cmd fix)을 새 틀에도 얹는다. 그것 때문에 시험이 안 되면 빼고 넣는다.
    const fixes = reapply(root, next.core);
    if (fixes.put.length) say(`적어 둔 임시 고침을 새 틀에도 얹었어요: ${fixes.put.map((f) => `${f.rel} (${f.why})`).join(', ')}`);
    let r = test(root);
    if (!r.ok && fixes.put.length) { const alone = (fixes.back(), test(root)); if (alone.ok) { say('임시 고침을 얹으면 시험이 안 돼서 빼고 넣었어요. site/fixes에 그대로 있으니, 새 틀에 맞게 다시 고쳐 주세요.'); fixes.stale.push(...fixes.put.splice(0)); } r = alone; }
    // 바쁜 PC에서는 멀쩡한 시험도 가끔 늦어서 실패한다. 실패한 것만 한 번 더 해 보고, 그래도 실패할 때만 되돌린다.
    if (!r.ok && r.files.length && r.files.length <= 5) { say(`시험 ${r.failed.length}개가 실패해서 그것만 한 번 더 해 보는 중이에요...`); const again = test(root, r.files); if (again.ok) r = { ...again, pass: r.pass + r.failed.length }; }
    if (r.ok) {
      fixes.settle();
      if (fixes.adopted.length) say(`새 틀에 그대로 들어간 고침이라 지웠어요: ${fixes.adopted.map((f) => f.rel).join(', ')}`);
      if (fixes.stale.length) say(`새 틀에서도 바뀐 파일이라 얹지 않은 고침이 있어요. 아직 필요한지 봐 주세요:\n${fixes.stale.map((f) => `  ${f.rel} (${f.why}) ${f.id ? `→ site/fixes/${f.id}` : ''}`).join('\n')}`);
      say(`시험 ${r.pass}개 모두 통과. 새 틀 ${next.version}을 넣었어요. 되돌리려면 core.cmd undo`); return { ok: true, count: write.length, mine, fixes: { put: fixes.put.map((f) => f.rel), stale: fixes.stale.map((f) => f.rel), adopted: fixes.adopted.map((f) => f.rel) } };
    }
    say(`시험 ${r.failed.length || '여러'}개가 실패했어요:\n${r.failed.slice(0, 8).map((f) => `  - ${f}`).join('\n')}`);
    if (keep) { say('--keep을 붙여서 그대로 두었어요. 되돌리려면 core.cmd undo'); return { ok: false, kept: true, failed: r.failed }; }
    undo(root);
    const already = r.files.length ? test(root, r.files) : { ok: true, failed: [] };
    say(already.ok ? '그래서 전 틀로 되돌렸어요. 위 시험 이름을 core.cmd report와 함께 밖에 알려 주세요.' : `그래서 전 틀로 되돌렸어요. 다만 전 틀에서도 실패하던 시험이 있어요(${already.failed.slice(0, 3).join(', ')}). 실패한 것이 이것뿐이면 --keep을 붙여 넣어도 돼요.`);
    return { ok: false, failed: r.failed };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
module.exports = { update, undo, inspect, runTests, covered };
