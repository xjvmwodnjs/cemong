'use strict';
// 틀 관리: 무엇이 틀인가, 새 틀 넣기와 되돌리기, 회사 정보 없는 신고서, 자료의 모양.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isCore, isSite, coreTable, compare, readManifest, fingerprint, MANIFEST } = require('../scripts/core/owner');
const { update, undo, covered } = require('../scripts/core/update');
const fixes = require('../scripts/core/fixes');
const snapshot = require('../work/lib/snapshot');
const { build, leaks, parseLine, coreText } = require('../scripts/core/report');
const { brief } = require('../scripts/core/read');
const { shape, sample, textShape } = require('../scripts/core/shape');
const { createTrace, clean } = require('../app/main/trace');
const { loadPacks } = require('../app/main/packs');
const { loadFeatures } = require('../app/main/features/load');
const ROOT = path.join(__dirname, '..');

const temp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-core-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const put = (dir, files) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); } };
const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8'); } catch { return null; } };
const seal = (dir, version) => fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify({ version, files: {}, core: coreTable(dir) }));
const quiet = { say() {}, test: () => ({ ok: true, failed: [], files: [], pass: 1 }) };
function pair(t) {
  const [mine, next] = [temp(t), temp(t)];
  put(mine, { 'app/main/a.js': 'a1\n', 'app/main/old.js': 'old\n', 'docs/B.md': 'b1\n', 'site/words.json': '{"say":{"우리":"말"}}', 'connections.json': '{"x":1}', 'align/맞춤표.txt': '비밀', 'work/state.json': '{"done":{"F01":1,"C02":2}}', 'server/config.json': '{}' });
  seal(mine, '1.0.0');
  put(next, { 'app/main/a.js': 'a2\n', 'app/main/new.js': 'new\n', 'docs/B.md': 'b1\r\n', 'work/state.json': '{"done":{"F01":1,"F02":1}}' });
  seal(next, '1.1.0');
  return { mine, next };
}

test('틀과 사내 것을 가른다', () => {
  for (const f of ['site/features/x/feature.js', 'align/맞춤표.txt', 'connections.json', 'policy.json', 'server/data/a.json', 'server/config.json', '고장신고/신고.txt', 'work/answers/C01.md', 'work/cards/N01.json', 'landing-report.json', 'eval/cases/local/a.json']) assert.ok(isSite(f) && !isCore(f), f);
  for (const f of ['app/main/main.js', 'work/cards/F01.json', 'docs/SITE.md', 'core.cmd', 'connections.example.json', 'tests/fixtures/site/words.json']) assert.ok(isCore(f) && !isSite(f), f);
  assert.ok(!isCore('AGENTS.md') && !isCore('runtime/electron.exe') && !isCore('work/state.json'));
});

test('새 틀을 넣으면 틀만 바뀌고, 되돌리면 처음과 같다', (t) => {
  const { mine, next } = pair(t);
  assert.equal(update({ root: mine, from: next, ...quiet }).ok, true);
  assert.deepEqual([read(mine, 'app/main/a.js'), read(mine, 'app/main/new.js'), read(mine, 'app/main/old.js')], ['a2\n', 'new\n', null]);
  assert.deepEqual([read(mine, 'site/words.json'), read(mine, 'connections.json'), read(mine, 'align/맞춤표.txt')], ['{"say":{"우리":"말"}}', '{"x":1}', '비밀']);
  assert.deepEqual(JSON.parse(read(mine, 'work/state.json')).done, { F01: 1, F02: 1, C02: 2 });
  assert.deepEqual(compare(mine), { version: '1.1.0', changed: [], missing: [], added: [] });
  undo(mine);
  assert.deepEqual([read(mine, 'app/main/a.js'), read(mine, 'app/main/new.js'), read(mine, 'app/main/old.js'), readManifest(mine).version], ['a1\n', null, 'old\n', '1.0.0']);
});

test('시험이 실패하면 스스로 되돌리고, 사내에서 고친 틀은 따로 남긴다', (t) => {
  const { mine, next } = pair(t);
  put(mine, { 'app/main/a.js': '사내에서 고침\n' });
  const said = [];
  const r = update({ root: mine, from: next, say: (x) => said.push(x), test: () => ({ ok: false, failed: ['무엇이 된다'], files: [], pass: 0 }) });
  assert.equal(r.ok, false);
  assert.equal(read(mine, 'app/main/a.js'), '사내에서 고침\n');
  assert.equal(read(mine, 'app/main/old.js'), 'old\n');
  assert.match(said.join('\n'), /무엇이 된다[\s\S]*전 틀로 되돌렸어요/);
  const kept = fs.readdirSync(path.join(mine, 'site', '틀에서-고친-것'));
  assert.equal(read(mine, `site/틀에서-고친-것/${kept[0]}/app/main/a.js`), '사내에서 고침\n');
});

