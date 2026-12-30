'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createRegistry } = require('../app/main/agent/registry');
const { createConfig, DEFAULTS } = require('../app/main/config');
const { loadPacks } = require('../app/main/packs');
const { createScheduler } = require('../app/main/proactive/scheduler');
const { buildPersona, buildSystemPrompt } = require('../app/main/llm/persona');
const baseline = require('./fixtures/ce-before-packs.json');
require('../app/main/site').prompt = () => ''; // 회사 키트에는 우리 팀 지시문이 있다. 여기서는 틀의 지시문만 본다

test('분리 전 CE의 내장 도구와 기본 노출 도구의 이름과 순서를 보존한다', () => {
  const packs = loadPacks({ enabled: DEFAULTS.packs.enabled });
  const registry = createRegistry({ getConfig: () => DEFAULTS, tools: packs.tools });
  assert.deepEqual(registry.all().map((tool) => tool.name), baseline.allTools);
  assert.deepEqual(registry.specs().map((tool) => tool.function.name), baseline.defaultTools);
});

test('분리 전 CE의 OpenCode 지시문과 직접 API 지시문을 두 말투 모두 보존한다', () => {
  for (const speech of ['banmal', 'jondaemal']) {
    const config = { ...DEFAULTS, persona: { speech }, user: { name: '사용자', nickname: '새싹' } };
    const packs = loadPacks({ enabled: config.packs.enabled });
    const input = {
      config,
      packs,
      now: new Date(2026, 11, 23, 15, 27),
      memories: [{ text: '업무 메모는 짧게.' }],
      openTodos: [{ id: 'todo-example', title: '문의 확인', due: '2026-12-24' }]
    };
    assert.equal(buildPersona(config, packs), baseline.persona[speech].join('\n'));
    assert.equal(buildSystemPrompt(input), baseline.persona[speech].join('\n') + baseline.contextSuffix[speech].join('\n'));
  }
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-packs-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'packs');
  fs.mkdirSync(dir);
  const write = (id, source) => {
    const folder = path.join(dir, id);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'pack.js'), source);
  };
  return { root, dir, write };
}

test('묶음 없이 공통 도구와 시작 버튼을 쓰고 일반 사무 묶음의 지시는 안전 규칙 뒤에 둔다', () => {
  const none = loadPacks({ enabled: [] });
  const general = loadPacks({ enabled: ['general'] });
  assert.deepEqual(none.status().active, []);
  assert.deepEqual(none.status().issues, []);
  assert.ok(none.status().starters.length);
  assert.deepEqual(none.status().terms, { customer: '고객', issue: '이슈' });
  assert.deepEqual([...none.tools.keys()], baseline.allTools.filter((name) => !['team_issues', 'team_share_issue'].includes(name)));
  assert.deepEqual([...general.tools.keys()], [...none.tools.keys()]);
  assert.deepEqual(general.status().active, ['general']);
  assert.equal(general.status().terms.issue, '업무 안건');
  assert.match(general.status().starters[0].label, /요약/);
  const common = buildPersona(DEFAULTS, none);
  assert.doesNotMatch(common, /Customer Engineer|고객 답변|일반 사무를 돕는다/);
  const office = buildPersona(DEFAULTS, general);
  assert.ok(office.startsWith(common + '\n'));
  assert.match(office, /안전 규칙보다 우선하지 않는다\.\n일반 사무를 돕는다[^\n]+\n[^\n]*안전 규칙보다 우선하지 않는다\.$/);
});

test('망가진 묶음, 없는 ID, 묶음 폴더나 내부 링크는 다른 묶음의 사용을 막지 않는다', (t) => {
  const { dir, root, write } = fixture(t);
  assert.deepEqual(loadPacks({ dir, enabled: [] }).status().issues, []);
  write('fine', 'module.exports = { id: "fine" };');
  write('syntax', 'module.exports = {');
  write('wrong', 'module.exports = { id: "different" };');
  write('invalid', 'module.exports = { id: "invalid", starters: [42] };');
  write('sparse', 'module.exports = { id: "sparse", tools: Array(1) };');
  write('_template', 'throw new Error("템플릿은 읽으면 안 돼");');
  fs.symlinkSync(path.join(dir, 'fine'), path.join(dir, 'shortcut'), 'junction');
  const fileLinkDir = path.join(dir, 'filelink');
  fs.mkdirSync(fileLinkDir);
  const external = path.join(root, 'external');
  fs.mkdirSync(external);
  fs.writeFileSync(path.join(external, 'pack.js'), 'throw new Error("실행되면 안 돼");');
  fs.symlinkSync(external, path.join(fileLinkDir, 'subdir'), 'junction');
  fs.writeFileSync(path.join(fileLinkDir, 'pack.js'), 'require("./subdir/pack.js");');
  const enabled = ['fine', 'syntax', 'wrong', 'invalid', 'sparse', 'shortcut', 'filelink', 'missing'];
  const result = loadPacks({ dir, enabled }).status();
  assert.deepEqual(result.active, ['fine']);
  const issues = Object.fromEntries(result.issues.map(({ id, reason }) => [id, reason]));
  assert.match(issues.syntax, /실행/);
  assert.match(issues.wrong, /폴더 이름/);
  assert.match(issues.invalid, /starters/);
  assert.match(issues.sparse, /도구 등록 실패/);
  assert.match(issues.shortcut, /링크 또는 정션/);
  assert.match(issues.filelink, /링크 또는 정션/);
  assert.match(issues.missing, /들어 있지 않은/);
  assert.equal(issues._template, undefined);
  const linkedRoot = path.join(root, 'linked-packs');
  fs.symlinkSync(dir, linkedRoot, 'junction');
  assert.deepEqual(loadPacks({ dir: linkedRoot, enabled }).status().active, []);
});

