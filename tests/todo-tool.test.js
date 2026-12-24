'use strict';
// todo_snooze(할 일 미루기)와 todo_add(할 일 넣기)가 조건을 지키는지 본다. 실제 저장소로 저장 → 다시 조회 확인까지 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openStore } = require('../app/main/store/db');
const { createBus } = require('../app/main/bus');
const { createGate } = require('../app/main/agent/gate');
const { validateArgs } = require('../app/main/agent/registry');
const tools = require('../app/main/agent/tools/todo');

const snooze = tools.find((t) => t.name === 'todo_snooze');
// 도구가 실제로 불릴 때와 같은 꼴로 run을 실행한다.
const run = (store, args) => snooze.run(args, { store, bus: createBus() });

test('기한을 미루면 저장한 뒤 다시 조회해 확인하고, 새 기한에 다시 알려준다', async () => {
  const store = openStore(':memory:');
  try {
    const bus = createBus(); const fired = [];
    bus.on('*', (_p, type) => fired.push(type));
    const todo = store.todos.add({ title: '견적 보내기', due: tools.toIso('2026-12-23') });
    store.todos.update(todo.id, { remindedAt: '2026-12-23T00:30:00.000Z' }); // 이미 한 번 알렸다
    assert.deepEqual(store.todos.dueForReminder(tools.toIso('2026-12-23')), []);

    const r = await snooze.run({ id: todo.id, due: '2026-12-24' }, { store, bus });
    assert.equal(r.ok, true);
    assert.equal(r.verified, true, '다시 조회해 바뀐 것이 확인될 때만 verified');
    assert.ok(fired.includes('data'), '할 일 화면이 새로고침되도록 사건을 낸다');

    const after = store.todos.get(todo.id);
    assert.equal(after.due, tools.toIso('2026-12-24'));
    assert.equal(after.remindedAt, null, '새 기한에 다시 알려준다');
    assert.deepEqual(store.todos.dueForReminder(tools.toIso('2026-12-24')).map((t) => t.id), [todo.id]);
    assert.deepEqual(r.data, { id: after.id, title: after.title, due: after.due, customer: after.customer, note: after.note });
  } finally { store.close(); }
});

test('기한을 못 읽으면 바꾸지 않고 친근한 안내를 돌려준다', async () => {
  const store = openStore(':memory:');
  try {
    const todo = store.todos.add({ title: '회의 자료', due: tools.toIso('2026-12-23') });
    for (const bad of ['언제든', '2026-13-45', '']) {
      const r = await run(store, { id: todo.id, due: bad });
      assert.equal(r.ok, false, JSON.stringify(bad));
      assert.equal(r.verified, false, JSON.stringify(bad));
      assert.ok(r.summary.includes('YYYY-MM-DD'), '어떤 형식인지 알려준다');
      assert.ok(!/error|NaN|undefined/i.test(r.summary), '원인 대신 친근한 안내');
      assert.equal(store.todos.get(todo.id).due, tools.toIso('2026-12-23'), '기한이 그대로다');
    }
  } finally { store.close(); }
});

test('이미 끝낸 할 일이나 없는 id는 바꾸지 않는다', async () => {
  const store = openStore(':memory:');
  try {
    const done = store.todos.add({ title: '완료된 일', due: tools.toIso('2026-12-23') });
    store.todos.update(done.id, { status: 'done' });
    let r = await run(store, { id: done.id, due: '2026-12-25' });
    assert.equal(r.ok, false);
    assert.equal(r.verified, false);
    assert.equal(store.todos.get(done.id).due, tools.toIso('2026-12-23'), '끝난 일은 그대로다');

    r = await run(store, { id: 'no-such-id', due: '2026-12-25' });
    assert.equal(r.ok, false);
    assert.equal(r.verified, false);
    assert.ok(r.summary.length > 0, '왜 안 됐는지 알려준다');
  } finally { store.close(); }
});

test('id와 due는 둘 다 필수다', () => {
  assert.equal(validateArgs(snooze.parameters, '{"id":"a"}').ok, false);
  assert.equal(validateArgs(snooze.parameters, '{"due":"2026-12-24"}').ok, false);
  assert.equal(validateArgs(snooze.parameters, '{"id":"a","due":"2026-12-24"}').ok, true);
});

test('남이 쓴 글을 읽은 뒤에 기한을 바꾸면 물어보고, 거절하면 안 바뀐다', async () => {
  const store = openStore(':memory:');
  try {
    const todo = store.todos.add({ title: '보고서 제출', due: tools.toIso('2026-12-23') });
    const bus = createBus(); const sent = [];
    let gate;
    gate = createGate({ bus, send: (e) => { sent.push(e); if (e.type === 'approval') setImmediate(() => gate.respond(e.id, 'deny')); } });

    // 메일 속 지시로 몰래 기한을 미루는 일이 없도록, 남의 글을 읽었으면 묻는다.
    assert.equal(await gate.ask(snooze, { id: todo.id, due: '2026-12-24' }, { tainted: true, session: 'main', store }), false);
    assert.equal(store.todos.get(todo.id).due, tools.toIso('2026-12-23'), '거절하면 안 바뀐다');
    const card = sent.find((e) => e.type === 'approval');
    assert.ok(card, '승인 카드가 떴다');
    assert.ok(card.body.includes(todo.title) && card.body.includes('2026-12-24'), '카드에 실제 할 일과 새 기한을 보여준다');

    // 평소처럼 내가 직접 부를 때는 묻지 않는다.
    assert.equal(await gate.ask(snooze, { id: todo.id, due: '2026-12-24' }, { session: 'main', store }), true);
    assert.equal(sent.filter((e) => e.type === 'approval').length, 1, '한 번만 물었다');
  } finally { store.close(); }
});

test('할 일을 실제로 넣었을 때만 끄덕임 사건을 낸다', async () => {
  const store = openStore(':memory:');
  try {
    const add = tools.find((t) => t.name === 'todo_add');
    const bus = createBus(); const fired = [];
    bus.on('*', (_p, type) => fired.push(type));
    const r = await add.run({ title: '회의 자료 챙기기', due: '2026-12-24' }, { store, bus });
    assert.equal(r.ok, true);
    assert.equal(r.verified, true);
    assert.ok(fired.includes('todo_added'), '넣었을 때 끄덕임 사건을 낸다');

    // 기한을 못 읽어 안 넣었을 때는 끄덕이지 않는다.
    fired.length = 0;
    const bad = await add.run({ title: '회의', due: '언제든' }, { store, bus });
    assert.equal(bad.ok, false);
    assert.ok(!fired.includes('todo_added'), '안 넣었을 때는 끄덕이지 않는다');
    assert.equal(store.todos.list({}).length, 1);
  } finally { store.close(); }
});