test('실패한 시험은 그것만 한 번 더 해 보고, 그때 통과하면 새 틀을 그대로 둔다', (t) => {
  const go = (second) => { const { mine, next } = pair(t); const asked = []; const r = update({ root: mine, from: next, say() {}, test: (_root, files) => { asked.push(files); return asked.length === 1 ? { ok: false, failed: ['늦은 시험'], files: ['tests/a.test.js'], pass: 9 } : second; } }); return { r, asked, now: read(mine, 'app/main/a.js') }; };
  const good = go({ ok: true, failed: [], files: [], pass: 3 }); assert.deepEqual([good.r.ok, good.asked, good.now], [true, [undefined, ['tests/a.test.js']], 'a2\n']);
  const bad = go({ ok: false, failed: ['늦은 시험'], files: ['tests/a.test.js'], pass: 0 }); assert.deepEqual([bad.r.ok, bad.now], [false, 'a1\n']);
});

test('상했거나 사내 것을 건드리는 꾸러미, 옛 꾸러미는 하나도 바꾸지 않고 멈춘다', (t) => {
  const { mine, next } = pair(t);
  const same = () => assert.equal(read(mine, 'app/main/a.js'), 'a1\n');
  const table = readManifest(next);
  const go = (change, why) => { fs.writeFileSync(path.join(next, MANIFEST), JSON.stringify(change(structuredClone(table)))); assert.throws(() => update({ root: mine, from: next, ...quiet }), why); same(); };
  go((m) => { m.core['connections.json'] = 'x'; return m; }, /틀이 아닌 파일/);
  go((m) => { m.core['../밖.js'] = 'x'; return m; }, /틀이 아닌 파일/);
  // Windows에서는 모두 사내 폴더나 틀 밖을 가리킬 수 있는 이름이다
  for (const rel of ['SITE/words.json', 'Connections.JSON', 'site./words.json', 'site /words.json', 'SITE~1/words.json', 'app\\..\\x.js', 'C:/x.js', 'app/a.js:숨김', '/x.js', 'Work/State.json']) go((m) => { m.core[rel] = 'x'; return m; }, /틀이 아닌 파일/);
  go((m) => { m.core['app/main/a.js'] = '0'.repeat(64); return m; }, /상했어요/);
  go((m) => { m.version = '0.9.0'; return m; }, /더 새것/);
  go((m) => { m.core['app/main/gone.js'] = '0'.repeat(64); return m; }, /모자란 파일 1개/);
  go((m) => { delete m.core; return m; }, /틀 꾸러미가 아니에요/);
  assert.throws(() => update({ root: mine, from: path.join(mine, '없음.zip'), ...quiet }), /없어요/);
});

test('옛 표에 적힌 이상한 자리는 지우지 않고, 이어진 폴더(링크)가 있으면 멈춘다', (t) => {
  const { mine, next } = pair(t);
  const out = temp(t); put(out, { 'keep.js': '밖' });
  const m = readManifest(mine);
  Object.assign(m.core, { [`../${path.basename(out)}/keep.js`]: 'x', 'SITE/words.json': 'x' });
  fs.writeFileSync(path.join(mine, MANIFEST), JSON.stringify(m));
  assert.equal(update({ root: mine, from: next, ...quiet }).ok, true);
  assert.deepEqual([read(out, 'keep.js'), read(mine, 'site/words.json')], ['밖', '{"say":{"우리":"말"}}']);
  const two = pair(t);
  fs.rmSync(path.join(two.mine, 'app', 'main'), { recursive: true });
  fs.symlinkSync(out, path.join(two.mine, 'app', 'main'), 'junction');
  assert.throws(() => update({ root: two.mine, from: two.next, ...quiet }), /다른 곳으로 이어진/);
  assert.deepEqual(fs.readdirSync(out), ['keep.js']);
});

