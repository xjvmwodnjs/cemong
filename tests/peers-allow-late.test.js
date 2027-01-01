'use strict';
/* 허락이 늦거나 겹치거나 가득 찬 때: 본 글과 지금 글이 다름, 띄워 둔 창과 옛 말풍선, 꽉 찬 "안 돼", 너무 많은 과제 기록. 나중에 한 "안 돼"가 늘 이긴다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeOffice, two, alpha, only } = require('./helpers/peers');
const { makeApp } = require('./helpers/ledger');
const { rewrite, wait, NOTICE } = require('./helpers/peers-allow');

test('바뀐 글을 한 사람에게 허락해도, 전에 허락한 사람에게 바뀐 글이 열리지 않는다', async (t) => {
  const { b } = await two(t);
  const { allow } = b.peers.share;
  const f = b.feed('베타 일정', '베타 평가는 금요일이다.');
  assert.ok(allow.yes(f.id, { to: ['ualice0001'] }, { away: true }).ok);
  assert.deepEqual(allow.add(f.id, 'ucarol0001').item.to, ['ualice0001', 'ucarol0001'], '글이 그대로면 이어 붙인다');
  rewrite(b, f.id, '베타 평가는 미뤘다. 고객에게는 아직 말하지 않았다.');
  const now = allow.add(f.id, 'ubob000001').item;
  assert.deepEqual([now.to, now.away], [['ubob000001'], false]);
  assert.deepEqual([allow.docs('ualice0001').length, allow.docs('ubob000001').length], [0, 1]);
});

test('본 글과 지금 글이 다르면 열지도 보내지도 않는다: 자료 하나, 직접 하는 답', async (t) => {
  const { a, b } = await two(t);
  const { share } = b.peers;
  const f = b.feed('베타 일정', `베타 평가는 금요일이다. ${'준비는 끝났다. '.repeat(300)}`);
  const { mark } = share.peek(f.id);
  rewrite(b, f.id, '베타 평가는 미뤘다.');
  const no = share.allow.yes(f.id, { all: true }, { seen: mark });
  assert.deepEqual([no.ok, no.changed, share.allow.of(f.id)], [false, true, '']);
  assert.equal(share.allow.yes(f.id, { all: true }, { seen: '' }).ok, false, '무엇을 봤는지 모르면 열지 않는다');
  assert.ok(share.allow.yes(f.id, { to: ['uzz0000001'] }, { seen: share.peek(f.id).mark }).ok);
  await a.peers.ask({ to: ['ub00000002'], text: '베타 평가 언제야?', direct: true });
  await b.tick({ people: 0 });
  const g = b.peers.got()[0];
  const look = await b.peers.answer(g.id, { said: '이거야', feeds: [f.id], peek: true });
  rewrite(b, f.id, '베타 평가는 미뤘다. 고객에게는 아직 말하지 않았다.');
  const again = await b.peers.answer(g.id, { said: '이거야', feeds: [f.id], seen: look.mark });
  assert.deepEqual([again.ok, again.changed, b.peers.got()[0].state], [false, true, 'waiting']);
  assert.match(again.items[0].text, /아직 말하지 않았다/, '바뀐 글을 돌려주어 다시 보게 한다');
  assert.ok((await b.peers.answer(g.id, { said: '이거야', feeds: [f.id], seen: again.mark })).ok);
  await a.tick({ people: 0 });
  assert.match(only(a.peers.sent()[0]).items[0].text, /아직 말하지 않았다/);
});

test('"안 돼"는 오래됐다고 잊지 않는다. 꽉 차면 못 적었다고 말하고, 열어 둔 것은 닫는다', async (t) => {
  const { b } = await two(t);
  const { allow } = b.peers.share;
  const { MOST } = require('../app/main/peers/allow');
  assert.ok(MOST.yes + MOST.ask + MOST.no < 1000, '상자가 스스로 오래된 것을 버리기 전에 막혀야 한다');
  const first = b.feed('알파 0', '알파 첫 자료다.');
  alpha(b);
  allow.no(first.id);
  const box = `feature:peers-${b.app.place()}:papers`;
  const all = b.store.kv.get(box, {});
  const rest = Array.from({ length: MOST.no - 1 }, (_, i) => b.feed(`감마 ${i + 1}`, '감마 자료다.'));
  for (const f of rest) all[f.id] = { ...all[first.id], id: f.id, title: f.title, createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z' };
  b.store.kv.set(box, all);
  const late = b.feed('알파 나중', '알파 나중 자료다.');
  assert.ok(allow.yes(late.id, { all: true }).ok);
  const no = allow.no(late.id);
  assert.deepEqual([no.ok, allow.of(late.id), allow.of(first.id)], [false, '', 'no']);
  assert.match(no.error, /더 적지 못했어/);
  assert.ok(!b.peers.share.preview({ words: '알파' }).items.some((i) => i.id === first.id), '처음에 안 된다고 한 자료는 그대로 막혀 있다');
  assert.equal(no.part, true);
  // 지운 자료의 "안 돼"도 저절로 치우지 않는다. 되살리면 다시 막혀 있어야 한다
  const gone = b.store.feeds.get(rest[0].id);
  b.store.feeds.remove(gone.id);
  assert.equal(allow.no(late.id).ok, false);
  b.store.feeds.restore(gone);
  assert.equal(allow.of(gone.id), 'no');
  b.store.feeds.remove(gone.id);
  assert.equal(allow.lost(), 1);
  allow.tidy();
  assert.deepEqual([allow.lost(), allow.no(late.id).ok], [0, true], '주인이 치우면 자리가 난다');
  // 물어볼 것으로 되돌려도 상한을 넘지 않는다. 넘으면 상자가 오래된 "안 돼"를 버린다
  for (const f of rest.slice(1, MOST.ask + 6)) allow.again(f.id);
  assert.equal(allow.list().filter((x) => x.state === 'ask').length, MOST.ask);
  assert.equal(allow.of(first.id), 'no');
});

test('내가 적은 과제 기록이 많을 때: 일한 날이 아니라 적은 차례로 잘라서, 지워도 못 본 옛 기록이 딸려 나오지 않는다', async (t) => {
  const { b } = await two(t);
  const { createPapers } = require('../app/main/peers/papers');
  // 먼저 적은 기록일수록 일한 날은 나중인 경우. 일한 날로 자르면 가장 먼저 적은 것이 목록 안에 든다
  let all = Array.from({ length: 503 }, (_, i) => ({ id: `r${i}`, title: `알파 ${i}`, text: '알파 기록', createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), day: new Date(Date.UTC(2027, 0, 1) - i * 86400000).toISOString().slice(0, 10), projectName: '과제' }));
  const asked = [];
  const ledger = () => ({ me: () => 'ub00000002', record: () => null, project: () => null, search(q) { asked.push(q.sort); const by = q.sort === 'made' ? 'createdAt' : 'day'; const items = [...all].sort((x, y) => (x[by] < y[by] ? 1 : -1)).slice(0, q.limit); return { items, cut: items.length < q.limit ? '' : items.at(-1).createdAt }; } });
  const papers = createPapers({ store: b.store, getConfig: () => b.config, ledger });
  const cut = papers.cut('알파', true);
  const shown = () => papers.records().filter((r) => r.createdAt > cut).map((r) => r.id);
  const before = new Set(shown());
  assert.equal(before.size, 499);
  all = all.filter((r) => !['r502', 'r501', 'r500'].includes(r.id));
  assert.ok(shown().every((id) => before.has(id)));
  assert.ok(asked.every((s) => s === 'made'));
});
test('장부는 적은 차례로도 찾아 준다', async (t) => {
  const office = makeOffice(t);
  const l = makeApp(t, { teamDir: office.dir, id: 'ub00000002' });
  const p = await l.app.get().addProject({ name: '알파' });
  for (const [title, day] of [['먼저', '2026-12-20'], ['가운데', '2026-12-01'], ['나중', '2026-12-10']]) { await l.app.get().addRecord({ project: p.id, kind: 'note', title, text: '글', day }); await wait(5); }
  const look = (limit) => { const r = l.app.get().search({ mine: true, sort: 'made', limit }); return [r.items.map((x) => x.title), Boolean(r.cut)]; };
  assert.deepEqual(look(50), [['나중', '가운데', '먼저'], false]);
  // 치운 과제의 기록은 빠지지만, 더 있어서 잘랐다는 것은 알려 준다. 모르면 하나를 지웠을 때 못 본 옛 기록이 끼어든다
  const q = await l.app.get().addProject({ name: '감마' });
  await l.app.get().addRecord({ project: q.id, kind: 'note', title: '치운 것', text: '글' });
  await l.app.get().hideProject(q.id);
  assert.deepEqual(look(3), [['나중', '가운데'], true]);
});

test('띄워 둔 창과 옛 말풍선은 나중에 고른 것을 덮지 못한다', async (t) => {
  const office = makeOffice(t);
  const b = office.pc('ub00000002', { alias: '공정 담당', offerWait: 5 });
  await b.tick();
  const { allow, peek } = b.peers.share;
  const f = b.feed(...NOTICE);
  // 자료 창을 열어 둔 사이에 다른 곳에서 "안 돼"라고 했다
  const opened = peek(f.id);
  allow.no(f.id);
  const late = allow.yes(f.id, { all: true }, { seen: opened.mark });
  assert.deepEqual([late.ok, late.changed, allow.of(f.id)], [false, true, 'no']);
  assert.equal(peek(f.id).state, 'no', '다시 보여 줄 때 말하지 않기로 한 것임을 알린다');
  assert.ok(allow.yes(f.id, { all: true }, { seen: peek(f.id).mark }).ok);
  allow.drop(f.id);
  // 한 번 쓴 단추는 되돌린 뒤에도 다시 쓸 수 없다
  b.app.fed(f);
  await wait(30);
  const press = (label, m) => b.app.press(m.actions.find((x) => x.label === label).id.replace('peer_paper:', ''));
  const offer = b.said.at(-1);
  press('보여도 돼', offer);
  press('되돌리기', b.said.at(-1));
  assert.equal(allow.of(f.id), 'ask');
  press('보여도 돼', offer);
  assert.equal(allow.of(f.id), 'ask');
});

test('허락하기 전에 나갈 수 있는 글을 끝까지 보여 준다. 아주 길면 앞부분만이라고 말한다', async (t) => {
  const { a, b } = await two(t);
  const { share } = b.peers;
  const f = b.feed('베타 보고', `베타 첫머리다. ${'조건을 바꾼 뒤 편차가 줄었다. '.repeat(300)} 맨 끝에 적은 해왕성 이야기.`);
  const look = share.peek(f.id);
  assert.match(look.text, /해왕성/);
  assert.equal(look.more, false);
  share.allow.yes(f.id, { all: true }, { seen: look.mark });
  const r = await a.peers.ask({ to: ['ub00000002'], text: '해왕성 이야기 알려 줘' });
  await b.tick({ people: 0 }); await a.tick({ people: 0 });
  assert.match(only(a.peers.find(r.item.id)).items[0].text, /해왕성/, '나가는 것은 물어본 것에 맞는 부분이다');
  const long = b.feed('감마 보고', '감마 자료를 길게 적는다. '.repeat(6000));
  assert.equal(share.peek(long.id).more, true);
});
