'use strict';
// 동료 기능에서 거의 동시에 일어나는 일들: 다른 서버로 옮김, 쪽지를 놓기 바로 앞에 허락을 거둠, 빠르게 끄고 켬, 늦어진 질문, 못 여는 쪽지가 쌓임.
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { two: twoFolder, alpha, only } = require('./helpers/peers');
const { until, mailbox, two } = require('./helpers/mailbox');
const { createLeaving } = require('../app/main/peers/leave');
const { registerPeersIpc } = require('../app/main/peers/ipc');
const { DAILY } = require('../app/main/peers/history');
const { letterName } = require('../app/main/peers/post');
const [A, B] = ['ua00000001', 'ub00000002'];

test('다른 서버로 바꾸면 옛 팀의 글이 새 서버에 가지 않고, 새 서버의 것을 지우지도 않는다', async (t) => {
  const { office, box: first, b: helper } = await two(t);
  helper.quit();
  const second = mailbox();
  second.key = 'second';
  let now = first;
  const wire = { info: () => now.info(), call: (...x) => now.call(...x) };
  const b = office.pc('uc00000003', { alias: '품질 담당', teamDir: '', integrations: { ledger: wire } });
  b.config.ledger.store = 'api'; b.app.settingsChanged();
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b, { away: true });
  await b.tick();
  assert.deepEqual([first.cards.has(b.id), first.shelves.has(b.id)], [true, true]);
  const old = b.peers;
  second.cards.set(b.id, '다른 PC가 둔 명함'); second.shelves.set(b.id, '묶음');
  now = second;
  old.share.putNote({ title: '휴가', text: '금요일까지 쉬어' });
  assert.equal((await old.again({ people: 0 })).ok, false, '바뀐 것을 앱이 알아채기 전에 돌던 일');
  assert.deepEqual([second.cards.get(b.id), second.shelves.get(b.id)], ['다른 PC가 둔 명함', '묶음']);
  b.app.settingsChanged();
  await until(() => b.app.status().stranded === 1);
  assert.deepEqual([first.cards.has(b.id), b.app.status().left], [true, 0], '아직 못 거뒀고, 거뒀다고 하지 않는다');
  b.config.capabilities.peers = false; b.app.settingsChanged();
  await until(() => !second.cards.has(b.id));
  now = first;
  await b.app.leaving.retry();
  assert.deepEqual([first.cards.has(b.id), first.shelves.has(b.id), b.app.status().stranded], [false, false, 0]);
});

test('새로 받는 사이에 우편함이 바뀌면, 옛 목록에 새 우편함의 이름표를 붙이지 않는다', async (t) => {
  const { office, box, b } = await two(t);
  const on = new Map();
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: b.app, bus: b.bus });
  alpha(b);
  office.clock.minutes(1);
  const go = box.hold('cards');
  const all = on.get('peers:all')({ fresh: true });
  await until(() => box.seen.at(-1) === 'cards');
  box.key = 'other'; b.app.settingsChanged();
  go();
  const r = await all;
  assert.deepEqual([r.status.place, r.topics], [b.app.status().place, []]);
  b.config.capabilities.peers = false; b.app.settingsChanged();
  assert.equal((await on.get('peers:all')({ fresh: true })).status.on, false);
});

test('옛 서버에 닿을 길이 없으면 한 번 알리고, 주인이 닫으면 더 말하지 않는다', async (t) => {
  const { box, b } = await two(t);
  const on = new Map();
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: b.app, bus: b.bus });
  box.key = 'other'; b.app.settingsChanged();
  await until(() => b.app.status().stranded === 1);
  assert.deepEqual([b.app.status().left, on.get('peers:letGo')().ok], [0, true]);
  assert.equal(b.app.status().stranded, 0);
  await b.app.leaving.retry();
  assert.equal((await b.tick()).ok, true);
});

