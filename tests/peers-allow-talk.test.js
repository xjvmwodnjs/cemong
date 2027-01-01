'use strict';
// 동료가 물었을 때 무엇까지 답해도 되는지를 대화로 정하기. 카드가 보여 준 그대로만 열리는지, 헷갈리면 되묻는지 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeOffice, two, alpha } = require('./helpers/peers');
const { ask, fakeOrg, NOTICE } = require('./helpers/peers-allow');
const { createGate } = require('../app/main/agent/gate');
const { createAgent } = require('../app/main/agent/loop');
const { createRegistry } = require('../app/main/agent/registry');
const { createBus } = require('../app/main/bus');
const tools = new Map([...require('../app/main/agent/tools/peers'), ...require('../app/main/agent/tools/peers-share')].map((t) => [t.name, t]));

function talk(pc, calls, { decide = 'once', before = () => {} } = {}) {
  const [cards, results] = [[], []];
  const bus = createBus();
  const getConfig = () => pc.config;
  let gate;
  const send = (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(async () => { await before(e); gate.respond(e.id, decide); }); } };
  gate = createGate({ bus, send });
  const queue = calls.map(([name, args]) => ({ content: '', reasoning: '', toolCalls: [{ id: '1', name, arguments: JSON.stringify(args) }] }));
  const client = { chat: async ({ messages }) => { if (messages.at(-1)?.role === 'tool') results.push(messages.at(-1).content); return queue.shift() || { content: '끝', reasoning: '', toolCalls: [] }; } };
  const rows = [];
  const store = { chat: { list: () => rows, append: (r) => rows.push(r) }, memories: { list: () => [] }, todos: { list: () => [] } };
  const agent = createAgent({ getClient: () => client, registry: createRegistry({ getConfig, tools }), gate, store, bus, getConfig, baseCtx: { store, bus, getConfig, peers: pc.app } });
  return { cards, results, run: () => agent.run({ text: 'x', send }) };
}

test('peer_allow는 무엇이 누구에게 열리는지 카드로 보여 주고, 승인한 그대로만 연다', async (t) => {
  const { a, b } = await two(t);
  const kept = b.feed('알파 내부 검토', '알파 목표를 낮출지 본다.');
  b.feed('알파 주간 보고', '알파 수율이 92%로 올랐다.');
  b.peers.share.allow.no(kept.id);
  const no = talk(b, [['peer_allow', { what: '알파', by: 'word', to: '모두' }]], { decide: 'deny' });
  await no.run();
  assert.deepEqual(b.peers.share.topics(), [], '거절하면 열리지 않는다');
  const s = talk(b, [['peer_allow', { what: '알파', by: 'word', to: '설계 담당' }]], { before: () => b.feed('알파 새 자료', '카드를 보는 사이에 들어왔다.') });
  await s.run();
  assert.equal(s.cards[0].title, '이거 설계 담당에게 보여도 될까?');
  assert.match(s.cards[0].body, /누구에게: 설계 담당/);
  assert.match(s.cards[0].body, /지금 들어가는 것 1개:\n- 알파 주간 보고/);
  assert.doesNotMatch(s.cards[0].body, /내부 검토/, '안 된다고 한 자료는 목록에도 없다');
  assert.match(s.results[0], /이제 설계 담당에게 이걸로 대신 답할게/);
  assert.deepEqual(b.peers.share.topics().map((x) => [x.words, x.to, x.all, x.records]), [[['알파'], ['ua00000001'], false, true]]);
  assert.ok((await ask(a, b, '알파 수율 어때?')).includes('알파 주간 보고'));
  // 같은 낱말로 다시 정하면 새로 만들지 않고 바꾼다
  const wide = talk(b, [['peer_allow', { what: '알파', by: 'word', to: '다른 담당자들' }]]);
  await wide.run();
  assert.equal(wide.cards[0].title, '이거 다른 담당자들한테 보여도 될까?');
  assert.match(wide.cards[0].body, /지금은 설계 담당에게 열려 있고, 이것으로 바뀌어/);
  assert.deepEqual(b.peers.share.topics().map((x) => x.all), [true]);
});

test('peer_allow로 자료 하나: 실제로 나갈 글을 보여 주고, 보는 사이에 바뀌면 열지 않는다. 헷갈리면 되묻는다', async (t) => {
  const { b } = await two(t);
  const f = b.feed('장비 점검 안내', '화요일에 점검한다. 문의는 kim@customer.example 로.');
  b.feed('장비 점검 결과', '이상 없음.');
  const s = talk(b, [['peer_allow', { what: '장비 점검', by: 'item', to: '모두' }], ['peer_allow', { what: '장비 점검 안내', by: 'item', to: '모두' }]]);
  await s.run();
  assert.match(s.results[0], /맞는 것이 여럿이다/);
  assert.equal(s.cards.length, 1);
  assert.match(s.cards[0].body, /나가는 글:\n화요일에 점검한다/);
  assert.doesNotMatch(s.cards[0].body, /customer\.example/);
  assert.equal(b.peers.share.allow.of(f.id), 'yes');
  b.peers.share.allow.drop(f.id);
  const gone = talk(b, [['peer_allow', { what: f.id, by: 'item', to: '모두' }]], { before: () => b.store.feeds.remove(f.id) });
  await gone.run();
  assert.match(gone.results[0], /자료나 허락이 바뀌어서 열지 않았어/);
  assert.equal(b.peers.share.allow.of(f.id), '');
  const g = b.feed('새 양식 안내', `새 양식을 쓴다. ${'칸마다 적는 법이 다르다. '.repeat(200)}`);
  const late = talk(b, [['peer_allow', { what: g.id, by: 'item', to: '모두' }]], { before: () => b.peers.share.allow.no(g.id) });
  await late.run();
  assert.match(late.cards[0].body, /긴 자료라 앞부분만 보여 줬어\(전체 [\d,]+자\)\. 뒤쪽도 물어본 것에 맞으면 나가/);
  assert.match(late.results[0], /열지 않았어/);
  assert.equal(b.peers.share.allow.of(g.id), 'no', '카드를 띄워 둔 사이에 한 "안 돼"가 이긴다');
  const bad = talk(b, [['peer_allow', { what: '알파', by: 'word', to: '없는 사람' }], ['peer_allow', { what: '알파', by: 'word', to: '우리 파트' }], ['peer_allow', { what: '자료', by: 'word', to: '모두' }]]);
  await bad.run();
  assert.match(bad.results[0], /'없는 사람' 별명을 쓰는 동료가 없다/);
  assert.match(bad.results[1], /조직을 나눠 두지 않아서/);
  assert.match(bad.results[2], /너무 넓어서/);
  assert.deepEqual(b.peers.share.topics(), []);
});

