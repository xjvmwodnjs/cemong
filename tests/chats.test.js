'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('../app/main/store/db');
const { migrations } = require('../app/main/store/schema');
const { createGuard } = require('../app/main/store/guard');
const { createChats } = require('../app/main/chats');
const { createUndo } = require('../app/main/care/undo');
const { createConfig } = require('../app/main/config');
const { createInstant } = require('../app/main/agent/instant');
const { createChatService } = require('../app/main/care/services');
const { registerIpc } = require('../app/main/ipc');

function dirFor(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '지난대화-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setup(t, { file, agent, getConfig, gate } = {}) {
  const changes = [];
  let at = Date.UTC(2026, 0, 1);
  const now = () => new Date(at);
  const step = (ms = 1) => { at += ms; };
  const dir = file ? path.dirname(file) : fs.mkdtempSync(path.join(os.tmpdir(), '지난대화-'));
  const raw = openStore(file || path.join(dir, 'chat.db'), { now });
  t.after(() => raw.close());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const onChange = (kind) => changes.push(kind);
  const undo = createUndo({ onChange, now: () => at });
  const store = undo.watch(raw);
  const config = { chat: { keepPast: true } };
  getConfig ||= () => config;
  agent ||= { busy: () => false, stop() {}, forget: (s) => changes.push('forget:' + s) };
  gate ||= { clearSession: (s) => changes.push('clear:' + s) };
  const chats = createChats({ store, agent, gate, getConfig, undo, onChange, now });
  const add = (content, role = 'user') => store.chat.append({ session: 'main', role, content });
  return { chats, store, undo, changes, config, add, step, agent, gate, getConfig };
}

test('보관과 열기는 같은 글을 옮기고, 연달아 두 대화를 다시 열 수 있다', (t) => {
  const { chats, store, add, step, config, changes } = setup(t);
  const first = add('가'.repeat(43) + '\n두 번째 줄');
  step();
  const reply = add('답변', 'assistant');
  const { kept: a } = chats.putAway();
  assert.match(a, /^past:[a-z0-9]+$/);
  assert.equal(createGuard().key(a), a);
  assert.deepEqual(chats.list(), { ok: true, items: [{ id: a, title: '가'.repeat(40), count: 2, at: reply.createdAt }] });
  assert.deepEqual(store.chat.list({ session: 'main' }), []);
  step();
  const b = add('두 번째 대화');
  config.chat.keepPast = false;
  assert.deepEqual(chats.open(a), { ok: true });
  assert.deepEqual(store.chat.list({ session: 'main' }), [first, reply]);
  assert.match(changes.slice(-3).join(','), /^clear:main,forget:main,chat$/);
  assert.equal(chats.open(a).ok, false);
  assert.deepEqual(store.chat.list({ session: 'main' }), [first, reply]);
  assert.equal(chats.open(chats.list().items[0].id).ok, true);
  assert.deepEqual(store.chat.list({ session: 'main' }), [b]);
  assert.deepEqual(chats.putAway(), { ok: true, kept: null });
  config.chat.keepPast = true;
  add('안내', 'assistant');
  assert.equal(chats.putAway().kept, null);
  assert.equal(chats.list().items.length, 1);
});

test('답하는 동안 열기는 아무것도 바꾸지 않는다', (t) => {
  const { chats, add, store } = setup(t, { agent: { busy: () => true, stop() {}, forget() {} } });
  add('지난 말');
  const { kept } = chats.putAway();
  const active = add('지금 말');
  assert.deepEqual(chats.open(kept), { ok: false, busy: true, error: '답하는 중이야. 끝나면 다시 열어 줘.' });
  assert.deepEqual(store.chat.list({ session: 'main' }), [active]);
  assert.equal(chats.list().items[0].id, kept);
});

test('지운 글은 ID, 시각, 입력 순서 그대로 돌아오고 30분 뒤에는 돌아오지 않는다', (t) => {
  const { chats, add, store, undo, step, changes } = setup(t);
  add('질문');
  add('대답', 'assistant');
  add('다음 질문');
  const { kept } = chats.putAway();
  const before = store.chat.list({ session: kept });
  const removed = chats.remove(kept);
  assert.ok(removed.ok && removed.undo);
  assert.equal(chats.list().items.length, 0);
  add('지운 뒤 새로 쓴 글');
  assert.equal(undo.run(removed.undo).ok, true);
  assert.deepEqual(store.chat.list({ session: kept }), before);
  assert.equal(changes.at(-1), 'chat');
  const again = chats.remove(kept);
  step(30 * 60000 + 1);
  assert.equal(undo.run(again.undo).ok, false);
});

