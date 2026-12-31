'use strict';
// 동료에게 묻는 도구(대화창의 AI가 쓴다)와 동료 화면의 창구.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGate } = require('../app/main/agent/gate');
const { createAgent } = require('../app/main/agent/loop');
const { createRegistry } = require('../app/main/agent/registry');
const { createBus } = require('../app/main/bus');
const { DEFAULTS } = require('../app/main/config');
const { registerPeersIpc } = require('../app/main/peers/ipc');
const { checkPeers } = require('../app/main/peers/health');
const { makeOffice } = require('./helpers/peers');
const tools = new Map(require('../app/main/agent/tools/peers').map((t) => [t.name, t]));

// 두 PC: a가 묻고 b가 답한다. b는 "알파"에 대한 자료를 허락해 두었다.
async function two(t) {
  const office = makeOffice(t);
  const a = office.pc('ua00000001', { alias: '설계 담당' });
  const b = office.pc('ub00000002', { alias: '공정 담당' });
  b.feed('알파 주간 보고', '알파 과제 수율이 88%에서 92%로 올랐다.');
  await b.tick(); await a.tick(); await b.tick({ people: 0 });
  assert.equal(b.peers.share.putTopic({ words: '알파', all: true, on: true }).ok, true);
  return { office, a, b };
}
// AI가 도구를 부르고 사람이 카드를 누르는 흐름. AI가 받은 결과(results)와 카드(cards)를 본다.
function talk(pc, calls, { decide = 'once', before = () => {} } = {}) {
  const [cards, results] = [[], []];
  const bus = createBus();
  const config = structuredClone(DEFAULTS);
  config.capabilities.peers = true;
  let gate;
  const send = (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(async () => { await before(e); gate.respond(e.id, decide); }); } };
  gate = createGate({ bus, send });
  const queue = calls.map(([name, args]) => ({ content: '', reasoning: '', toolCalls: [{ id: '1', name, arguments: JSON.stringify(args) }] }));
  const client = { chat: async ({ messages }) => { if (messages.at(-1)?.role === 'tool') results.push(messages.at(-1).content); return queue.shift() || { content: '끝', reasoning: '', toolCalls: [] }; } };
  const rows = [];
  const store = { chat: { list: () => rows, append: (r) => rows.push(r) }, memories: { list: () => [] }, todos: { list: () => [] } };
  const getConfig = () => config;
  const agent = createAgent({ getClient: () => client, registry: createRegistry({ getConfig, tools }), gate, store, bus, getConfig, baseCtx: { store, bus, getConfig, peers: pc.app } });
  return { cards, results, run: () => agent.run({ text: 'x', send }) };
}
// 묻는 PC가 기다리는 동안 답하는 PC도 돈다
async function meanwhile(pc, run) {
  let on = true;
  const loop = (async () => { while (on) { await pc.tick(); await new Promise((r) => { setTimeout(r, 30); }); } })();
  try { return await run(); } finally { on = false; await loop; }
}