test('카드를 하던 중에 새 틀을 넣어도 하던 것은 그대로이고, 되돌리기가 새 틀을 건드리지 않는다', (t) => {
  const { mine: root, next } = pair(t);
  put(root, { 'site/features/ours/feature.js': '처음', 'AGENTS.md': '지침 1', 'docs/GLM_GUIDE.md': '지침 1', 'app/old.js': '없어질 틀' }); seal(root, '1.0.0');
  put(next, { 'docs/GLM_GUIDE.md': '지침 2', 'app/brand-new.js': '새 틀 파일' }); seal(next, '1.1.0');
  snapshot.take(root, ['site/features/ours/**']);
  put(root, { 'site/features/ours/feature.js': '하던 것', 'app/main/a.js': '사내에서 고친 틀' });
  assert.ok(update({ root, from: next, ...quiet }).ok); assert.equal(read(root, 'AGENTS.md'), '지침 2'); assert.equal(read(root, 'app/old.js'), null);
  const files = () => snapshot.changes(root).map((c) => `${c.file} ${c.how}`);
  assert.deepEqual(files(), ['site/features/ours/feature.js 고침'], '틀이 바뀐 것은 카드가 고친 것이 아니다'); assert.equal(snapshot.moved(root), '1.0.0 → 1.1.0');
  put(root, { 'app/brand-new.js': '넣은 뒤에 고침' }); assert.deepEqual(files(), ['app/brand-new.js 고침', 'site/features/ours/feature.js 고침']);
  assert.equal(snapshot.restore(root).count, 2);
  assert.deepEqual([read(root, 'site/features/ours/feature.js'), read(root, 'app/brand-new.js'), readManifest(root).version, compare(root).changed], ['처음', '새 틀 파일', '1.1.0', []]);
  undo(root); assert.deepEqual(files(), ['app/main/a.js 고침'], '틀을 되돌리면 사내에서 고쳤던 틀 파일만 다시 보인다'); assert.equal(read(root, 'app/old.js'), '없어질 틀');
});

test('지문을 적기 전에는 보여 주기만 하고, 지문이 다르면 넣지 않는다', (t) => {
  const { mine, next } = pair(t);
  const said = [];
  const go = (print) => update({ root: mine, from: next, ...quiet, say: (x) => said.push(x), print });
  assert.equal(go(null).waiting, true);
  assert.equal(read(mine, 'app/main/a.js'), 'a1\n');
  const print = fingerprint(readManifest(next));
  assert.match(print, /^[0-9a-f]{4}(?:-[0-9a-f]{4}){3}$/); // 숫자가 길게 이어지면 신고서가 "긴 번호"로 막힌다
  assert.ok(said.join('\n').includes(print) && said.join('\n').includes('app/main/old.js (없어짐)'));
  assert.throws(() => go('0000-0000-0000-0000'), /지문이 달라서/);
  assert.equal(read(mine, 'app/main/a.js'), 'a1\n');
  assert.equal(go(print.toUpperCase().replace(/-/g, ' ')).ok, true);
  assert.equal(read(mine, 'app/main/a.js'), 'a2\n');
});

test('회사가 만든 파일과 이름이 같으면 먼저 묻고, 바꾸기로 하면 회사 것을 남긴다', (t) => {
  const { mine, next } = pair(t); const said = [];
  put(mine, { 'app/main/new.js': '회사가 만든 것\n', 'app/main/ours.js': '이름이 다른 회사 것\n' });
  const go = (more) => update({ root: mine, from: next, ...quiet, say: (x) => said.push(x), ...more });
  assert.equal(go({ print: null }).waiting, true);
  assert.match(said.join('\n'), /회사에서 만든 파일과 이름이 같은 새 틀 파일이 1개 있어요: app\/main\/new\.js[\s\S]*--replace/);
  assert.throws(() => go({ print: fingerprint(readManifest(next)) }), /app\/main\/new\.js\n아무것도 바꾸지 않았어요/);
  assert.deepEqual([read(mine, 'app/main/new.js'), read(mine, 'app/main/a.js')], ['회사가 만든 것\n', 'a1\n']);
  assert.equal(go({ replace: true }).ok, true);
  const kept = fs.readdirSync(path.join(mine, 'site', '틀에서-고친-것'))[0];
  assert.deepEqual([read(mine, 'app/main/new.js'), read(mine, `site/틀에서-고친-것/${kept}/app/main/new.js`), read(mine, 'app/main/ours.js'), covered(mine)], ['new\n', '회사가 만든 것\n', '이름이 다른 회사 것\n', []]);
  undo(mine);
  assert.equal(read(mine, 'app/main/new.js'), '회사가 만든 것\n');
});

