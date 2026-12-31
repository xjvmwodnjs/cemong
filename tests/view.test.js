'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTurn } = require('../app/main/agent/turn');
const { viewOf, limitViews } = require('../app/main/agent/view');
const { createVault } = require('../app/main/privacy/vault');
const { createAgent, pickHistory } = require('../app/main/agent/loop');
const { toolResult } = require('../app/main/integrations/format');
const { setup, setupEngine } = require('./helpers/agent');

const tool = { name: 'list_rows', label: '신청 목록', capability: 'features', risk: 'read', parameters: { type: 'object' } };
const rows = (n, make = (i) => ({ title: `신청 ${i}` })) => Array.from({ length: n }, (_, i) => make(i));
const privateRows = rows(3, (i) => ({ title: `신청 ${i}`, owner: '가상담당자', email: 'person@inbox.example.internal', phone: '010-0000-1234', summary: '화면전용값' }));
const makeVault = () => createVault({ getOptions: () => ({ me: '가상담당자' }) });

test('두 단계까지 가장 긴 객체 목록을 고르고 보일 칸만 정리한다', () => {
  const data = { short: rows(3), nested: { items: rows(4, (i) => ({ title: '가'.repeat(330), due_date: '2027-01-02', ok: i > 0, blank: null,
    note: '<자료 제목="편지">본문</자료>', tags: ['포장', 2], ignored: { a: 1 } })), further: { items: rows(5) } } };
  const view = viewOf(tool, data, { label: '신청' });
  assert.deepEqual([view.label, view.total, view.rows.length], ['신청', 4, 4]);
  assert.deepEqual(view.columns.map((c) => c.label), ['제목', '기한', 'ok', 'tags']);
  assert.deepEqual(view.rows[0], { title: '가'.repeat(300), due_date: '2027-01-02', ok: false, tags: '포장, 2' });
  assert.equal(viewOf(tool, rows(2), {}), null);
  assert.equal(viewOf(tool, rows(3, () => ({ empty: null, text: '<자료>본문</자료>' })), {}), null);
  assert.equal(viewOf(tool, { items: [{ title: '가' }, 3, {}] }, {}), null);
});

test('100줄과 60KB 상한을 지키며 전체 건수를 남긴다', () => {
  const data = rows(135, () => Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['col' + i, '가'.repeat(300)])));
  const view = viewOf(tool, data, {});
  assert.deepEqual([view.total, view.rows.length], [135, 100]);
  const limited = limitViews([view, view, view]);
  assert.equal(limited.length, 3);
  assert.ok(Buffer.byteLength(JSON.stringify(limited)) <= 60 * 1024);
  assert.ok(limited.every((v) => v.total === 135 && v.rows.length > 0 && v.rows.length < 100));
});

function runner(tools, unattended = false) {
  const ctx = { signal: new AbortController().signal, vault: makeVault(), unattended };
  const registry = { get: (name) => tools.find((t) => t.name === name) };
  const turn = createTurn({ registry, gate: { ask: async () => true }, bus: { emit() {} }, send() {}, ctx });
  return { turn, call: (name, args = {}) => turn.call({ name, arguments: JSON.stringify(args) }) };
}

test('읽기 도구의 마지막 성공 목록만 보관하고 표시 대상을 거른다', async () => {
  const make = (name, options) => ({ ...tool, name, label: name, run: async (a) => ({ ok: !a.fail, data: rows(a.short ? 2 : 3, () => ({ title: a.title || name })) }), ...options });
  const tools = [
    make('feature_a'), make('feature_b'), make('common_tool', { capability: 'team', view: true }),
    make('company_tool', { capability: 'connections', source: 'company-read' }),
    make('optout', { capability: 'connections', source: 'company-read', view: false }),
    make('screen_tool', { capability: 'computer', view: true }), make('plain_tool', { capability: 'team' }),
    make('window_tool', { capability: 'window', view: true }), make('clip_tool', { capability: 'clipboard', view: true }),
    make('write_tool', { risk: 'personal', view: true })
  ];
  const { turn, call } = runner(tools);
  for (const t of tools) await call(t.name);
  assert.deepEqual(turn.views().map((v) => v.label), ['feature_b', 'common_tool', 'company_tool']);
  await call('company_tool', { title: '최신' });
  await call('company_tool', { fail: true });
  assert.equal(turn.views()[2].rows[0].title, '최신');
  await call('company_tool', { short: true });
  assert.equal(turn.views().length, 2);
  const unattended = runner(tools, true);
  await unattended.call('feature_a');
  assert.deepEqual(unattended.turn.views(), []);
});

