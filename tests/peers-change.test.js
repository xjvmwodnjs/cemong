'use strict';
// 동료와 묻고 답하는 도중에 무언가 바뀔 때: 허락을 거둠, 기능을 끔, 자료를 모두 지움, 상대가 끔, 우편함이 가득 참. 우편함은 손으로 멈추고 이을 수 있는 가짜를 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeOffice, alpha, only } = require('./helpers/peers');
const tools = new Map(require('../app/main/agent/tools/peers').map((t) => [t.name, t]));

const until = async (seen) => { for (let n = 0; n < 400; n += 1) { if (seen()) return; await new Promise((r) => { setTimeout(r, 5); }); } assert.fail('기다리던 일이 일어나지 않았다'); };
// 서버 우편함 흉내. hold(일)은 그 일을 붙들어 두고, 놓아주는 함수를 돌려준다
function mailbox() {
  const [cards, shelves, letters] = [new Map(), new Map(), new Map()];
  const held = new Map();
  const box = { cards, shelves, letters, down: false, most: Infinity, seen: [], hold(what) { let free; const wait = new Promise((r) => { free = r; }); held.set(what, wait); return () => { held.delete(what); free(); }; } };
  const fail = (status) => { throw Object.assign(new Error('서버가 받지 않음'), { status }); };
  const swap = (map, id, text) => { if (text) map.set(id, text); else map.delete(id); return { ok: true }; };
  const run = {
    cards: () => ({ items: [...cards].map(([id, text]) => ({ id, text })) }), card: ({ id, text }) => swap(cards, id, text), shelf: ({ id, text }) => swap(shelves, id, text), open: ({ id }) => ({ text: shelves.get(id) || '' }),
    put({ id, name, text }) { if (!cards.has(id)) fail(409); const mine = letters.get(id) || new Map(); if (mine.size >= box.most) fail(429); mine.set(name, text); letters.set(id, mine); return { ok: true }; },
    names: ({ id }) => ({ items: [...(letters.get(id) || new Map()).keys()] }), read: ({ id, name }) => ({ text: letters.get(id)?.get(name) || '' }), drop: ({ id, name }) => { letters.get(id)?.delete(name); return { ok: true }; }
  };
  box.info = () => ({ key: 'box', label: '저장 서버', ready: true });
  box.call = async (tool, args) => { assert.equal(tool, 'mail'); if (box.down) throw new Error('서버에 연결하지 못했어.'); box.seen.push(args.do); if (held.has(args.do)) await held.get(args.do); return run[args.do](args); };
  return box;
}
async function two(t) {
  const [office, box] = [makeOffice(t), mailbox()];
  const pc = (id, alias, more) => { const p = office.pc(id, { alias, teamDir: '', integrations: { ledger: box }, ...more }); p.config.ledger.store = 'api'; p.app.settingsChanged(); return p; };
  const [a, b] = [pc('ua00000001', '설계 담당'), pc('ub00000002', '공정 담당')];
  await b.tick(); await a.tick({ people: 0 }); await b.tick({ people: 0 });
  return { office, box, pc, a, b };
}
const turn = (p, on) => { p.config.capabilities.peers = on; p.app.settingsChanged(); return p.app.get(); };
const B = 'ub00000002';

