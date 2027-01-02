'use strict';
// 동료의 CE몽과 묻고 답하기: 봉하기, 허락한 것만 답하기, 꺼져 있을 때. 열쇠와 청소는 peers-care.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { two, alpha, only, quick } = require('./helpers/peers');
const { makeKeys, writeCard, readCard, sealLetter, openLetter, sealShelf, openShelf, checkNumber } = require('../app/main/peers/seal');
const { terms, excerpt, search } = require('../app/main/peers/share');
const { openPost, letterName, parseLetter } = require('../app/main/peers/post');

test('봉투: 받는 사람만 열고, 보낸 사람을 속이거나 내용을 바꾸면 열리지 않는다', () => {
  const [a, b, c] = [makeKeys(), makeKeys(), makeKeys()];
  const card = (keys, id, more = {}) => readCard(writeCard(keys, { id, alias: id, turn: 1, day: '2026-12-24', ...more }), id);
  const [ca, cb] = [card(a, 'ua'), card(b, 'ub')];
  const id = randomUUID();
  const text = sealLetter(a, { from: 'ua', to: cb, id, value: { q: '알파 수율' } });
  assert.doesNotMatch(text, /알파/);
  assert.deepEqual(openLetter(b, { me: 'ub', from: ca, id, text }), { q: '알파 수율' });
  assert.equal(openLetter(c, { me: 'ub', from: ca, id, text }), null, '열쇠가 다르면');
  assert.equal(openLetter(b, { me: 'ub', from: card(c, 'ua'), id, text }), null, '다른 사람이 서명했으면');
  assert.equal(openLetter(b, { me: 'ub', from: ca, id: randomUUID(), text }), null, '다른 이름으로 옮겨 놓았으면');
  assert.equal(openLetter(b, { me: 'uc', from: ca, id, text }), null, '다른 사람 칸에 옮겨 놓았으면');
  const bent = JSON.parse(text); bent.data = Buffer.from('x'.repeat(60)).toString('base64');
  assert.equal(openLetter(b, { me: 'ub', from: ca, id, text: JSON.stringify(bent) }), null);
  for (const bad of ['', '{}', 'null', '[]', '{"v":1}']) assert.equal(openLetter(b, { me: 'ub', from: ca, id, text: bad }), null);
  assert.match(checkNumber(ca), /^[0-9a-f]{4}-[0-9a-f]{4}$/);
});

test('명함과 맡겨 둔 묶음도 서명이 맞고 허락된 사람일 때만 읽는다', () => {
  const [a, b, c] = [makeKeys(), makeKeys(), makeKeys()];
  const make = (keys, id) => writeCard(keys, { id, alias: '별명', turn: 3, day: '2026-12-24', notes: [{ id: '1', title: '휴가', text: '금요일까지', day: '2026-12-24' }] });
  assert.equal(readCard(make(a, 'ua'), 'ua').notes[0].text, '금요일까지');
  assert.equal(readCard(make(a, 'ua'), 'ub'), null, '남의 자리에 둔 명함');
  assert.equal(readCard(make(a, 'ua').replace('금요일', '월요일'), 'ua'), null, '고친 명함');
  const [ca, cb, cc] = [[a, 'ua'], [b, 'ub'], [c, 'uc']].map(([k, id]) => readCard(make(k, id), id));
  const text = sealShelf(a, { id: 'ua', turn: 1, groups: [{ cards: [cb], docs: [{ title: '알파', text: '수율 92%', day: '' }] }, { cards: [cb, cc], docs: [{ title: '베타', text: '일정', day: '' }] }] });
  assert.doesNotMatch(text, /알파|수율|베타/);
  assert.deepEqual(openShelf(b, { me: 'ub', from: ca, text }).map((d) => d.title), ['알파', '베타']);
  assert.deepEqual(openShelf(c, { me: 'uc', from: ca, text }).map((d) => d.title), ['베타']);
  assert.deepEqual(openShelf(c, { me: 'uc', from: cb, text }), []);
  assert.deepEqual(openShelf(c, { me: 'ub', from: ca, text }), [], '남의 번호로는 못 연다');
});