test('쪽지를 다 써 놓고 이름을 붙이기 바로 앞에 허락을 거두거나 끄면 놓지 않는다', async (t) => {
  for (const how of ['주제를 지움', '기능을 끔']) {
    const { office, a, b } = await twoFolder(t);
    b.feed('알파 보고', '알파 수율 92%');
    const { item } = alpha(b);
    const r = await a.peers.ask({ to: B, text: '알파 수율' });
    const real = fsp.writeFile;
    let done = false;
    fsp.writeFile = async (file, ...rest) => {
      await real(file, ...rest);
      if (done || !String(file).includes(path.join('box', A))) return;
      done = true;
      if (how === '주제를 지움') b.peers.share.dropTopic(item.id); else { b.config.capabilities.peers = false; b.app.settingsChanged(); }
    };
    t.after(() => { fsp.writeFile = real; });
    await b.peers.again().catch(() => {});
    fsp.writeFile = real;
    assert.equal(done, true);
    assert.equal(office.letters().filter((f) => f.includes(path.join('box', A))).length, 0, how);
    if (how !== '주제를 지움') continue;
    await b.tick(); await a.tick();
    assert.deepEqual([only(a.peers.find(r.item.id)).state, only(a.peers.find(r.item.id)).items], ['passed', []]);
  }
});

test('허락이 자꾸 바뀌어 따라잡지 못하면, 거둔 허락이 담긴 묶음을 알리지 않고 치운다', async (t) => {
  const { box, b } = await two(t);
  const ids = [1, 2, 3, 4].map((n) => b.feed(`알파 ${n}`, `알파 수율 9${n}%`).id);
  const { item } = alpha(b, { away: true });
  const { call } = box;
  let n = 0;
  box.call = async (tool, args) => {
    const r = await call(tool, args);
    if (args.do === 'shelf' && args.text) { n += 1; b.peers.share.putTopic({ ...item, hidden: n === 3 ? ids : ids.slice(0, n) }); }
    if (args.do === 'card') box.down = true; // 명함을 두자마자 끊겨, 뒤에 고칠 틈이 없다
    return r;
  };
  await b.tick();
  assert.equal(n, 3);
  assert.equal(box.shelves.has(B), false);
});

test('맡겨 둘 묶음을 모으는 사이에 허락을 거두면, 모은 것을 내놓지 않는다', async (t) => {
  const { box, b } = await two(t);
  b.feed('알파 점검', '알파 수율 91%');
  const { item } = alpha(b, { away: true });
  const { shelf } = b.peers.share;
  const { call } = box;
  let [built, put] = [0, 0];
  b.peers.share.shelf = async () => { const got = await shelf(); built += 1; if (built === 1) { assert.equal(got.length, 1); b.peers.share.dropTopic(item.id); } return got; };
  box.call = (tool, args) => { if (args.do === 'shelf' && args.text) put += 1; return call(tool, args); };
  await b.tick();
  assert.deepEqual([built, put, box.shelves.has(B)], [1, 0, false]);
});

test('빠르게 끄고 켜고 또 끄면, 먼저 거두던 일이 끝나도 나중 것의 자국은 남는다', async () => {
  const kept = new Map();
  const leaving = createLeaving({ store: { kv: { get: (k, d) => structuredClone(kept.get(k) ?? d), set: (k, v) => kept.set(k, structuredClone(v)) } }, open: () => null });
  const spot = { key: 'api\nx', kind: 'api', id: A };
  const jobs = [];
  const job = () => new Promise((ok, no) => { jobs.push({ ok, no }); });
  const one = leaving.leave(spot, job);
  assert.notEqual(leaving.back(spot), null);
  const two2 = leaving.leave(spot, job);
  jobs[0].ok(); await one;
  assert.equal(kept.get('peers:leave').length, 1, '나중 것은 아직 거두는 중이다');
  assert.equal(leaving.back(spot) !== null, true, '다시 켜면 나중 것을 기다린다');
  const three = leaving.leave(spot, job);
  jobs[1].no(new Error('끊김')); await two2;
  jobs[2].no(new Error('끊김')); await three;
  assert.equal(leaving.left(), 1);
});

test('하루 상한을 넘어 받을 수 없다는 말도 못 전했으면, 질문을 버리지 않고 나중에 다시 본다', async (t) => {
  const { office, box, a, b } = await two(t);
  for (let n = 0; n < DAILY.one; n += 1) await a.peers.ask({ to: B, text: `감마 ${n}`, direct: true });
  await b.tick(); await b.tick();
  const r = await a.peers.ask({ to: B, text: '베타 일정' });
  box.most = 0;
  await b.tick();
  assert.equal(box.letters.get(B).size, 1);
  const puts = () => box.seen.filter((x) => x === 'put').length;
  const before = puts();
  await b.tick();
  assert.equal(puts(), before, '되풀이해 두드리지 않는다');
  box.most = Infinity;
  office.clock.minutes(11);
  await b.tick(); await a.tick();
  assert.deepEqual([only(a.peers.find(r.item.id)).state, box.letters.get(B).size], ['limit', 0]);
});