test('peer_ask는 받는 사람과 실제로 나갈 글을 보여 주고, 승인한 뒤에만 물어 답을 자료로 돌려준다', async (t) => {
  const { office, a, b } = await two(t);
  let sentBefore = -1;
  const q = talk(a, [['peer_ask', { to: '공정 담당', question: '알파 수율 어떻게 됐어? 010-1234-5678' }]], { before: () => { sentBefore = office.letters().length; } });
  await meanwhile(b, q.run);
  assert.equal(q.cards.length, 1);
  assert.match(q.cards[0].title, /공정 담당에게/);
  assert.match(q.cards[0].body, /묻는 말: 알파 수율 어떻게 됐어/);
  assert.match(q.cards[0].body, /\[전화번호\]/, '카드에는 개인정보를 뺀, 실제로 나갈 글이 보인다');
  assert.doesNotMatch(q.cards[0].body, /010-1234/);
  assert.equal(sentBefore, 0, '누르기 전에는 아무것도 나가지 않는다');
  assert.match(q.results[0], /88%에서 92%/);
  assert.match(q.results[0], /<자료 제목=\\?"공정 담당 님의 답/, '남이 쓴 글은 자료로 감싼다');
  assert.match(b.peers.got()[0].q, /알파 수율/);
});

test('거절하면 묻지 않고, 카드가 뜬 사이 별명이 바뀌어도 승인한 그 사람에게만 간다', async (t) => {
  const { office, a, b } = await two(t);
  const no = talk(a, [['peer_ask', { to: '공정 담당', question: '알파 수율 알려줘' }]], { decide: 'deny' });
  await no.run();
  assert.equal(office.letters().length + a.peers.sent().length, 0);
  const c = office.pc('uc00000003', { alias: '품질 담당' });
  await c.tick();
  const swap = talk(a, [['peer_ask', { to: '공정 담당', question: '알파 수율 알려줘' }]], { before: async () => {
    b.config.team.alias = '다른 이름'; b.app.settingsChanged(); await b.tick();
    c.config.team.alias = '공정 담당'; c.app.settingsChanged(); await c.tick(); await a.tick({ people: 0 });
  } });
  await meanwhile(b, swap.run);
  assert.deepEqual(a.peers.sent()[0].to.map((x) => x.peer), ['ub00000002']);
  await c.tick();
  assert.equal(c.peers.got().length, 0);
});

test('없는 동료나 이름이 겹치는 동료면 보내지 않고 누구인지 되묻게 한다', async (t) => {
  const { office, a } = await two(t);
  const c = office.pc('uc00000003', { alias: '공정 담당' });
  await c.tick(); await a.tick({ people: 0 });
  const q = talk(a, [['peer_ask', { to: '공정 담당', question: '알파 수율' }], ['peer_ask', { to: '홍보 담당', question: '알파 수율' }], ['peer_ask', { to: '공정 담당', question: '우리 집 비밀번호랑 사적인 얘기' }]]);
  await q.run();
  assert.equal(q.cards.length, 0);
  assert.match(q.results[0], /여럿/);
  assert.match(q.results[0], /[a-z0-9]{4}-[a-z0-9]{4}/, '확인 번호로 가려 말할 수 있다');
  assert.match(q.results[1], /별명을 쓰는 동료가 없다/);
  assert.equal(office.letters().length, 0);
  const number = a.peers.people.one('ub00000002').number;
  const pick = talk(a, [['peer_ask', { to: number, question: '알파 수율' }]], { decide: 'deny' });
  await pick.run();
  assert.match(pick.cards[0].body, new RegExp(number));
});

test('답이 아직 없으면 지어내지 않게 말하고, 나중에 온 답은 peer_replies로 본다', async (t) => {
  const { a, b } = await two(t);
  const ask = talk(a, [['peer_ask', { to: '공정 담당', question: '베타 원가 언제 정해져?', person: true }]]);
  await ask.run();
  assert.match(ask.cards[0].body, /본인이 직접 답함/);
  assert.match(ask.results[0], /아직 답이 없다/);
  assert.match(ask.results[0], /지어내지 말 것/);
  await b.tick();
  assert.equal((await b.peers.answer(b.peers.got()[0].id, { said: '다음 주 화요일에 정해요' })).ok, true);
  const later = talk(a, [['peer_replies', { query: '원가' }], ['peer_replies', { query: '없는말' }]]);
  await later.run();
  assert.equal(later.cards.length, 0, '읽기만 하는 일은 묻지 않는다');
  assert.match(later.results[0], /다음 주 화요일에 정해요/);
  assert.match(later.results[0], /본인이 직접 답함/);
  assert.match(later.results[1], /물은 것이 없어/);
  assert.equal(a.peers.status().fresh, 0, '대화창에서 읽은 답은 새 답으로 남지 않는다');
});

test('peer_people은 동료가 미리 알려 둔 것까지 보여 주고, 기능이 꺼져 있으면 까닭을 말한다', async (t) => {
  const { a, b } = await two(t);
  b.peers.share.putNote({ title: '휴가', text: '12/29부터 1/2까지 쉬어요. 급한 일은 품질 담당에게' });
  await b.tick(); await a.tick({ people: 0 });
  a.peers.people.readAt();
  const q = talk(a, [['peer_people', {}]]);
  a.app.settingsChanged();
  await a.tick({ people: 0 });
  await q.run();
  assert.match(q.results[0], /공정 담당/);
  assert.match(q.results[0], /12\/29부터 1\/2까지/);
  a.config.capabilities.peers = false; a.app.settingsChanged();
  const off = talk(a, [['peer_people', {}], ['peer_ask', { to: '공정 담당', question: '알파' }]]);
  await off.run();
  assert.equal(off.cards.length, 0);
  assert.match(off.results[0], /꺼져/);
  assert.match(off.results[1], /꺼져/);
});

test('화면 창구: 속 값은 빼고 주고, 이상한 값을 보내도 던지지 않는다', async (t) => {
  const { a, b } = await two(t);
  const on = new Map();
  const asked = [];
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: a.app, bus: a.bus, ask: (text) => asked.push(text) });
  const call = async (name, p) => on.get(`peers:${name}`)(p);
  const all = await call('all', {});
  assert.equal(all.ok, true);
  assert.deepEqual(Object.keys(all.people[0]).sort(), ['alias', 'away', 'changed', 'id', 'look', 'notes', 'number', 'role', 'twin']);
  assert.equal((await call('prepare', { text: '김하늘 책임 010-1234-5678 알파 수율' })).ok, true);
  const r = await call('ask', { to: ['ub00000002'], text: '알파 수율' });
  assert.equal(r.ok, true);
  await b.tick(); await a.tick();
  assert.equal((await call('all', {})).sent[0].to[0].state, 'found');
  assert.equal((await call('digest', { id: r.item.id })).ok, true);
  assert.match(asked[0], /동료에게 물어본 "알파 수율"/);
  for (const name of on.keys()) for (const bad of [undefined, null, 7, 'x', [], { id: {} }, { to: {}, text: [], feeds: 'x', hidden: 3, words: null }]) {
    if (name === 'peers:takeOver' || name === 'peers:trial') continue;
    assert.equal(typeof (await on.get(name)(bad)), 'object', `${name} ${JSON.stringify(bad)}`);
  }
  a.config.capabilities.peers = false; a.app.settingsChanged();
  assert.deepEqual([(await call('all', {})).status.off, (await call('ask', { to: 'all', text: '알파' })).ok], [true, false]);
});

test('자가 진단은 우편함이 되는지, 안 되면 무엇을 할지 한 줄로 말한다', async (t) => {
  const { a } = await two(t);
  const line = () => checkPeers({ cfg: a.config, state: () => a.app.status() });
  assert.equal(line().status, 'ok');
  assert.match(line().detail, /함께 켜지지 않아/, 'PC를 켤 때 함께 켜지지 않으면 알려 준다');
  a.config.app.autostart = true;
  assert.equal(line().detail, '우편함과 맞춤');
  a.config.team.dir = ''; a.app.settingsChanged();
  assert.deepEqual([line().status, /팀 폴더/.test(line().detail)], ['warn', true]);
  a.config.capabilities.peers = false; a.app.settingsChanged();
  assert.equal(line().status, 'skip');
  assert.equal(checkPeers({ cfg: { capabilities: { peers: true } } }).status, 'skip', '앱이 꺼진 채로 하는 진단');
});