test('보내다 끊긴 자동 답은 다시 이어졌을 때의 허락으로만 나간다', async (t) => {
  for (const change of ['주제를 지움', '그 자료를 뺌', '매번 묻기로 바꿈', '그대로']) {
    const { box, a, b } = await two(t);
    const f = b.feed('알파 보고', '알파 수율 92%');
    const { item } = alpha(b);
    const r = await a.peers.ask({ to: B, text: '알파 수율' });
    const go = box.hold('put');
    const work = b.tick();
    await until(() => box.seen.filter((x) => x === 'put').length === 2);
    box.down = true; box.most = 0; go(); await work; // 답을 넣지 못한 채 끊겼다
    assert.equal(b.peers.got()[0].state, 'answered');
    assert.doesNotMatch(JSON.stringify(b.peers.got()), /92%/, '보낼 글을 적어 두지 않는다');
    if (change === '주제를 지움') b.peers.share.dropTopic(item.id);
    if (change === '그 자료를 뺌') b.peers.share.putTopic({ ...item, hidden: [f.id] });
    if (change === '매번 묻기로 바꿈') { b.config.peers.reply = 'ask'; b.app.settingsChanged(); }
    box.down = false; box.most = Infinity;
    await b.tick(); await a.tick();
    const got = only(a.peers.find(r.item.id));
    if (change === '그대로') { assert.deepEqual([got.state, got.items[0].title, b.peers.got()[0].gave], ['found', '알파 보고', ['알파 보고']]); continue; }
    assert.deepEqual([got.state, got.items], ['passed', []], change);
    assert.deepEqual([b.peers.got()[0].state, b.peers.got()[0].gave, b.said.at(-1).text], ['waiting', [], '설계 담당이 물어봤어. "알파 수율"'], '주인에게 묻는다');
  }
});

test('맡겨 둘 묶음을 쓰는 사이에 거둔 허락은 바로 묶음에서도 빠진다', async (t) => {
  const { box, b } = await two(t);
  b.feed('알파 보고', '알파 수율 92%');
  const go = box.hold('shelf');
  const { item } = alpha(b, { away: true });
  const work = b.tick();
  await until(() => box.seen.includes('shelf'));
  b.peers.share.putTopic({ ...item, on: false });
  go(); await work;
  assert.equal(box.shelves.size, 0);
});

test('기능을 끄면 답을 기다리던 일이 깨어나도 명함과 묶음을 도로 갖다 놓지 않는다', async (t) => {
  const { box, a } = await two(t);
  a.feed('알파 보고', '알파 수율 92%');
  alpha(a, { away: true });
  await a.tick();
  assert.deepEqual([box.cards.has(a.id), box.shelves.has(a.id)], [true, true]);
  const old = a.peers;
  const r = await old.ask({ to: B, text: '베타 일정' });
  const waiting = old.wait(r.item.id, { ms: 5000, every: 20 });
  const go = box.hold('cards');
  const work = old.again({ people: 0 }); // 명함 목록을 읽는 중
  await until(() => box.seen.at(-1) === 'cards');
  turn(a, false);
  go(); await work; await waiting;
  assert.deepEqual(await old.ask({ to: B, text: '감마 일정' }), { ok: false, error: '동료 기능을 방금 껐어.' });
  await until(() => !box.cards.has(a.id) && !box.shelves.has(a.id));
  assert.equal((await old.tick()).off, true);
  assert.equal(a.app.status().left, 0);
  assert.deepEqual([box.cards.has(a.id), box.shelves.has(a.id)], [false, false]);
});

test('끊긴 채 끄면 두고 온 자료를 기억했다가 이어지면 거둔다. 앱을 껐다 켜도 그렇다', async (t) => {
  const { office, box, b } = await two(t);
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b, { away: true });
  await b.tick();
  box.down = true;
  turn(b, false);
  await until(() => b.app.status().left === 1);
  assert.deepEqual([box.shelves.size, b.app.status().off], [1, true]);
  await b.app.leaving.retry();
  assert.equal(b.app.status().left, 1);
  b.quit(true);
  const back = office.pc(B, { alias: '공정 담당', teamDir: '', integrations: { ledger: box }, secrets: b.secrets, file: path.join(b.home, 'cemong.db') });
  back.config.ledger.store = 'api'; back.config.capabilities.peers = false;
  assert.equal(back.app.status().left, 1);
  box.down = false;
  await back.app.leaving.retry();
  assert.deepEqual([box.shelves.size, box.cards.has(B), back.app.status().left], [0, false, 0]);
  back.quit();
});