test('질문에서 찾을 낱말만 남기고, 낱말이 모인 자리를 잘라 준다', () => {
  assert.deepEqual(terms('알파 과제의 수율이 어떻게 됐는지 알려줘?').slice(0, 2), ['알파', '수율']);
  assert.deepEqual(terms('최근 자료 좀 보내줘'), []);
  assert.deepEqual(terms('OPC 모델은 어디까지 했어').slice(0, 2), ['opc', '모델']);
  const long = `${'앞 이야기.\n'.repeat(300)}알파 수율은 92%였다.\n${'뒤 이야기.\n'.repeat(300)}`;
  const cut = excerpt(long, ['알파', '수율'], 300);
  assert.match(cut, /알파 수율은 92%/);
  assert.ok(cut.length <= 302 && cut.startsWith('…') && cut.endsWith('…'));
  assert.deepEqual(search('알파 수율', [{ title: '베타', text: '일정' }, { title: '알파', text: '수율 92%' }, { title: 3 }]).map((d) => d.title), ['알파']);
  assert.equal(parseLetter('../x.json'), null);
});

test('공유 폴더 우편함도 명함을 거둔 사람에게는 넣지 않는다', async (t) => {
  const { office, a } = await two(t);
  const post = openPost({ kind: 'folder', dir: office.dir });
  const name = letterName('ua00000001', randomUUID());
  assert.deepEqual([await post.put('ub00000002', name, '글'), await post.put('ub00000002', name, '다시'), await post.read('ub00000002', name)], [true, true, '글']);
  assert.equal(await post.put('uz', letterName('ua00000001', randomUUID()), '글'), false);
  assert.deepEqual(await post.names('uz'), []);
  assert.ok(a.peers);
});

test('자리에 없어도 PC가 켜져 있으면 허락해 둔 자료로 바로 답한다', async (t) => {
  const { office, a, b } = await two(t);
  b.feed('알파 주간 보고', '알파 과제 수율이 88%에서 92%로 올랐다. 담당 김하늘 010-1234-5678');
  b.feed('베타 원가', '베타 과제 원가 협의 내용');
  assert.equal(alpha(b).ok, true);
  b.app.locked(); // 자리를 비움
  const r = await a.peers.ask({ to: 'ub00000002', text: '알파 수율 어떻게 됐어?' });
  assert.equal(r.ok, true);
  assert.equal(only(r.item).state, 'sent');
  assert.equal(office.letters().length, 1);
  assert.doesNotMatch(office.raw(), /수율|92%|알파|하늘/, '우편함에는 읽을 수 있는 글이 없다');
  await b.tick(); await a.tick();
  const got = only(a.peers.find(r.item.id));
  assert.deepEqual([got.state, got.by, got.items.length, got.items[0].title], ['found', 'auto', 1, '알파 주간 보고']);
  assert.match(got.items[0].text, /88%에서 92%/);
  assert.doesNotMatch(got.items[0].text, /김하늘|010-1234/, '사람 이름과 번호는 나가지 않는다');
  assert.equal(office.letters().length, 0, '읽은 쪽지는 치운다');
  assert.match(a.said.at(-1).text, /공정 담당한테서 답이 왔어/);
  assert.equal(a.said.at(-1).actions[0].id, `open_peers:sent:${r.item.id}`);
  assert.equal(b.said.length, 0, '화면이 잠긴 동안에는 말하지 않는다');
  b.app.unlocked();
  assert.match(b.said[0].text, /1번 답해 줬어/);
  assert.deepEqual([b.peers.got()[0].gave, b.peers.got()[0].out], [['알파 주간 보고'], null], '무엇을 알려 줬는지는 주인에게 남는다');
});

test('허락하지 않은 것은 있다는 말도 하지 않고 주인에게 전한다', async (t) => {
  const { a, b } = await two(t);
  const f = b.feed('베타 원가', '베타 과제 원가는 다음 주에 정한다');
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b);
  const r = await a.peers.ask({ to: ['ub00000002'], text: '베타 원가 언제 정해져?' });
  await b.tick(); await a.tick();
  const wait = only(a.peers.find(r.item.id));
  assert.deepEqual([wait.state, wait.items], ['passed', []]);
  assert.equal(a.said.length, 0, '전해 뒀다는 것만으로는 말풍선을 띄우지 않는다');
  assert.equal(b.said[0].text, '동료가 물어봤어');
  assert.deepEqual(b.said[0].actions.map((a) => a.id), ['open_peers:got:' + b.peers.got()[0].id]);
  const [g] = b.peers.got();
  assert.equal(b.peers.status().waiting, 1);
  assert.deepEqual(b.peers.share.suggest(g.q).map((x) => x.title), ['베타 원가'], '주인에게는 내 자료에서 찾아 보여 준다');
  const peek = await b.peers.answer(g.id, { said: '다음 주 화요일이야', feeds: [f.id], peek: true });
  assert.deepEqual([peek.said, peek.items[0].title, b.peers.got()[0].state], ['다음 주 화요일이야', '베타 원가', 'waiting']);
  assert.equal((await b.peers.answer(g.id, {})).ok, false);
  assert.equal((await b.peers.answer(g.id, { said: '다음 주 화요일이야', feeds: [f.id] })).ok, true);
  assert.equal((await b.peers.answer(g.id, { said: '또' })).ok, false, '두 번 답하지 않는다');
  await a.tick();
  const done = only(a.peers.find(r.item.id));
  assert.deepEqual([done.state, done.by, done.said, done.items.length, b.peers.status().waiting], ['found', 'person', '다음 주 화요일이야', 1, 0]);
  const no = await a.peers.ask({ to: 'ub00000002', text: '감마 일정 알려줘' });
  await b.tick(); await b.peers.decline(b.peers.got()[0].id); await a.tick();
  assert.equal(only(a.peers.find(no.item.id)).state, 'no');
});

