'use strict';
// 회사에 앉히는 한 문(setup.cmd)과 OpenCode를 누르기 한 번으로 잇는 일(opencode/easy.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('../scripts/setup');
const { mark, look } = require('../scripts/setup/state');
const { STEPS, current } = require('../scripts/setup/steps');
const { createEasy, rank } = require('../app/main/opencode/easy');
const { DEFAULTS } = require('../app/main/config');

function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-setup-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function tool(root, more = {}) {
  const out = [];
  return { out, text: () => out.join('\n'), async go(...argv) { out.length = 0; return main(argv, { root, electron: 'x', say: (x) => out.push(x), find: async () => ({ version: '2.3.2', models: ['openai/gpt-x', 'corp/embed-1', 'corp/glm-5.3'] }), ...more }); } };
}
const now = (root) => current(look(root, { electron: 'x' })).id;

test('한 번에 할 일 하나와 명령 하나만 보인다', async (t) => {
  const root = folder(t);
  const s = tool(root);
  assert.equal(await s.go(), 0);
  assert.equal(s.text().match(/지금 할 일:/g).length, 1);
  assert.equal(s.text().match(/명령:/g).length, 1);
  assert.deepEqual(fs.readdirSync(root), []); // 보기만 해서는 아무것도 만들지 않는다
  assert.equal(await s.go('ok'), 1); // 기계가 볼 수 있는 일은 말만으로 끝나지 않는다
  assert.equal(now(root), 'practice');
  mark(root, 'practice');
  assert.equal(now(root), 'scout');
  assert.equal(await s.go('later'), 1); // 지금 할 수 있는 일은 미루지 않는다
  assert.equal(await s.go('모름'), 2);
});

test('답을 기다리는 일은 미루고 다음 것을 하고, 미룬 것은 잊지 않는다', async (t) => {
  const root = folder(t);
  const s = tool(root);
  mark(root, 'practice');
  fs.writeFileSync(path.join(root, 'align', '둘러본것.txt'), 'x');
  assert.equal(now(root), 'forms');
  assert.equal(await s.go('ok'), 1); // 신청서를 만들지도 않고 냈다고 할 수는 없다
  fs.mkdirSync(path.join(root, 'align', '신청서'));
  assert.equal(await s.go('ok'), 0);
  assert.equal(now(root), 'ai');
  await s.go('later');
  assert.equal(now(root), 'aitest');
  assert.match(s.text(), /기다리는 중: 사내 AI 고르기/);
  await s.go('reset');
  assert.equal(now(root), 'ai');
});

test('모델은 번호로 고르고, 고른 것이 맞춤표와 팀 설정에 함께 적힌다', async (t) => {
  const root = folder(t);
  const s = tool(root);
  await s.go('ai');
  assert.match(s.text(), /1\. corp\/glm-5\.3\n/);
  assert.match(s.text(), /openai\/gpt-x {3}← 회사 밖/);
  assert.ok(!fs.existsSync(path.join(root, 'policy.json'))); // 고르기 전에는 적지 않는다
  assert.equal(await s.go('ai', '9'), 1);
  assert.equal(await s.go('ai', '1'), 0);
  const policy = JSON.parse(fs.readFileSync(path.join(root, 'policy.json'), 'utf8'));
  assert.deepEqual([policy.defaults.opencode.model, policy.locked.opencode.allowedProviders], ['corp/glm-5.3', ['corp']]);
  assert.match(fs.readFileSync(path.join(root, 'align', '맞춤표.txt'), 'utf8'), /corp\/glm-5\.3/);
  assert.equal(await tool(root, { find: async () => null }).go('ai', '1'), 1);
});

test('Enter를 누르면 바로 하고, 끝나면 다음 것으로 이어진다', async (t) => {
  const root = folder(t);
  const ran = [];
  const answers = ['', '', 'n'];
  const s = tool(root, { input: async () => answers.shift(), run: async (c) => { ran.push(c.join(' ')); if (c[0] === 'practice.cmd') mark(root, 'practice'); else { fs.mkdirSync(path.join(root, 'align'), { recursive: true }); fs.writeFileSync(path.join(root, 'align', '둘러본것.txt'), 'x'); } return 0; } });
  assert.equal(await s.go(), 0);
  assert.deepEqual(ran, ['practice.cmd', 'scout.cmd']);
  assert.equal(now(root), 'forms');
});