test('끊긴 채 껐다가 다시 켜면 거두기를 그만두고, 그사이 닫은 주제는 새 묶음에 없다', async (t) => {
  const { box, b } = await two(t);
  b.feed('알파 보고', '알파 수율 92%');
  const { item } = alpha(b, { away: true });
  await b.tick();
  box.down = true;
  turn(b, false);
  await until(() => b.app.status().left === 1);
  box.down = false;
  const now = turn(b, true);
  now.share.dropTopic(item.id);
  await b.tick({ people: 0 });
  assert.deepEqual([box.shelves.size, box.cards.has(B), b.app.status().left], [0, true, 0]);
  await b.app.leaving.retry();
  assert.equal(box.cards.has(B), true, '새로 둔 명함을 거두지 않는다');
});

test('팀 폴더를 옮기면 옛 폴더에서 거두고, 끊겨 있었으면 이어진 뒤에 거둔다', async (t) => {
  const office = makeOffice(t);
  await office.pc('ua00000001', { alias: '설계 담당' }).tick();
  const b = office.pc(B, { alias: '공정 담당' });
  b.feed('알파 보고', '알파 수율 92%');
  alpha(b, { away: true });
  await b.tick();
  assert.deepEqual([office.cards().length, office.shelves().length], [2, 1]);
  const [away, next] = [`${office.dir}-away`, fs.mkdtempSync(`${office.dir}-next`)];
  t.after(() => { for (const d of [away, next]) fs.rmSync(d, { recursive: true, force: true }); });
  fs.renameSync(office.dir, away);
  b.config.team.dir = next; b.app.settingsChanged();
  await b.tick();
  await until(() => b.app.status().left === 1);
  assert.equal(b.app.status().on, true);
  fs.renameSync(away, office.dir);
  await b.app.leaving.retry();
  assert.deepEqual([office.cards().length, office.shelves().length, b.app.status().left], [1, 0, 0]);
  assert.equal(fs.readdirSync(path.join(next, 'peers', 'cards')).length, 1);
});

test('안내 쪽지를 보내는 사이에 주인이 답하면 그 답이 나간다', async (t) => {
  const { box, a, b } = await two(t);
  const r = await a.peers.ask({ to: B, text: '베타 일정' });
  const go = box.hold('put');
  const work = b.tick();
  await until(() => b.peers.got().length === 1 && box.seen.filter((x) => x === 'put').length === 2);
  const answer = b.peers.answer(b.peers.got()[0].id, { said: '다음 주 화요일' });
  go(); await work;
  assert.deepEqual(await answer, { ok: true });
  await a.tick();
  assert.deepEqual([only(a.peers.find(r.item.id)).state, only(a.peers.find(r.item.id)).said], ['found', '다음 주 화요일']);
});

test('답이 전해지지 않았으면 보냈다고 하지 않고, 받을 수 있게 되면 보낸다', async (t) => {
  const { office, box, a, b } = await two(t);
  const r = await a.peers.ask({ to: B, text: '베타 일정' });
  await b.tick();
  const [g] = b.peers.got();
  box.most = 0;
  assert.match((await b.peers.answer(g.id, { said: '다음 주' })).waiting, /우편함이 가득 찼어/);
  const card = box.cards.get(a.id);
  box.cards.delete(a.id); box.most = Infinity; // 물어본 사람이 껐다
  await b.tick({ people: 0 });
  assert.equal(b.peers.got()[0].stuck, 'gone');
  const puts = () => box.seen.filter((x) => x === 'put').length;
  const before = puts();
  await b.tick(); await b.tick();
  assert.equal(puts(), before, '꺼 둔 사람에게 되풀이해 보내지 않는다');
  box.cards.set(a.id, card);
  office.clock.minutes(11);
  await b.tick(); await a.tick();
  assert.deepEqual([only(a.peers.find(r.item.id)).said, b.peers.got()[0].out], ['다음 주', null]);
  box.most = 0;
  const later = await a.peers.ask({ to: B, text: '감마 일정' });
  assert.equal(only(later.item).state, 'full');
  box.most = Infinity;
  await a.tick();
  assert.equal(only(a.peers.find(later.item.id)).state, 'sent');
});