test('공통 도구와 묶음 간 이름 충돌은 묶음 단위로 거절된다', (t) => {
  const { dir, write } = fixture(t);
  const tool = (name) => `{ name: '${name}', description: '시험', parameters: { type: 'object' }, risk: 'read', capability: 'feed', run() {} }`;
  write('first', `module.exports = { id: 'first', tools: [${tool('pack_read')}] };`);
  write('second', `module.exports = { id: 'second', tools: [${tool('pack_read')}, ${tool('pack_other')}] };`);
  write('bad', `module.exports = { id: 'bad', tools: [${tool('todo_add')}] };`);
  const packs = loadPacks({ dir, enabled: ['bad', 'first', 'second'] });
  assert.deepEqual(packs.status().active, ['first']);
  assert.equal(packs.tools.has('pack_other'), false);
  assert.ok(packs.tools.has('todo_add'));
  assert.match(packs.status().issues.find((p) => p.id === 'bad').reason, /todo_add/);
  assert.match(packs.status().issues.find((p) => p.id === 'second').reason, /pack_read/);
  assert.deepEqual(loadPacks({ dir, enabled: ['second'] }).status().active, ['second']);
});

test('묶음 정책의 기본값과 잠금, 없는 ID, 손상 시 기본값 복귀를 확인한다', (t) => {
  const { root } = fixture(t);
  const policyFile = path.join(root, 'policy.json');
  const file = path.join(root, 'settings.json');
  const open = (policy) => {
    fs.writeFileSync(policyFile, JSON.stringify(policy));
    return createConfig({ file, policyFiles: [policyFile], readOnly: true });
  };
  assert.deepEqual(open({ defaults: { packs: { enabled: ['general'] } } }).get().packs.enabled, ['general']);
  fs.writeFileSync(file, JSON.stringify({ packs: { enabled: ['ce', 'missing-user'] } }));
  assert.deepEqual(open({ defaults: { packs: { enabled: ['general'] } } }).get().packs.enabled, ['ce', 'missing-user']);
  const locked = open({ locked: { packs: { enabled: ['general', 'missing-policy'] } } });
  assert.equal(locked.policy().broken, false);
  assert.deepEqual(locked.set({ packs: { enabled: [] } }).packs.enabled, ['general', 'missing-policy']);
  const result = loadPacks({ enabled: locked.get().packs.enabled }).status(undefined, locked.packReferences());
  assert.deepEqual(result.active, ['general']);
  assert.deepEqual(result.issues.map((p) => p.id), ['missing-policy', 'missing-user']);
  assert.deepEqual(open({ locked: { packs: { enabled: [] } } }).get().packs.enabled, []);
  assert.deepEqual(open({}).set({ packs: { enabled: ['../external'] } }).packs.enabled, ['ce', 'missing-user']);
  assert.deepEqual(open({}).set({ packs: { enabled: Array(1) } }).packs.enabled, ['ce', 'missing-user']);
  for (const enabled of ['general', [1], ['C:\\path'], ['../external'], ['BAD']]) {
    const broken = open({ locked: { packs: { enabled } } });
    assert.equal(broken.policy().broken, true);
    assert.deepEqual(broken.get().packs.enabled, ['ce']);
    assert.deepEqual(broken.get().opencode.allowedProviders, []);
    assert.equal(broken.get().llm.baseUrl, '');
  }
});

test('묶음 작업도 방해 금지, 조용한 시간, 시간당 제한과 작업별 하루 한 번을 지킨다', async (t) => {
  const { dir, write } = fixture(t);
  write('office', `module.exports = { id: 'office', jobs: [{ id: 'daily', at: '12:00', text: '안내' }, { id: 'next', at: '12:00', text: '다음 안내' }] };`);
  const { jobs } = loadPacks({ dir, enabled: ['office'] });
  const config = structuredClone(DEFAULTS);
  config.capabilities.todo = false;
  config.capabilities.feed = false;
  config.proactive.maxPerHour = 1;
  const spoken = [];
  const kv = new Map();
  let now = new Date(2026, 11, 23, 12, 0);
  const scheduler = createScheduler({ getConfig: () => config, store: { kv }, jobs, now: () => now, say: (p) => spoken.push(p.text) });
  config.pet.dnd = true;
  await scheduler.tick();
  config.pet.dnd = false;
  config.proactive.quietEnd = '13:00';
  await scheduler.tick();
  assert.deepEqual(spoken, []);
  config.proactive.quietEnd = '08:00';
  await scheduler.tick();
  await scheduler.tick();
  assert.deepEqual(spoken, ['안내']);
  now = new Date(2026, 11, 23, 13, 0);
  await scheduler.tick();
  assert.deepEqual(spoken, ['안내', '다음 안내']);
});

test('묶음 폴더는 상대 경로로도 읽고, 팀 분류표에 없는 분류는 저장하지 않는다', () => {
  const nodePath = require('node:path');
  const { loadPacks: load } = require('../app/main/packs');
  const relative = nodePath.relative(process.cwd(), nodePath.join(__dirname, '..', 'app', 'packs'));
  assert.deepEqual(load({ dir: relative, enabled: ['general'] }).active.map((p) => p.id), ['general']);
  const { normalizeIssue } = require('../app/main/team/schema');
  const make = (categories) => normalizeIssue({ title: '제목', summary: '내용', category: '없는 분류' }, { author: { id: 'u12345678', name: '연습이' }, now: new Date(2026, 0, 1), categories }).issue.category;
  assert.equal(make(['장비', '그 밖']), '그 밖');
  assert.equal(make(['장비', '기타']), '기타');
});