test('겹침을 모르던 옛 도구로 넣었어도 알아챈다', (t) => {
  const { mine, next } = pair(t);
  put(mine, { 'app/main/new.js': '회사가 만든 것\n' });
  update({ root: mine, from: next, ...quiet, replace: true });
  assert.deepEqual(covered(mine), []);
  const file = path.join(mine, 'work', '.core', 'prev', 'record.json'); const { replaced, ...old } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(replaced, ['app/main/new.js']);
  fs.writeFileSync(file, JSON.stringify(old)); // 옛 도구는 이것을 적지 않는다
  assert.deepEqual(covered(mine), ['app/main/new.js']);
});

// 이 키트에 방금 넣은 틀을 살핀다. 실패하면 옛 도구(0.17.0까지)도 스스로 되돌리고 이 이름을 보여 준다.
const over = covered(ROOT);
test(over.length ? `회사에서 만든 파일과 이름이 같아요: ${over.slice(0, 5).join(', ')} (회사 파일의 이름을 바꾸거나 지운 뒤 다시 넣어 주세요)` : '새 틀이 회사에서 만든 파일을 덮지 않았다', () => {
  assert.deepEqual(over, []);
});

// 새 틀에 같은 이름의 도구나 기능이 생기면 회사에서 만든 것이 말없이 꺼진다. 그럴 바에는 실패해서 전 틀로 돌아가고 이름을 알려 준다.
function hiddenByCore(site = {}) {
  const packs = loadPacks(site.packs ? { site: site.packs } : {});
  const { errors } = loadFeatures({ ...(site.features ? { site: site.features } : {}), taken: (name) => packs.tools.has(name) });
  return [...packs.status().issues, ...errors].filter((e) => /이미 있|겹쳐서/.test(e.reason)).map((e) => `${e.id} · ${e.reason}`);
}
const hidden = hiddenByCore();
test(hidden.length ? `회사에서 만든 기능이 새 틀과 이름이 겹쳐요: ${hidden.slice(0, 5).join(', ')} (회사 것의 이름을 바꾼 뒤 다시 넣어 주세요)` : '새 틀이 회사에서 만든 기능과 묶음을 가리지 않았다', () => {
  assert.deepEqual(hidden, []);
});
test('회사 기능이나 묶음의 도구 이름이 새 틀의 도구와 같으면 알아챈다', (t) => {
  const dir = temp(t); const tool = (name) => `{ name: '${name}', label: '회사 것', description: '회사 것', risk: 'read', parameters: { type: 'object', properties: {} }, async run() { return { ok: true, verified: true, summary: '' }; } }`;
  put(dir, { 'features/ours/feature.js': `module.exports = { id: 'ours', label: '우리 것', about: '우리 것', on: true, needs: [], tools: [${tool('folder_run')}] };`, 'features/fine/feature.js': `module.exports = { id: 'fine', label: '괜찮은 것', about: '괜찮은 것', on: true, needs: [], tools: [${tool('ours_fine')}] };`, 'packs/ourpack/pack.js': `module.exports = { id: 'ourpack', tools: [{ ...${tool('folder_find')}, capability: 'feed' }] };` });
  const got = hiddenByCore({ features: path.join(dir, 'features'), packs: path.join(dir, 'packs') });
  assert.deepEqual(got.map((x) => x.split(' · ')[0]).sort(), ['ourpack', 'ours']); assert.match(got.join(), /folder_find[\s\S]*folder_run/);
});