test('peer_allow: "우리 파트만"은 조직으로 열린다. 말하지 않기로 한 낱말은 여기서 풀지 않는다', async (t) => {
  const office = makeOffice(t);
  const org = fakeOrg({ ua00000001: 'pa', uc00000003: 'pb' });
  const b = office.pc('ub00000002', { alias: '공정 담당', ledger: { get: () => null, org: () => org } });
  await b.tick();
  b.feed('베타 보고', '베타 수율은 80%다.');
  b.feed('알파와 베타', '알파와 베타를 견주었다.');
  alpha(b);
  b.peers.share.hush('베타');
  const call = [['peer_allow', { what: '베타', by: 'word', to: '우리 파트', away: true }]];
  const no = talk(b, call);
  await no.run();
  assert.equal(no.cards.length, 0, '한 사람에게 열려고 풀면, 모두에게 연 알파 주제로 베타 자료가 나간다');
  assert.match(no.results[0], /누구에게도 말하지 않기로 한 낱말/);
  assert.deepEqual([b.peers.share.allow.hushed().length, b.peers.share.topics().length], [1, 1]);
  // 여러 낱말 가운데 막힌 것만 빼고 연다
  b.feed('델타 보고', '델타 이야기다.');
  const part = talk(b, [['peer_allow', { what: '베타, 델타', by: 'word', to: '설계 담당' }], ['peer_allow', { what: '베타, 델타', by: 'word', to: '모두' }]]);
  b.config.peers.reply = 'ask';
  await part.run();
  assert.match(part.cards[0].body, /'베타'은\(는\) 말하지 않기로 한 낱말이라 빼고 열어/);
  assert.match(part.cards[0].body, /지금은 답하기 전에 매번 나에게 먼저 묻는 설정이라/);
  assert.match(part.results.at(-1), /매번 사용자에게 먼저 묻는 설정/);
  b.config.peers.reply = 'auto';
  const delta = b.peers.share.topics().find((x) => x.words.includes('델타'));
  assert.deepEqual([delta.words, b.peers.share.allow.hushed().length], [['델타'], 1]);
  b.peers.share.dropTopic(delta.id);
  b.peers.share.allow.unhush(b.peers.share.allow.hushed()[0].id);
  const s = talk(b, call);
  await s.run();
  assert.equal(s.cards[0].title, '이거 1그룹 A파트 사람에게 보여도 될까?');
  assert.match(s.cards[0].body, /조직에게 연 것은 내 PC가 켜져 있을 때만 답해/);
  assert.deepEqual(b.peers.share.topics().filter((x) => x.unit).map((x) => [x.unit, x.all, x.away]), [['pa', false, false]]);
});

test('peer_hide와 peer_shared: 바로 막고, 지금 무엇이 열려 있고 무엇을 아직 못 물어봤는지 한눈에 본다', async (t) => {
  const { a, b } = await two(t);
  b.feed('알파 보고', '알파 수율이 92%다.');
  alpha(b);
  b.peers.share.putNote({ title: '담당', text: '알파는 내가 맡는다.' });
  const f = b.feed(...NOTICE);
  b.app.fed(f);
  const s = talk(b, [['peer_shared', {}], ['peer_hide', { what: '알파', by: 'word' }], ['peer_hide', { what: '장비 점검 안내', by: 'item' }], ['peer_shared', {}]]);
  await s.run();
  assert.equal(s.cards.length, 0, '닫는 일은 묻지 않고 바로 한다');
  assert.match(s.results[0], /- 알파 → 동료 모두/);
  assert.match(s.results[0], /아직 못 물어본 자료[^]*장비 점검 안내/);
  assert.match(s.results[1], /말하지 않을게/);
  assert.match(s.results[1], /미리 알려 둔 글 \\?"담당\\?"에는 그 낱말이 있다/);
  assert.match(s.results[3], /말하지 않을 낱말:[^]*- 알파/);
  assert.match(s.results[3], /말하지 않기로 한 자료:[^]*장비 점검 안내/);
  assert.match(s.results[3], /- 알파 → 동료 모두 \(잠시 멈춤\)/);
  assert.deepEqual(await ask(a, b, '알파 수율 어때?'), ['담당'], '자료는 막히고, 모두가 읽도록 직접 적어 둔 글만 남는다');
});