test('질문이 많이 쌓여도 답을 기다리는 것은 사라지지 않고, 끝난 것만 오래된 것부터 빠진다', async (t) => {
  const { office, a, b } = await two(t);
  const first = await a.peers.ask({ to: B, text: '베타 일정' });
  for (let n = 0; n < 44; n += 1) { await a.peers.ask({ to: B, text: `감마 ${n}` }); if (n % 20 === 19) { await b.tick(); office.clock.days(1); } } // 하루 상한에 걸리지 않게
  await b.tick(); await a.tick();
  assert.equal(a.peers.sent().length, 45);
  for (const g of b.peers.got().filter((x) => x.q !== '베타 일정')) await b.peers.decline(g.id);
  await a.tick();
  await b.peers.answer(b.peers.got().find((x) => x.q === '베타 일정').id, { said: '늦은 답' });
  await a.tick();
  assert.equal(only(a.peers.find(first.item.id)).said, '늦은 답');
  a.peers.seen('');
  await a.peers.ask({ to: B, text: '델타 일정' });
  assert.equal(a.peers.sent().length, 41);
});

test('모두 지우기를 누른 순간 읽던 질문은 비운 저장소에 도로 적히지 않는다', async (t) => {
  const { box, a, b } = await two(t);
  await a.peers.ask({ to: B, text: '베타 원가 이야기' });
  const go = box.hold('read');
  const work = b.tick();
  await until(() => box.seen.includes('read'));
  b.store.wipe();
  const wiped = b.app.wipe();
  go(); await work; await wiped;
  assert.doesNotMatch(JSON.stringify(b.store.exportAll()), /베타|설계 담당/);
  assert.equal(box.cards.has(B), false);
});

test('주제를 열 때 보여 준 자료와 나갈 수 있는 자료가 같다', async (t) => {
  const { office, b } = await two(t);
  const ids = [];
  for (let n = 0; n < 230; n += 1) { office.clock.at += 1000; ids.push(b.feed(`알파 ${n}`, n === 5 ? '알파 은하수 이야기' : n === 100 ? '알파 무지개 이야기' : '알파 이야기').id); }
  const { share } = b.peers;
  const seen = share.preview({ words: '알파' });
  assert.deepEqual([seen.items.length, seen.total, seen.more], [200, 200, true]);
  assert.equal(alpha(b).ok, true);
  const find = (question) => share.find({ question, who: 'ua00000001' }).map((x) => x.id);
  assert.ok(find('알파 무지개').includes(ids[100]));
  assert.equal(find('은하수').length, 0);
  for (const id of ids.slice(-60)) b.store.feeds.remove(id);
  assert.equal(find('은하수').length, 0, '새 자료를 지워도 보여 준 적 없는 옛것이 딸려 나오지 않는다');
  const [topic] = share.topics();
  share.putTopic({ ...topic, on: false }); share.putTopic({ ...topic, on: true });
  assert.equal(find('은하수').length, 0);
  assert.match(share.putTopic({ words: '알파', all: true, hidden: Array.from({ length: 1001 }, (_, n) => `x${n}`) }).error, /너무 많아/);
});

test('모두에게 물으면서 본인이 직접 답하라고 할 수는 없다. 카드가 뜨기 전에 되묻는다', async (t) => {
  const { a } = await two(t);
  const ctx = { peers: a.app };
  await assert.rejects(tools.get('peer_ask').preview({ to: '모두', question: '알파 수율', person: true }, ctx), /한 사람에게만/);
  assert.match((await tools.get('peer_ask').preview({ to: '공정 담당', question: '알파 수율', person: true }, ctx)).body, /본인이 직접 답함/);
});