const SECRET = { host: 'mail.secretcorp.example.internal', person: '홍길동비밀', lot: 'ZX99-SECRET' };
function sick(t) {
  const dir = temp(t);
  const at = (rel, n) => `at run (%USERPROFILE%\\일\\kit\\${rel.replaceAll('/', '\\')}:${n}:7)`;
  put(dir, {
    'logs/cemong-2026-12-24.log': [
      `2026-12-24T01:02:03.000Z [ERROR] [main] [tool] acme_lot TypeError: Cannot read properties of undefined (reading '${SECRET.lot.toLowerCase().replace(/\W/g, '')}') (${at('app/main/agent/turn.js', 55)} | ${at('site/features/acme-lot/feature.js', 12)} | ${at('app/main/agent/loop.js', 20)})`,
      `2026-12-24T01:02:04.000Z [ERROR] [main] [tool] acme_lot TypeError: Cannot read properties of undefined (reading '${SECRET.lot.toLowerCase().replace(/\W/g, '')}') (${at('app/main/agent/turn.js', 55)} | ${at('site/features/acme-lot/feature.js', 12)} | ${at('app/main/agent/loop.js', 20)})`,
      `2026-12-24T01:03:03.000Z [ERROR] [main] [sync] Error[ECONNREFUSED]: ${SECRET.host} ${SECRET.person} 응답 없음 (${at('app/main/sync/index.js', 9)})`,
      `2026-12-24T01:04:03.000Z [ERROR] [main] ${SECRET.person} ${SECRET.lot}`
    ].join('\n'),
    'settings.json': JSON.stringify({ user: { name: SECRET.person }, llm: { baseUrl: 'https://' + SECRET.host + '/v1' } }),
    'trace.jsonl': [{ at: 1, t: 'screen', do: 'click', app: 'secretapp', ok: false, code: 'missing' }, { at: 2, t: 'tool', tool: 'acme_lot', ok: false, code: 'failed' }, { at: 3, t: 'tool', tool: 'screen_do', ok: true, note: SECRET.lot }].map((x) => JSON.stringify(x)).join('\n')
  });
  return dir;
}
test('신고서에는 틀의 자리와 종류만 남고 회사 것은 하나도 없다', (t) => {
  const { text, words } = build({ root: ROOT, dataDir: sick(t), where: '화면', often: '늘', now: Date.parse('2026-12-25T00:00:00Z') });
  for (const s of [...Object.values(SECRET), 'secretcorp', 'secretapp', 'acme', 'zx99', '홍길동', os.hostname(), process.env.USERNAME, 'USERPROFILE']) if (s) assert.ok(!text.toLowerCase().includes(String(s).toLowerCase()), s);
  assert.match(text, /1\) 2번 \[tool \(사내\)\] · TypeError · Cannot read properties of undefined \(reading '\(이름\)'\)\n {3}app\/main\/agent\/turn\.js:55:7 run\n {3}\(사내 코드\)\n {3}app\/main\/agent\/loop\.js:20:7/);
  assert.match(text, /Error ECONNREFUSED · \(문장은 뺌/);
  assert.match(text, /screen do=click code=missing app=\(사내\) ok=false/);
  assert.match(text, /tool code=failed tool=\(사내\) ok=false/);
  assert.ok(words.includes(SECRET.person) && words.some((w) => w.includes('secretcorp')));
  assert.deepEqual(leaks(text, words), []);
  assert.ok(text.split('\n').length < 60, '사람이 다 읽을 수 있는 길이여야 한다');
});

test('회사 것이 섞이면 마지막 확인에서 걸린다', () => {
  for (const s of ['https://portal.example.internal', '10.1.2.3', 'a@mail.example.internal', '010-1234-5678', 'C:\\일\\a', '\\\\share\\a', '1234567']) assert.ok(leaks(`틀 1.0.0\n${s}`, []).length, s);
  assert.equal(leaks('여기 우리회사이름 있음', ['우리회사이름']).length, 1);
  assert.deepEqual(leaks('Windows_NT 10.0.26300 x64 · Electron 45.8.2', []), []);
});