test('끊겨 있다가 기한이 지난 질문은 이제 보내지 않고 못 전했다고 한다', async (t) => {
  const { office, box, a, b } = await two(t);
  box.most = 0;
  const one = await a.peers.ask({ to: B, text: '베타 일정' });
  assert.equal(only(one.item).state, 'full');
  box.most = Infinity;
  office.clock.days(15);
  box.seen.length = 0;
  await a.tick();
  assert.equal(box.seen.includes('put'), false);
  assert.equal(only(a.peers.find(one.item.id)).state, 'late');
  await b.tick();
  assert.equal(b.peers.got().length, 0);
});

test('아직 못 여는 쪽지가 아무리 앞에 쌓여도 뒤에 온 것을 읽는다', async (t) => {
  const { box, a, b } = await two(t);
  await b.tick();
  const mine = box.letters.get(B) || new Map();
  for (let n = 0; n < 700; n += 1) mine.set(letterName('u0', randomUUID()), 'x');
  box.letters.set(B, mine);
  await a.peers.ask({ to: B, text: '베타 일정' });
  await b.tick();
  assert.equal(b.peers.got()[0].q, '베타 일정');
});

test('미리보기에서 본 뒤 저장하기 전에 자료가 지워져도, 본 적 없는 옛 자료가 딸려 나가지 않는다', async (t) => {
  const { office, b } = await two(t);
  const ids = [];
  for (let n = 0; n < 210; n += 1) { office.clock.at += 1000; ids.push(b.feed(`알파 ${n}`, n < 9 ? '알파 은하수' : '알파').id); }
  const { share } = b.peers;
  const seen = share.preview({ words: '알파' });
  for (const id of ids.slice(-40)) b.store.feeds.remove(id);
  assert.equal(share.putTopic({ words: '알파', all: true, since: seen.since }).ok, true);
  assert.equal(share.find({ question: '은하수', who: A }).length, 0);
  const again = share.preview({ words: '알파' }); // 고치려고 다시 열면 이제 모두 보인다. 보고 저장하면 나간다
  assert.deepEqual([again.items.length, again.more], [170, false]);
  share.putTopic({ ...share.topics()[0], since: again.since });
  assert.equal(share.find({ question: '은하수', who: A }).length > 0, true);
});

test('답을 보내는 사이에 "안 돼"라고 하면, 늦게 끝난 "다음에도 답해 줘"가 그 말을 덮지 않는다', async (t) => {
  const { box, a, b } = await two(t);
  const on = new Map();
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: b.app, bus: b.bus });
  const f = b.feed('베타 일정', '베타 평가는 금요일이다.');
  await a.peers.ask({ to: B, text: '베타 평가 언제야?' });
  await b.tick({ people: 0 });
  const v = { id: b.peers.got()[0].id, feeds: [f.id] };
  const { mark } = await on.get('peers:answer')({ ...v, peek: true });
  const go = box.hold('put');
  const sent = on.get('peers:answer')({ ...v, seen: mark, keep: true });
  await until(() => box.seen.at(-1) === 'put');
  assert.deepEqual(b.peers.share.allow.list()[0].to, [A], '보내기를 기다리지 않고 바로 적는다');
  await on.get('peers:paper')({ id: f.id, state: 'no' });
  go();
  assert.equal((await sent).ok, true);
  assert.equal(b.peers.share.allow.of(f.id), 'no');
});

test('주제 창을 열어 둔 사이에 우편함이 바뀌면, 앞의 팀을 보고 고른 허락을 새 팀에 적지 않는다', async (t) => {
  const { box, b } = await two(t);
  const on = new Map();
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: b.app, bus: b.bus });
  const { status } = await on.get('peers:all')();
  assert.match(status.place, /^[0-9a-f]{12}$/);
  const topic = { place: status.place, words: '알파', all: true };
  box.key = 'other'; b.app.settingsChanged();
  const r = await on.get('peers:putTopic')(topic);
  assert.deepEqual([r.ok, r.moved], [false, true]);
  assert.equal(b.peers.share.topics().length, 0);
  assert.equal((await on.get('peers:putTopic')({ ...topic, place: b.app.status().place })).ok, true);
});
