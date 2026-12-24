'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { openStore } = require('../app/main/store/db');

test('파일 저장소가 WAL과 스키마 버전을 유지하고 색인도 함께 갱신한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-store-'));
  const file = path.join(dir, 'store.sqlite');
  let store;
  try {
    store = openStore(file);
    const item = store.feeds.add({ title: '고객A', text: '한글검색 "A"B" * a% b_ c\\', meta: { hash: 'abc' } });
    store.feeds.add({ text: 'ax by cz ' + '가'.repeat(200000) });
    assert.equal(store.feeds.list()[0].text.length, 200000);
    for (const query of ['한글', '글검색', '"A"B"', '"', 'a%', 'b_', 'c\\', '고객A']) {
      assert.deepEqual(store.feeds.list({ query }).map(({ id }) => id), [item.id]);
    }
    for (const query of ['AND : (', '*:*', '\0x!']) {
      assert.deepEqual(store.feeds.list({ query }), []);
    }
    assert.equal(store.feeds.hasHash('abc'), true);
    const raw = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(raw.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
      assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 2);
    } finally {
      raw.close();
    }
    store.close();
    store = openStore(file);
    assert.deepEqual(store.feeds.get(item.id), item);
    assert.equal(store.feeds.remove(item.id), true);
    assert.deepEqual(store.feeds.list({ query: '글검색' }), []);
    assert.equal(store.feeds.hasHash('abc'), false);
  } finally {
    store?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('할 일, 메모, 대화, JSON 값을 내보내고 비울 수 있다', () => {
  const store = openStore(':memory:');
  try {
    const todo = store.todos.add({ title: '점검', due: '2026-12-20' });
    const now = '2026-12-23T00:00:00.000Z';
    assert.deepEqual(store.todos.dueForReminder(now), [todo]);
    store.todos.update(todo.id, { remindedAt: now });
    assert.deepEqual(store.todos.dueForReminder(now), []);
    assert.ok(store.todos.update(todo.id, { status: 'done' }).doneAt);
    assert.deepEqual(store.todos.list({ status: 'open' }), []);
    assert.equal(store.todos.update(todo.id, { status: 'open' }).doneAt, null);
    store.memories.add({ text: '담당 고객A', category: '업무' });
    assert.equal(store.memories.list({ query: '고객' }).length, 1);
    const first = store.chat.append({ session: 'one', role: 'user', content: '첫 메시지' });
    const second = store.chat.append({ session: 'one', role: 'assistant', content: '둘째', extra: { sample: true } });
    store.chat.append({ session: 'two', role: 'user', content: '다른 세션' });
    assert.deepEqual(store.chat.list({ session: 'one' }), [first, second]);
    assert.deepEqual(store.chat.list({ session: 'one', limit: 1 }), [second]);
    assert.deepEqual(store.chat.sessions(), ['two', 'one']);
    store.chat.clear('two');
    assert.deepEqual(store.chat.sessions(), ['one']);
    assert.equal(store.kv.get('missing', 42), 42);
    store.kv.set('value', null);
    assert.equal(store.kv.get('value', 42), null);
    store.kv.set('value', [1, true]);
    assert.deepEqual(store.exportAll().kv, { value: [1, true] });
    store.feeds.add({ title: '색인 삭제 확인', text: '지워지는 자료' });
    store.wipe();
    assert.deepEqual(store.exportAll(), { feeds: [], todos: [], memories: [], chat: [], kv: {} });
    assert.deepEqual(store.feeds.list({ query: '지워지는' }), []);
  } finally {
    store.close();
  }
});

test('자료 전체를 파일로 내보내면 화면에서 읽은 것과 같고, 못 적으면 반쪽 파일을 남기지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-export-'));
  const store = openStore(path.join(dir, 'cemong.db'));
  try {
    for (let i = 0; i < 30; i += 1) store.feeds.add({ title: `자료 ${i}`, text: `세정 조건 ${i}\n둘째 줄`, meta: { hash: `h${i}` } });
    store.todos.add({ title: '검토' });
    store.memories.add({ text: '예전 분류', category: 'user' });
    store.chat.append({ session: 'one', role: 'user', content: '첫 말', extra: { a: 1 } });
    store.chat.append({ session: 'one', role: 'assistant', content: '둘째 말' });
    store.kv.set('value', { a: [1] });
    const file = path.join(dir, '내 자료.json');
    fs.writeFileSync(file, '예전 파일');
    await store.exportTo(file);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(saved, JSON.parse(JSON.stringify(store.exportAll())));
    assert.deepEqual([saved.feeds.length, saved.feeds[0].title, saved.memories[0].kind, saved.chat.map((c) => c.content)], [30, '자료 29', 'fact', ['첫 말', '둘째 말']]);
    await assert.rejects(store.exportTo(path.join(dir, '없는 폴더', 'a.json')));
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes('.tmp')), []);
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
