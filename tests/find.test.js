'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('../app/main/store/db');
const { createFind } = require('../app/main/find');
const { makeApp, makeTeam } = require('./helpers/ledger');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '전체찾기-'));
  let at = Date.UTC(2026, 0, 1);
  const store = openStore(path.join(dir, 'find.db'), { now: () => new Date(at++) });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const chat = (session, content, role = 'user') => store.chat.append({ session, role, content });
  return { store, chat };
}

test('그룹 순서, 여러 낱말의 순위, 대화 합치기와 반환 모양', (t) => {
  const { store, chat } = setup(t);
  const due = '2026-01-05T00:00:00.000Z';
  const older = store.todos.add({ title: 'Alpha', note: '자료 베타', due });
  const newer = store.todos.add({ title: '베타만' });
  const newFull = store.todos.add({ title: '자료 검토', note: '베타 ALPHA' });
  const feed = store.feeds.add({ title: '보고서', text: '가'.repeat(140) + '\nALPHA 베타 ' + '나'.repeat(100), kind: 'file' });
  chat('past:one', '대화 제목\n다음 줄');
  chat('past:one', 'alpha', 'assistant');
  const last = chat('past:one', '베타', 'assistant');
  chat('main', '베타');
  chat('main', '베타가 또 나와', 'assistant');
  chat('feature:internal', 'alpha 베타');
  const project = { id: 'p', name: '과제 이름', goal: 'Alpha 베타', stage: 'doing', lastAt: due };
  const record = { id: 'r', projectId: 'p', projectName: project.name, title: '베타 기록', text: 'alpha', updatedAt: due };
  const ledger = { get: () => ({ projects: () => [project], search: () => ({ items: [record], total: 1 }) }) };
  const { find } = createFind({ store, ledger });
  const result = find('  aLpHa   베타  ');
  assert.equal(result.query, 'aLpHa   베타');
  assert.deepEqual(result.groups.map((g) => g.id), ['todos', 'feeds', 'chats', 'projects', 'records']);
  const [todos, feeds, chats, projects, records] = result.groups;
  assert.deepEqual(todos.items.map((r) => r.id), [newFull.id, older.id, newer.id]);
  assert.deepEqual({ status: todos.items[1].status, due: todos.items[1].due }, { status: 'open', due });
  assert.equal(feeds.items[0].id, feed.id);
  assert.equal(feeds.items[0].kind, 'file');
  assert.match(feeds.items[0].snippet, /ALPHA 베타/);
  assert.equal(feeds.items[0].snippet.length, 90);
  assert.deepEqual(chats.items.map(({ snippet, ...r }) => r), [
    { id: 'past:one', title: '대화 제목', count: 3, at: last.createdAt },
    { id: 'main', title: '베타', count: 2, at: chats.items[1].at }
  ]);
  assert.equal(projects.items[0].status, 'doing');
  assert.equal(records.items[0].projectId, 'p');
  assert.equal(records.items[0].project, project.name);
  assert.equal(find('베타', { limit: 1 }).groups[0].total, 3);
  assert.deepEqual(find('   '), { ok: true, query: '', groups: [] });
});

test('초성은 제목에서만 찾고, 다른 낱말과 함께 적으면 둘 다 맞는 것이 먼저 나온다', (t) => {
  const { store, chat } = setup(t);
  store.todos.add({ title: '수율 정리' }); store.todos.add({ title: '메모', note: '수요일에 수율 이야기' });
  const feed = store.feeds.add({ title: '알파 수율 결과', text: '첫 줄 ' + '가'.repeat(400) + ' 베타', kind: 'file' }); store.feeds.add({ title: '회의록', text: '수율 회의', kind: 'text' });
  chat('main', '수율 알려 줘'); chat('past:one', '점심 골라 줘'); chat('past:one', '수율은 다음에', 'assistant');
  const { find } = createFind({ store });
  const of = (q) => Object.fromEntries(find(q).groups.map((g) => [g.id, g.items.map((i) => i.title)]));
  assert.deepEqual(of('ㅅㅇ'), { todos: ['수율 정리'], feeds: ['알파 수율 결과'], chats: ['수율 알려 줘'] });
  assert.deepEqual(find('ㅅㅇ 베타').groups.find((g) => g.id === 'feeds').items.map((i) => i.id), [feed.id]);
  assert.deepEqual(of('수율'.normalize('NFD')), of('수율'), '자모로 풀린 글을 붙여 넣어도 같다');
  assert.deepEqual(of('ㅅ'), {}); // 한 글자는 치는 중일 때가 많다
});

