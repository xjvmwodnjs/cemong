'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { glance, glanceLine } = require('../app/main/ingest/glance');
const { practiceMail, isPractice } = require('../app/main/ingest/practice');
const { staysHere } = require('../app/main/ingest/sealed');
const { fedNotice } = require('../app/main/proactive/askFeeds');
const { createLines } = require('../app/main/care/lines');

const NOW = new Date(2027, 0, 4, 9, 0); // 월요일
const read = (text, over = {}) => glance({ id: 'f1', title: '', text, ...over }, { now: NOW });

test('메일에서 기한과 할 일을 AI 없이 바로 읽는다', () => {
  const g = glance({ id: 'f1', ...practiceMail(NOW) }, { now: NOW });
  assert.equal(g.kind, 'mail');
  assert.equal(g.todos.length, 3);
  assert.ok(g.todos[0].due && g.todos[1].due && !g.todos[2].due);
  assert.match(g.facts.join(), /가장 가까운 기한/);
  assert.equal(g.asks[0].label, '답장 초안');
  assert.match(glanceLine(g), /3개 있어\. 가장 급한 건 .+까지야/);
  assert.match(glanceLine(g, true), /3개 있어요\. 가장 급한 건 .+까지예요/);
});

test('할 일이 아닌 말은 담으라고 하지 않는다', () => {
  for (const line of ['첨부 파일 확인 부탁드립니다.', '내일까지는 어렵습니다.', '지난주까지 완료했습니다.', '회의실 예약은 누가 하나요?', '문의 사항은 언제든 연락 주세요.', '잘 부탁드립니다.']) assert.deepEqual(read(line).todos, [], line);
});

test('여러 꼴의 날짜를 읽고, 지난 메일의 부탁은 빼고, 지난 기한은 지났다고 한다', () => {
  assert.match(read('1.8(금)까지 자료 제출 바랍니다.').todos[0].when, /1\/8/);
  assert.match(read('Please review the draft by Jan 12.').todos[0].when, /1\/12/);
  assert.equal(read('일정표 회신 부탁드립니다.\n-----Original Message-----\n사진을 보내 주세요.').todos.length, 1);
  const old = glance({ id: 'f1', kind: 'mail', text: '내일까지 일정표 회신 부탁드립니다.', meta: { date: new Date(2026, 11, 28, 9).toISOString() } }, { now: NOW });
  assert.equal(old.todos[0].late, true, '"내일"은 메일을 보낸 날의 내일이다');
  assert.equal(old.facts.length, 0, '지난 기한을 가까운 기한이라 하지 않는다');
});

test('종류마다 어울리는 부탁을 권한다', () => {
  assert.equal(read('a\tb\n1\t2\n3\t4\n5\t6\n').kind, 'table');
  assert.equal(read('글', { title: '주간 회의록' }).kind, 'minutes');
  assert.equal(read('쪽', { title: '보고.pptx' }).kind, 'slides');
  assert.equal(read('그냥 적은 글이야.').kind, 'text');
  for (const kind of ['a\tb\n1\t2\n3\t4\n5\t6\n', '글']) assert.ok(read(kind).asks.length >= 2);
});

test('이미 담은 할 일은 다시 권하지 않는다', () => {
  const text = '1. 일정표 회신 부탁드립니다.\n2. 사진을 보내 주세요.';
  const first = read(text); assert.equal(first.todos.length, 2);
  const again = glance({ id: 'f1', text }, { now: NOW, have: [{ feedId: 'f1', title: first.todos[0].title }, { feedId: 'f2', title: first.todos[1].title }] });
  assert.deepEqual([again.todos.length, again.taken], [1, 1]);
});

test('아주 긴 글도 잠깐이면 읽는다', () => {
  const long = '원인 확인이 필요합니다. 1월 8일까지 자료를 보내 주세요. '.repeat(20000);
  const t = performance.now(); read(long); read('가'.repeat(300000)); read('\t'.repeat(100000)); read('- '.repeat(60000));
  assert.ok(performance.now() - t < 1500, `${Math.round(performance.now() - t)}ms`);
});

test('연습용 메일은 이 PC 밖으로 나가지 않는다', () => {
  const feed = { id: 'f1', ...practiceMail(NOW) };
  assert.equal(isPractice(feed), true);
  assert.equal(staysHere(feed, { documents: { sealed: 'team' } }), true);
  assert.equal(staysHere({ id: 'f2', meta: {} }, { documents: {} }), false);
  for (const ask of feed.text.match(/\d+월 \d+일\((.)\)/g)) assert.doesNotMatch(ask, /[토일]\)/, '주말을 기한으로 적지 않는다');
});

test('탭이 수만 개 이어진 줄이 있어도 멈추지 않는다', () => {
  const from = Date.now(); glance({ id: 'x', title: '메모', text: Array.from({ length: 4 }, () => `가${'\t'.repeat(14000)}`).join('\n'), meta: {} });
  assert.ok(Date.now() - from < 1000);
});

test('먹인 직후 말풍선에서 할 일을 한 번에 담게 권한다', () => {
  const lines = createLines({ getConfig: () => ({ persona: { speech: 'banmal' } }) });
  const feed = { id: 'f1', ...practiceMail(new Date()) };
  const one = fedNotice([{ ok: true, feed }], lines);
  assert.deepEqual(one.actions[0], { id: 'feed_todos:f1', label: '할 일 3개 담기' });
  assert.match(one.note, /할 일로 보이는 것이 3개/);
  const plain = fedNotice([{ ok: true, feed: { id: 'f2', title: '메모', text: '그냥 적어 둔 글이야.', meta: {} } }], lines);
  assert.ok(!plain.actions.some((a) => a.id.startsWith('feed_todos')));
  assert.ok(plain.actions.some((a) => a.id === 'open_chat'));
});
