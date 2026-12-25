'use strict';
// 프론티어가 아닌 모델이 도구를 부르며 자주 하는 실수. 뜻이 하나로 정해지는 것만 고치고 나머지는 되돌려 보낸다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { repair, readCall, toolName } = require('../app/main/agent/repair');
const { validateArgs } = require('../app/main/agent/registry');
const { createTurn } = require('../app/main/agent/turn');
const { loadPacks } = require('../app/main/packs');

const tools = loadPacks({ enabled: ['ce'] }).tools;
const of = (name) => tools.get(name).parameters;
const run = (name, raw) => { const r = repair(of(name), raw); const c = validateArgs(of(name), r.args); return c.ok ? { args: c.args, fixes: r.fixes } : { error: c.error, fixes: r.fixes }; };

test('맞게 부른 것은 한 글자도 바꾸지 않는다', () => {
  for (const [name, args] of [['todo_add', { title: '보고서 "초안" 보내기', due: '2026-12-26' }], ['screen_do', { steps: [{ do: 'type', target: '#3', text: '줄 1\n줄 2' }, { do: 'click', target: '저장' }] }], ['feed_search', {}], ['project_log', { project: 'A', records: [{ kind: 'note', text: 'x' }] }]]) {
    const r = repair(of(name), JSON.stringify(args));
    assert.deepEqual([r.args, r.fixes], [args, []], name);
  }
});

test('JSON을 조금 틀리게 적은 것을 읽는다', () => {
  const want = { title: '보고서 초안', due: '2026-12-26' };
  for (const raw of [
    '```json\n{"title":"보고서 초안","due":"2026-12-26"}\n```', '{"title":"보고서 초안","due":"2026-12-26",}', '{"title":"보고서 초안","due":"2026-12-26"',
    "{'title': '보고서 초안', 'due': '2026-12-26'}", '{title: "보고서 초안", due: "2026-12-26"}', '{\u201ctitle\u201d: \u201c보고서 초안\u201d, \u201cdue\u201d: \u201c2026-12-26\u201d}',
    '이렇게 부를게: {"title":"보고서 초안","due":"2026-12-26"} 됐지?', '"{\\"title\\":\\"보고서 초안\\",\\"due\\":\\"2026-12-26\\"}"', '[{"title":"보고서 초안","due":"2026-12-26"}]',
    '{"name":"todo_add","arguments":{"title":"보고서 초안","due":"2026-12-26"}}', '{"arguments":"{\\"title\\":\\"보고서 초안\\",\\"due\\":\\"2026-12-26\\"}"}', '{"Title":"보고서 초안","deadline":"2026-12-26","note":None}'
  ]) assert.deepEqual(run('todo_add', raw).args, want, raw);
  assert.deepEqual(run('draft_copy', '{"text":"첫 줄\n둘째 줄"}').args, { text: '첫 줄\n둘째 줄' });
  assert.deepEqual(run('draft_copy', "{'text': \"don't\"}").args, { text: "don't" });
  assert.deepEqual(run('draft_copy', "{'text': 'it's fine'}").args, { text: "it's fine" });
});

test('화면 단계를 다르게 적어도 알아듣는다', () => {
  const want = [{ do: 'type', target: '이름', text: '홍보팀' }, { do: 'click', target: '저장' }];
  for (const steps of [
    [{ action: 'input', element: '이름', value: '홍보팀' }, { action: 'press', element: '저장' }],
    [{ type: 'fill', name: '이름', content: '홍보팀' }, { type: 'tap', name: '저장' }],
    JSON.stringify(want), ['type 이름 = 홍보팀', 'click 저장'], '1. type 이름: 홍보팀\n2. click 저장'
  ]) assert.deepEqual(run('screen_do', { steps }).args, { steps: want }, JSON.stringify(steps));
  assert.deepEqual(run('screen_do', { steps: { do: 'click', target: 12 } }).args, { steps: [{ do: 'click', target: '12' }] });
  assert.deepEqual(run('screen_do', { actions: [{ do: 'press', text: 'ctrl+s' }] }).args, { steps: [{ do: 'key', text: 'ctrl+s' }] });
  assert.deepEqual(run('screen_start', { goal: '적기', plan: '1. 연다\n2. 적는다' }).args.plan, ['연다', '적는다']);
});

test('짐작이 필요한 것은 고치지 않고 되돌려 보낸다', () => {
  assert.match(run('todo_add', '{"title":"보고서 초').error, /JSON/); // 글 중간에서 끊긴 것을 이어 붙이지 않는다
  assert.match(run('todo_add', '{"due":"2026-12-26"}').error, /title/);
  assert.match(run('todo_done', '{"foo":"bar"}').error, /id/);
  assert.match(run('screen_do', { steps: ['저장을 눌러 줘'] }).error, /객체/);
  assert.match(run('screen_do', { steps: [{ do: 'destroy', target: 'x' }] }).error, /중 하나/);
  assert.match(run('files_save', '바탕화면에 저장').error, /JSON/); // 꼭 필요한 칸이 둘이면 나누어 짐작하지 않는다
  assert.deepEqual(run('memory_save', '커피는 디카페인'), { args: { text: '커피는 디카페인' }, fixes: ['bare'] });
});

test('도구 이름의 군더더기를 뗀다', () => {
  for (const n of ['cemong_todo_add', 'functions.todo_add', 'todo-add', 'todoAdd', 'mcp__cemong__todo_add', ' TODO_ADD ']) assert.equal(toolName(n), 'todo_add', n);
  const registry = { get: (n) => tools.get(n) || null };
  assert.equal(readCall(registry, { name: 'cemong_todo_add', arguments: '{"title":"a"}' }).tool.name, 'todo_add');
  assert.equal(readCall(registry, { name: 'delete_everything', arguments: '{}' }).tool, null);
});

test('고친 값이 승인 카드에 그대로 보이고, 승인을 건너뛰지 않는다', async () => {
  const seen = [];
  const tool = { name: 'draft_copy', label: '초안 복사', risk: 'write', capability: 'clipboard', parameters: of('draft_copy'), preview: (a) => ({ title: 't', body: a.text }), run: async (a) => { seen.push(['run', a.text]); return { ok: true, verified: true }; } };
  const turn = createTurn({ registry: { get: (n) => (n === 'draft_copy' ? tool : null) }, bus: { emit() {} }, send() {}, ctx: { signal: new AbortController().signal, session: 's' }, gate: { ask: async (t, a) => { seen.push(['ask', t.name, a.text]); return seen.length < 3; } } });
  assert.equal((await turn.call({ id: '1', name: 'cemong_draft_copy', arguments: '{"content":"안녕하세요"}' })).ok, true);
  assert.equal((await turn.call({ id: '2', name: 'draft_copy', arguments: '{"content":"다른 글"}' })).denied, true);
  assert.deepEqual(seen, [['ask', 'draft_copy', '안녕하세요'], ['run', '안녕하세요'], ['ask', 'draft_copy', '다른 글']]);
});