test('걸음마다 적은 명령이 정말 있다', () => {
  const s = { forms: false, electron: true, wantedModel: '', blocked: null };
  for (const step of STEPS) {
    const run = typeof step.run === 'function' ? step.run(s) : step.run;
    if (run) assert.ok(fs.existsSync(path.join(__dirname, '..', run[0])), step.id);
    assert.ok(step.done || step.confirm || step.id === 'practice', step.id);
    assert.ok(step.tell(s).length, step.id);
  }
});

// ---- 누르기 한 번으로 잇기 ----
function easy({ models = ['openai/gpt-x', 'corp/embed-1', 'corp/glm-5.3-flash', 'corp/glm-5.3'], policy = {}, inspect = { ok: true, version: '2.3.2', exe: 'x' }, answer = { ok: true, message: '연결됐어!' } } = {}) {
  let config = structuredClone(DEFAULTS);
  const e = createEasy({ getConfig: () => config, policy: () => policy, test: async () => answer, openLogin: async () => ({ ok: true }),
    engine: { inspect: async () => inspect, models: async () => (models.length ? { ok: true, items: models } : { ok: false, error: 'x' }) },
    apply: (p) => { config = { ...config, engine: { ...config.engine, ...p.engine }, opencode: { ...config.opencode, ...p.opencode, ...policy.locked?.opencode } }; return config; } });
  return { e, config: () => config };
}

test('찾기부터 고르기까지 저절로 하고, 사람은 한 번만 누른다', async () => {
  const w = easy();
  const f = await w.e.find();
  assert.deepEqual([f.state, f.model, f.outside, f.others[0].model], ['choose', 'corp/glm-5.3', false, 'corp/glm-5.3-flash']);
  assert.deepEqual(w.config().opencode.allowedProviders, []); // 누르기 전에는 허락한 것이 아니다
  assert.equal((await w.e.connect(f.model)).ok, true);
  assert.deepEqual([w.config().opencode.model, w.config().opencode.allowedProviders], ['corp/glm-5.3', ['corp']]);
  assert.equal((await w.e.find()).state, 'ready');
  assert.equal((await easy({ models: ['openai/gpt-x'] }).e.find()).outside, true);
  assert.deepEqual(rank(['a/embed', 'b/m1', 'openai/z']), ['b/m1', 'openai/z', 'a/embed']);
});

test('팀이 정한 것이 있으면 그것만 권하고, 다른 것은 잇지 않는다', async () => {
  const policy = { locked: { opencode: { allowedProviders: ['corp'] } }, defaults: { opencode: { model: 'corp/glm-5.3-flash' } } };
  const w = easy({ policy });
  const f = await w.e.find();
  assert.deepEqual([f.model, f.outside, f.others.map((o) => o.model)], ['corp/glm-5.3-flash', false, ['corp/glm-5.3', 'corp/embed-1']]);
  assert.match((await w.e.connect('openai/gpt-x')).error, /팀이 허락한/);
  assert.equal((await easy({ policy, models: ['openai/gpt-x'] }).e.find()).state, 'none');
  const fixed = easy({ policy: { locked: { opencode: { allowedProviders: ['corp'], model: 'corp/glm-5.3' } } } });
  assert.deepEqual([(await fixed.e.find()).fixed, (await fixed.e.find()).others], [true, []]);
  assert.equal((await easy({ policy: { broken: true } }).e.find()).state, 'blocked');
});

test('안 되는 까닭마다 다음에 할 일을 알려 준다', async () => {
  assert.equal((await easy({ inspect: { ok: false, error: '없어' } }).e.find()).state, 'missing');
  assert.equal((await easy({ models: [] }).e.find()).state, 'login');
  assert.equal((await easy({ answer: { ok: false, error: '로그인이 풀렸어.' } }).e.connect('corp/glm-5.3')).next, 'login');
  assert.equal((await easy({ answer: { ok: false, error: '답이 없어.' } }).e.connect('corp/glm-5.3')).next, 'again');
  assert.equal((await easy().e.connect('이상한 것')).ok, false);
});