test('고른 사람에게만 여는 주제는 다른 사람이 물으면 없는 것과 같다', async (t) => {
  const { office, a, b } = await two(t);
  const c = office.pc('uc00000003', { alias: '품질 담당' });
  await c.tick(); await b.tick({ people: 0 });
  b.feed('알파 보고', '알파 수율 92%');
  assert.match(alpha(b, { all: false, to: [] }).error, /누구에게/);
  alpha(b, { all: false, to: ['uc00000003'] });
  const [ra, rc] = [await a.peers.ask({ to: 'ub00000002', text: '알파 수율' }), await c.peers.ask({ to: 'ub00000002', text: '알파 수율' })];
  await b.tick(); await a.tick(); await c.tick();
  assert.deepEqual([only(a.peers.find(ra.item.id)).state, only(c.peers.find(rc.item.id)).state], ['passed', 'found']);
});

test('주제에서 뺀 자료, 끈 주제, 사적인 자료는 나가지 않는다', async (t) => {
  const { b } = await two(t);
  const one = b.feed('알파 보고 1', '알파 수율 92%');
  b.feed('알파 보고 2', '알파 수율 95%');
  const { item } = alpha(b);
  const titles = () => b.peers.share.find({ question: '알파 수율', who: 'ua00000001' }).map((x) => x.item.title).sort();
  assert.deepEqual(titles(), ['알파 보고 1', '알파 보고 2']);
  assert.deepEqual(b.peers.share.preview({ words: '알파', hidden: [one.id] }).items.map((i) => i.off).sort(), [false, true]);
  b.peers.share.putTopic({ ...item, hidden: [one.id] });
  assert.deepEqual(titles(), ['알파 보고 2']);
  b.peers.share.putTopic({ ...item, on: false });
  assert.deepEqual(titles(), []);
  assert.match(b.peers.share.putTopic({ words: '자료', all: true }).error, /너무 넓어서/);
  assert.match(b.peers.share.putNote({ title: '', text: '이번 성과급이 얼마 나왔는지 정리' }).error, /사적인/);
  assert.equal(b.peers.share.topics().length, 1);
});

test('PC가 꺼져 있어도 알려 둔 것과 맡겨 둔 자료는 읽히고, 쪽지는 켜질 때 답한다', async (t) => {
  const { office, a, b } = await two(t);
  b.feed('알파 보고', '알파 수율은 92%다');
  b.feed('베타 보고', '베타 일정은 다음 달이다');
  alpha(b, { away: true });
  b.peers.share.putTopic({ words: '베타', all: true });
  b.peers.share.putNote({ title: '휴가', text: '금요일까지 휴가. 급한 일은 품질 담당에게' });
  await b.tick();
  const { home, secrets } = b;
  b.quit(true);
  assert.doesNotMatch(office.raw(), /수율|베타/);
  await a.tick({ people: 0 });
  assert.match(a.peers.people.one('ub00000002').notes[0].text, /품질 담당에게/);
  const r = await a.peers.ask({ to: 'ub00000002', text: '알파 수율 몇이야?' });
  assert.deepEqual([only(r.item).state, only(r.item).by, only(r.item).items[0].text], ['sent', 'shelf', '알파 수율은 92%다']);
  const none = await a.peers.ask({ to: 'ub00000002', text: '베타 일정 언제야?' });
  assert.equal(only(none.item).items, undefined, '맡겨 두지 않은 주제는 꺼져 있을 때 읽히지 않는다');
  const seen = await a.peers.wait(none.item.id, quick);
  assert.equal(only(seen).state, 'sent');
  const back = office.pc('ub00000002', { alias: '공정 담당', secrets, file: path.join(home, 'cemong.db') });
  await back.tick(); await a.tick();
  assert.deepEqual([only(a.peers.find(none.item.id)).state, only(a.peers.find(r.item.id)).by], ['found', 'auto']);
  assert.deepEqual(a.said.map((s) => s.text), ['공정 담당한테서 답이 왔어!'], '이미 본 것과 같은 답은 다시 알리지 않는다');
  back.peers.share.dropTopic(back.peers.share.topics().find((x) => x.away).id);
  await back.tick();
  assert.deepEqual([office.shelves().length, back.peers.share.away()], [0, false], '주제를 지우면 맡겨 둔 것도 거둔다');
  back.quit();
});