test('한 글자와 %·_를 그대로 찾고 보관함 오류가 개인 검색을 막지 않는다', (t) => {
  const { store, chat } = setup(t);
  const feed = store.feeds.add({ title: '표시 A%_ 와 별', text: '찾을 글 É' });
  store.feeds.add({ title: '표시 ABC 와 점', text: '다른 글' });
  chat('main', '표시 A%_ 와 별 É');
  chat('past:other', '표시 ABC 와 점');
  const ledger = { get() { throw new Error('사본 오류'); } };
  const { find } = createFind({ store, ledger });
  for (const query of ['%', '_', 'a%_', '%_', '별', 'é']) {
    const { groups } = find(query);
    assert.deepEqual(groups.map((g) => g.id), ['feeds', 'chats'], query);
    assert.deepEqual(groups[0].items.map((r) => r.id), [feed.id], query);
    assert.deepEqual(groups[1].items.map((r) => r.id), ['main'], query);
  }
});

test('찾은 대화를 열면 그 말이 가장 많이 든 자리를 알려 주고, 오래된 말이면 얼마나 앞인지도 준다', (t) => {
  const { store, chat } = setup(t); const { locate } = createFind({ store });
  const [one] = [chat('main', '알파 수율을 물어봤어'), chat('main', '알파만')]; for (let i = 0; i < 300; i += 1) chat('main', '다른 말 ' + i);
  assert.deepEqual(locate('main', '알파 수율'), { id: one.id, back: 302 }); assert.equal(locate('main', '알파').back, 301, '같으면 최근 것');
  assert.equal(locate('main', '없는 말씀'), null); assert.equal(locate('main', ''), null); assert.equal(locate('past:x', '알파'), null);
  assert.ok(store.chat.list({ session: 'main', limit: 322 }).some((m) => m.id === one.id));
});

test('개인 자료 5천 건과 대화 글 2만 건에서도 금방 찾는다', (t) => {
  const { store, chat } = setup(t);
  store.transaction(() => {
    for (let i = 0; i < 3000; i += 1) store.todos.add({ title: '할 일 ' + i, note: i % 80 === 0 ? '성능 표식' : '검토 준비' });
    for (let i = 0; i < 2000; i += 1) store.feeds.add({ title: '자료 ' + i, text: (i % 80 === 0 ? '성능 표식 ' : '검토 준비 ') + '자료 본문 예시 '.repeat(50) });
    for (let i = 0; i < 20000; i += 1) {
      chat(i >= 19900 ? 'main' : 'past:sample' + Math.floor(i / 100),
        i % 250 === 0 ? '성능 표식이 들어 있는 글' : '자료를 살피고 다음에 할 일을 정한다.');
    }
  });
  const { find } = createFind({ store });
  const { groups } = find('성능 표식');
  // 다른 시험과 함께 돌면 밀린다. 여기서는 터무니없이 느려졌는지만 본다(느린 PC에서 새 틀을 넣다가 이것 때문에 되돌아가면 안 된다). 정확한 빠르기는 work.cmd speed로 잰다.
  const elapsed = Math.min(...[1, 2, 3, 4].map(() => { const started = performance.now(); find('성능 표식'); return performance.now() - started; }));
  t.diagnostic('5천 건과 대화 글 2만 건 검색 ' + elapsed.toFixed(1) + 'ms');
  assert.deepEqual(groups.map((g) => g.total), [38, 25, 80]);
  assert.ok(elapsed < 1500, elapsed.toFixed(1) + 'ms');
});

test('팀 보관함 사본에서 과제와 기록을 읽고 연결이 꺼지면 개인 자료만 찾는다', async (t) => {
  const { dir } = makeTeam(t);
  const { app, config, store } = makeApp(t, { teamDir: dir });
  const project = await app.get().addProject({ name: '표식 과제' });
  assert.equal(project.ok, true);
  const full = await app.get().addRecord({ project: project.id, kind: 'progress', title: '표식 기록', text: '두 번째 낱말은 새싹' });
  const partial = await app.get().addRecord({ project: project.id, kind: 'progress', title: '다른 기록', text: '표식만 포함' });
  assert.equal(full.ok && partial.ok, true);
  const todo = store.todos.add({ title: '표식 할 일' });
  const { find } = createFind({ store, ledger: app });
  const result = find('표식 새싹');
  assert.deepEqual(result.groups.map((group) => group.id), ['todos', 'projects', 'records']);
  assert.deepEqual(result.groups[2].items.map((row) => row.id), [full.id, partial.id]);
  config.capabilities.team = false;
  assert.deepEqual(find('표식').groups.map((group) => group.items[0].id), [todo.id]);
});
