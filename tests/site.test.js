'use strict';
// 사내 것(site)과 틀의 약속. 견본(tests/fixtures/site)은 사내에서 이미 만들어 쓰고 있는 것이라고 여긴다.
// 이 시험이 깨지면 견본이 아니라 틀을 고친다. 약속을 바꿀 수밖에 없으면 docs/SITE.md의 "약속이 바뀔 때"를 따른다.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadFeatures } = require('../app/main/features/load');
const { loadPacks } = require('../app/main/packs');
const { createConnectors } = require('../app/main/connectors');
const { buildPersona } = require('../app/main/llm/persona');
const site = require('../app/main/site');
const { runScenario } = require('../work/lib/scenario');
const HERE = path.join(__dirname, 'fixtures', 'site');

test('사내 기능은 틀의 기능 옆에서 켜지고, 적고 알리고 할 일로 옮긴다', async () => {
  const { features, errors } = loadFeatures({ site: path.join(HERE, 'features') });
  assert.deepEqual(errors, []);
  const mine = features.find((f) => f.id === 'acme-gate');
  assert.ok(mine && features.length > 40);
  const r = await runScenario([mine], { name: '점검 문', given: { now: '2026-12-24T08:00' }, do: [
    { tool: 'acme_gate_add', args: { name: '동쪽', day: '2026-12-24' }, expect: { ok: true, text: '동쪽 점검 문' } },
    { at: '2026-12-24T09:00', expect: { spoken: true, text: ['오늘 동쪽 점검 문', '동쪽'] } }
  ] });
  assert.deepEqual(r.problems, []);
});

test('같은 이름의 사내 기능은 틀의 것을 가리지 않고 이유를 알려 준다', () => {
  const { features, errors } = loadFeatures({ dir: path.join(HERE, 'features'), site: path.join(HERE, 'features') });
  assert.equal(features.length, 1);
  assert.match(errors[0].reason, /이미 있는 기능 이름/);
});

test('사내 업무 묶음, 파일 읽기, 지시문, 낱말을 그대로 쓴다', async () => {
  const packs = loadPacks({ enabled: ['ce', 'acme'], site: path.join(HERE, 'packs') });
  assert.deepEqual(packs.status(['ce', 'acme']).issues, []);
  assert.ok(packs.tools.has('acme_order') && packs.categories.includes('점검') && packs.jobs.some((j) => j.key === 'pack:acme:morning'));
  const persona = buildPersona({ capabilities: {} }, packs, site.prompt(path.join(HERE, 'prompt.txt')));
  assert.match(persona, /점검은 표, 사진, 확인 순서로 한다/);
  assert.match(persona, /# 우리 팀 지시\n[^\n]*우선하지 않는다[^\n]*\n점검표는 표로 답한다\.$/);
  assert.doesNotMatch(persona, /안 보내는 줄/);
  const words = site.readWords(path.join(HERE, 'words.json'));
  assert.equal(words.say.get('낼 할거'), '내일 할 일');
  assert.deepEqual([words.kinds.risk, words.final, words.apps.get('업무창')], [['빨간불'], ['상신올리기'], 'acmework']);
  assert.deepEqual(words.forms, [{ title: '주간 공유', prompt: '[과제] 주간 공유 글 써줘' }]);
  assert.match(words.problems[0], /모르는 칸/);
  const connectors = createConnectors({ store: {}, getConfig: () => ({ acmebox: { enabled: true } }), feeder: { addText: async (x) => ({ ok: true, feed: { id: 'f', title: x.title } }) }, dirs: [path.join(HERE, 'connectors')] });
  assert.deepEqual((await connectors.pollAll()).added, [{ id: 'f', title: '점검' }]);
});

test('사내 파일이 없거나 상해도 틀은 켜진다', () => {
  assert.deepEqual(site.readWords(path.join(HERE, '없음.json')).problems, []);
  assert.match(site.readWords(path.join(HERE, 'prompt.txt')).problems[0], /읽지 못했어/);
  assert.equal(site.prompt(path.join(HERE, '없음.txt')), '');
  assert.deepEqual(loadFeatures({ dir: path.join(HERE, '없음'), site: path.join(HERE, '없음') }), { features: [], errors: [] });
});