test('밖에서는 신고서에 코드를 붙여 읽는다', (t) => {
  const { text } = build({ root: ROOT, dataDir: sick(t), now: Date.parse('2026-12-25T00:00:00Z') });
  const out = brief(ROOT, text);
  assert.match(out, /### app\/main\/agent\/turn\.js:55\n```js[\s\S]*\n> {2}55 /);
  assert.match(out, /회사의 자료, 주소, 화면, 사내 코드를 달라고 하지 않는다/);
  assert.throws(() => brief(ROOT, '아무 글'), /신고서가 아니에요/);
});

test('틀에 있는 문장은 그대로 적고, 없는 문장은 길이만 적는다', () => {
  const core = coreText(ROOT);
  const line = (m) => parseLine(`2026-12-24T01:02:03.000Z [ERROR] [main] [tool] Error: ${m} (at x (app\\main\\main.js:3:1))`, core).text;
  assert.equal(line('맡은 창이 닫혔어.'), '맡은 창이 닫혔어.');
  assert.match(line('과제 갑을병의 창이 닫혔어.'), /^\(문장은 뺌, \d+자\)$/);
  assert.equal(parseLine('2026-12-24T01:02:03.000Z [INFO] x', core), null);
});

test('자료의 모양에는 값이 없고, 모양에서 지어낸 자료는 같은 모양이다', () => {
  const real = { items: [{ subject: `${SECRET.person} 확인`, LOTNO: SECRET.lot, sentAt: '2026-12-24T01:02:03Z', url: 'https://' + SECRET.host + '/a', n: 1234, ok: true, none: null }], total: 1 };
  const s = shape(real);
  const text = JSON.stringify(s);
  for (const v of [...Object.values(SECRET), 'LOTNO', '1234', 'secretcorp']) assert.ok(!text.includes(v), v);
  assert.deepEqual(shape(sample(s)), s);
  assert.equal(textShape('보내기 2건'), '한글4 숫자1 빈칸1');
});

test('흔적은 정해진 칸만 받고, 오래된 것부터 지운다', (t) => {
  assert.deepEqual(clean('tool', { tool: 'todo_add', ok: true, ms: 12.6, text: '비밀', name: '홍길동', code: '한글' }), { t: 'tool', tool: 'todo_add', ms: 13, ok: true });
  const dir = temp(t);
  const trace = createTrace({ dir, now: () => 1000 });
  for (let i = 0; i < 450; i += 1) trace.note('screen', { do: 'click', step: i });
  trace.note('이상한 종류', {});
  trace.flush();
  const all = createTrace({ dir }).list();
  assert.deepEqual([all.length, all.at(-1).step], [400, 449]);
});

test('급히 고친 틀을 적어 두면 새 틀에도 얹고, 밖에서도 바뀐 파일은 얹지 않고 알려 준다', (t) => {
  const { mine, next } = pair(t); const said = []; const say = (x) => said.push(x);
  assert.throws(() => fixes.save(mine, '까닭'), /고친 틀 파일이 없어요/);
  put(mine, { 'docs/B.md': 'b1 급한 고침\n', 'app/main/a.js': 'a1 급한 고침\n' });
  assert.throws(() => fixes.save(mine, ''), /한 줄/); assert.throws(() => fixes.save(mine, '까닭', ['app/main/old.js']), /다른 틀 파일이 아니에요/);
  fixes.save(mine, '글이 밀림', ['docs/B.md']); fixes.save(mine, '값이 빔');
  assert.deepEqual([...fixes.covers(mine)].sort(), ['app/main/a.js', 'docs/B.md']); assert.throws(() => fixes.save(mine, '또'), /이미 다 적어/);
  const r = update({ root: mine, from: next, ...quiet, say }); assert.deepEqual(r.fixes, { put: ['docs/B.md'], stale: ['app/main/a.js'], adopted: [] });
  assert.deepEqual([read(mine, 'docs/B.md'), read(mine, 'app/main/a.js')], ['b1 급한 고침\n', 'a2\n']); assert.match(said.join('\n'), /docs\/B\.md \(글이 밀림\)[\s\S]*아직 필요한지[\s\S]*app\/main\/a\.js \(값이 빔\)/);
  // 밖에서 같은 고침을 받아들인 판이 오면 적어 둔 것을 지운다
  const third = temp(t); put(third, { 'app/main/a.js': 'a2\n', 'app/main/new.js': 'new\n', 'docs/B.md': 'b1 급한 고침\r\n', 'docs/C.md': 'c\n', 'work/state.json': '{"done":{}}' }); seal(third, '1.2.0');
  assert.deepEqual(update({ root: mine, from: third, ...quiet }).fixes.adopted, ['docs/B.md']); assert.deepEqual(fixes.list(mine).map((f) => Object.keys(f.files)), [['app/main/a.js']]);
});

test('얹은 임시 고침 때문에 시험이 안 되면 그것만 빼고 새 틀을 넣는다', (t) => {
  const { mine, next } = pair(t); put(mine, { 'docs/B.md': '안 맞는 고침\n' }); fixes.save(mine, '급함');
  const r = update({ root: mine, from: next, say() {}, test: () => ({ ok: read(mine, 'docs/B.md') !== '안 맞는 고침\n', failed: ['무엇'], files: [], pass: 1 }) });
  assert.equal(r.ok, true); assert.deepEqual(r.fixes.stale, ['docs/B.md']); assert.equal(read(mine, 'docs/B.md').trim(), 'b1'); assert.equal(fixes.list(mine).length, 1);
});
