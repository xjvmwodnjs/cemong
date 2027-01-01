'use strict';
// 동료에게 무엇까지 답해도 되는지를 보는 시험들이 함께 쓰는 것
const assert = require('node:assert/strict');
const { only } = require('./peers');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const NOTICE = ['장비 점검 안내', '다음 주 화요일 오전에 3번 장비를 점검합니다. 그 시간에는 예약을 받지 않습니다.'];
// a가 묻고 b가 답한 결과. 답이 있으면 자료 제목들, 없으면 상태
async function ask(a, b, text, to = 'ub00000002') {
  const r = await a.peers.ask({ to: [to], text });
  assert.ok(r.ok, r.error);
  await b.tick({ people: 0 });
  await a.tick({ people: 0 });
  const t = only(a.peers.find(r.item.id));
  return t.items?.length ? t.items.map((i) => i.title) : t.state;
}
// 자료의 글을 바꾼다. 번호와 들어온 때는 그대로다
const rewrite = (pc, id, text) => { const f = pc.store.feeds.get(id); pc.store.feeds.remove(id); pc.store.feeds.restore({ ...f, text }); };
// 조직 흉내. seats: { 사람: [조직, 역할] }. 규칙은 ledger/org.js의 시험이 따로 본다
function fakeOrg(seats, mine = 'pa') {
  const names = { pa: '1그룹 A파트', pb: '1그룹 B파트', g1: '1그룹' };
  const org = { seats, on: () => true, label: (u) => names[u] || '', home: () => (mine ? { id: mine, name: names[mine], kind: '파트' } : null), members: (u) => Object.keys(org.seats).filter((p) => org.seats[p] === u), choices: () => [], where: (p) => names[org.seats[p]] || '', near: (p) => org.seats[p] === mine, find: (t) => (/우리\s*파트/.test(t) && mine ? { id: mine, name: names[mine] } : t === 'B파트' ? { id: 'pb', name: names.pb } : null) };
  return org;
}
module.exports = { ask, rewrite, fakeOrg, wait, NOTICE };