test('기다리는 동안 답이 오면 바로 돌려주고 말풍선은 띄우지 않는다', async (t) => {
  const { a, b } = await two(t);
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b);
  const r = await a.peers.ask({ to: 'ub00000002', text: '알파 수율' });
  setTimeout(() => { void b.tick(); }, 30);
  const rec = await a.peers.wait(r.item.id, { ms: 3000, every: 15 });
  assert.deepEqual([only(rec).state, a.said.length, a.peers.status().fresh], ['found', 0, 0]);
});

test('모두에게 물으면 아는 사람만 답하고, 모르는 사람은 귀찮게 하지 않는다', async (t) => {
  const { office, a, b } = await two(t);
  const c = office.pc('uc00000003', { alias: '품질 담당' });
  await c.tick(); await a.tick({ people: 0 });
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b);
  const r = await a.peers.ask({ to: 'all', text: '알파 수율 아는 사람?' });
  assert.equal(r.item.to.length, 2);
  await b.tick(); await c.tick(); await a.tick();
  assert.deepEqual(a.peers.find(r.item.id).to.map((x) => [x.alias, x.state]).sort(), [['공정 담당', 'found'], ['품질 담당', 'sent']]);
  assert.deepEqual([c.said.length, c.peers.got().length], [0, 0]);
  b.app.settingsChanged();
});

test('매번 나에게 묻기로 해 두면 허락한 자료도 내가 누른 뒤에 나간다', async (t) => {
  const { a, b } = await two(t);
  const f = b.feed('알파 보고', '알파 수율 92%');
  alpha(b);
  b.config.peers.reply = 'ask';
  const r = await a.peers.ask({ to: 'ub00000002', text: '알파 수율' });
  await b.tick(); await a.tick();
  assert.equal(only(a.peers.find(r.item.id)).state, 'passed');
  assert.deepEqual(b.peers.got()[0].hints, [f.id]);
  const direct = await a.peers.ask({ to: 'ub00000002', text: '본인에게 물어볼 것', direct: true });
  b.config.peers.reply = 'auto';
  await b.tick();
  assert.deepEqual([b.peers.got()[0].id, b.peers.got()[0].state], [direct.item.id, 'waiting'], '본인에게 물은 것은 대신 답하지 않는다');
});

test('매번 나에게 묻기로 하면 꺼져 있을 때를 위해 맡겨 둔 것도 거둔다', async (t) => {
  const { office, a, b } = await two(t);
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b, { away: true });
  await b.tick();
  assert.equal(office.shelves().length, 1);
  b.config.peers.reply = 'ask';
  b.app.settingsChanged();
  await b.tick(); await a.tick({ people: 0 });
  assert.equal(office.shelves().length, 0, '묻지 않고 나가는 길이 남지 않는다');
  const r = await a.peers.ask({ to: 'ub00000002', text: '알파 수율' });
  assert.equal(only(r.item).items, undefined);
  b.config.peers.reply = 'auto';
  b.app.settingsChanged();
  await b.tick();
  assert.equal(office.shelves().length, 1);
});

test('가릴 말이 잘리는 자리에 걸려도 반쪽이 나가지 않는다', async (t) => {
  const { b } = await two(t, { policy: { redactPatterns: [{ type: '내부번호', pattern: 'SECRET-[A-Z]{40}' }] } });
  for (let n = 0; n < 60; n += 1) { // 자르는 자리가 번호의 앞, 가운데, 뒤에 고루 오게 한다
    b.feed(`알파 ${n}`, `알파 수율 ${'가'.repeat(1440 + n)} SECRET-${'Q'.repeat(40)} ${'나'.repeat(3000)}`);
  }
  alpha(b);
  for (let n = 0; n < 60; n += 1) {
    const [x] = b.peers.share.give('알파 수율', [b.store.feeds.list({ query: `알파 ${n}`, limit: 100 }).find((f) => f.title === `알파 ${n}`).id]);
    assert.ok(x.item.text.length > 1000);
    assert.doesNotMatch(x.item.text, /SECRET|QQ/, `자리 ${n}`);
  }
});