test('오래된 대화부터 200개로 줄이고 모두 지워도 main은 남는다', (t) => {
  const { chats, add, step, store } = setup(t);
  const ids = [];
  for (let i = 0; i < 202; i += 1) {
    add('질문 ' + i);
    ids.push(chats.putAway().kept);
    step();
  }
  assert.deepEqual(chats.list({ limit: 300 }).items.map((row) => row.id), ids.slice(2).reverse());
  const active = add('지금 말');
  assert.deepEqual(chats.removeAll(), { ok: true, count: 200 });
  assert.deepEqual(store.chat.list({ session: 'main' }), [active]);
});

test('0.16.1의 표로 시작해도 예전 main 조회와 보존 기간이 통한다', (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), '옛대화-')), 'old.db');
  const old = new DatabaseSync(file);
  for (const migration of migrations.slice(0, 2)) old.exec(migration);
  old.exec('PRAGMA user_version = 2');
  old.prepare('INSERT INTO chat VALUES (?, ?, ?, ?, ?, ?)').run('old', 'main', 'user', '예전 말', '{}', '2025-12-01T00:00:00.000Z');
  old.close();
  const { chats, store, add, step } = setup(t, { file });
  assert.deepEqual(chats.list().items, []);
  const { kept } = chats.putAway();
  assert.equal(store.chat.list({ session: kept })[0].id, 'old');
  add('지금 말');
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    // 0.16.1에서도 화면과 AI는 main을 지정해 읽는다.
    assert.deepEqual(reader.prepare('SELECT * FROM chat WHERE session = ? ORDER BY createdAt DESC, rowid DESC LIMIT ?')
      .all('main', 200).map((row) => row.content), ['지금 말']);
    assert.equal(reader.prepare('PRAGMA user_version').get().user_version, 2);
  } finally { reader.close(); }
  step(3 * 86400000);
  assert.equal(store.expire(2), 2);
  assert.equal(chats.list().items.length, 0);
});

test('정책 locked.chat.keepPast가 사용자 설정보다 먼저 적용된다', (t) => {
  const dir = dirFor(t);
  const policy = path.join(dir, 'policy.json');
  fs.writeFileSync(policy, JSON.stringify({ locked: { chat: { keepPast: false } } }));
  const config = createConfig({ file: path.join(dir, 'settings.json'), policyFiles: [policy] });
  assert.equal(config.get().chat.keepPast, false);
  config.set({ chat: { keepPast: true } });
  assert.equal(config.get().chat.keepPast, false);
});

function ipcFor({ store, getConfig, agent, gate, undo }, bus) {
  const handlers = new Map();
  registerIpc({ ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) }, store, config: { get: getConfig }, agent, gate, undo, bus });
  return (channel, payload) => handlers.get(channel)({ senderFrame: { url: 'file:///chat.html' } }, payload);
}

test('chat:clear 뒤 늦게 끝난 즉석 답은 새 대화에 저장되지 않는다', async (t) => {
  const s = setup(t);
  const bus = { emit() {} };
  const engine = { busy: () => false, stop: () => false, forget() {} };
  const work = Promise.withResolvers();
  const instant = createInstant({ store: s.store, bus, getConfig: s.getConfig, kits: [{
    match: () => ({ kind: 'slow' }), kinds: ['slow'], run: () => work.promise
  }] });
  const agent = createChatService({ instant, direct: engine, openCode: engine, policyBroken: () => false });
  const call = ipcFor({ ...s, agent }, bus);
  const events = [];
  const entry = agent.launch({ text: '느린 질문', send: (e) => events.push(e.type) });
  const result = await call('chat:clear', 'main');
  assert.ok(result.ok && result.kept);
  s.add('새 질문');
  work.resolve({ content: '늦은 답변' });
  assert.equal((await entry.done).stopped, true);
  assert.deepEqual(events, ['start', 'stopped']);
  assert.deepEqual(s.store.chat.list({ session: 'main' }).map((row) => row.content), ['새 질문']);
  assert.equal((await call('past:list')).items[0].count, 1);
});

test('chat:clear가 준비 중인 대화도 멈춘다', async (t) => {
  const s = setup(t);
  const bus = { emit() {} };
  const preparing = Promise.withResolvers();
  let started = false;
  const engine = { busy: () => false, stop: () => false, forget() {}, run() { started = true; } };
  const agent = createChatService({ instant: { match: () => null }, direct: engine, openCode: engine,
    policyBroken: () => false, aside: { stop: () => preparing.promise } });
  const entry = agent.launch({ text: '준비 중', send() {} });
  const call = ipcFor({ ...s, agent }, bus);
  assert.deepEqual(await call('chat:clear'), { ok: true, kept: null });
  preparing.resolve();
  assert.equal((await entry.done).stopped, true);
  assert.equal(started, false);
});