test('사내 결과의 자료 경계를 유지하며 목록에서는 사적인 줄과 비밀값을 뺀다', async () => {
  const connection = { ...tool, capability: 'connections', source: 'company-read' };
  const input = [...privateRows, { title: '급여 내역' }, { title: '연결', summary: 'masked-secret' }];
  connection.run = async () => toolResult({ label: '연결' }, connection, input, true, ['masked-secret']);
  const { turn, call } = runner([connection]);
  const result = await call(tool.name);
  assert.match(result.data, /^<자료/);
  const [view] = turn.views();
  assert.equal(view.total, 4);
  assert.equal(view.rows[0].owner, '[나]');
  assert.equal(view.rows[0].phone, '[전화번호]');
  assert.equal(view.rows[0].email, '[이메일]');
  assert.doesNotMatch(JSON.stringify(view), /가상담당자|person@inbox|010-0000|급여|masked-secret/);
});

const readTool = { ...tool, run: async () => ({ ok: true, data: privateRows }) };
function checkSaved(store, events, vault) {
  const event = events.filter((e) => e.type === 'final').at(-1);
  const saved = store.chat.list({ session: 'main' }).at(-1);
  assert.equal(event.views[0].rows.length, 3);
  assert.deepEqual(event.views, saved.extra.views);
  assert.deepEqual(vault.reveal(event).views, event.views);
  assert.doesNotMatch(JSON.stringify(event.views), /가상담당자|person@inbox|010-0000/);
  assert.doesNotMatch(JSON.stringify(pickHistory(store.chat.list({ session: 'main' }), 10000)), /화면전용값|views/);
}

test('직접 대화에서는 화면과 저장에 같은 가린 목록이 붙는다', async (t) => {
  const deps = setup(t);
  const vault = makeVault();
  let calls = 0;
  const registry = { get: () => readTool, specs: () => [] };
  const getClient = () => ({ chat: async ({ messages }) => {
    calls += 1;
    if (calls === 1) return { toolCalls: [{ id: '1', name: tool.name, arguments: '{}' }] };
    if (calls === 3) assert.doesNotMatch(JSON.stringify(messages), /화면전용값|views/);
    return { content: '확인했어', toolCalls: [] };
  } });
  const agent = createAgent({ ...deps, registry, getClient, baseCtx: { vault } });
  assert.equal((await agent.run({ text: '신청 보여 줘', send: deps.send })).ok, true);
  checkSaved(deps.store, deps.events, vault);
  assert.equal((await agent.run({ text: '다시 알려 줘', send: deps.send, unattended: true })).ok, true);
  assert.equal(Object.hasOwn(deps.events.at(-1), 'views'), false);
});

test('OpenCode 대화에서도 같은 가린 목록이 저장되며 지난 대화에는 글만 보낸다', async (t) => {
  const deps = setup(t);
  const vault = makeVault();
  deps.baseCtx.vault = vault;
  deps.registry = { get: () => readTool, specs: () => [{ function: readTool }] };
  let calls = 0;
  const { run } = setupEngine(t, deps, { prompt: async (p, request) => {
    if (++calls === 1) await request(tool.name, {});
    else assert.doesNotMatch(p.text, /화면전용값|views/);
  } });
  assert.equal((await run('신청 보여 줘')).ok, true);
  checkSaved(deps.store, deps.events, vault);
  assert.equal((await run('이어서 알려 줘')).ok, true);
});
