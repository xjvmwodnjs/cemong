'use strict';
// 동료 화면 ↔ 메인. 밖으로 나가는 글은 모두 service.js가 개인정보를 뺀 뒤에 보낸다.
const { isRole, roleOf } = require('./people');
const text = (v, n = 200) => String(v ?? '').slice(0, n);
const ids = (v, n = 300) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => text(x, 64));

function registerPeersIpc(on, { peers, bus, ask = () => {}, show = () => {} }) {
  const need = (fn) => async (given) => {
    const s = peers.get();
    if (!s) return { ok: false, off: true, error: peers.why() };
    const p = given && typeof given === 'object' ? given : { id: given };
    // 창을 열어 둔 사이에 우편함이 바뀌었다. 앞의 팀을 보고 고른 허락이 다른 팀에 적히지 않게 한다
    if (p.place && p.place !== peers.place()) return { ok: false, moved: true, error: '그 사이에 우편함이 바뀌었어. 창을 닫고 다시 열어 줘.' };
    return fn(s, p);
  };
  const cheer = (r) => { if (r.ok) bus.emit('action_completed_verified'); return r; };
  // 화면에는 자료 번호 같은 속 값 없이 보일 것만 준다.
  const view = (s) => ({ ok: true, status: peers.status(), people: s.people.list().map(({ shelf, ...p }) => ({ ...p, notes: p.notes.filter((n) => !isRole(n)), away: Boolean(shelf) })), sent: s.sent(), got: s.got().map(({ out, ...g }) => ({ ...g, sending: Boolean(out) })), notes: s.share.notes().filter((n) => !isRole(n)), role: roleOf(s.share.notes()), topics: s.share.topics() });

  on('peers:status', () => ({ ok: true, ...peers.status() }));
  on('peers:all', async (p) => {
    const s = peers.get();
    if (!s) return { ok: true, status: peers.status() };
    if (p?.fresh) await s.again({ people: 5000 });
    const now = peers.get(); // 기다리는 사이에 우편함이 바뀌었을 수 있다. 옛 목록에 새 이름표를 붙이지 않는다
    return now ? view(now) : { ok: true, status: peers.status() };
  });
  on('peers:prepare', need((s, p) => s.prepare(text(p.text, 1000))));
  on('peers:ask', need(async (s, p) => {
    const r = await s.ask({ to: p.to === 'all' ? 'all' : ids(p.to, 20), text: text(p.text, 1000), direct: p.direct === true });
    if (r.ok) void s.wait(r.item.id, { ms: 40000 }).catch(() => {}); // 화면을 보고 있으니 한동안 자주 확인하고, 말풍선은 띄우지 않는다
    return r;
  }));
  on('peers:seen', need((s, p) => { s.seen(p.id ? text(p.id, 64) : ''); return { ok: true }; }));
  on('peers:forget', need((s, p) => s.forget(text(p.id, 64))));
  on('peers:suggest', need((s, p) => { const g = s.got().find((x) => x.id === p.id); return g ? { ok: true, items: s.share.suggest(g.q), hints: g.hints || [] } : { ok: false, error: '그 질문을 못 찾았어.' }; }));
  on('peers:answer', need(async (s, p) => { const r = await s.answer(text(p.id, 64), { said: text(p.said, 3000), feeds: ids(p.feeds, 5), peek: p.peek === true }); return p.peek ? r : cheer(r); }));
  on('peers:decline', need((s, p) => s.decline(text(p.id, 64))));
  on('peers:putNote', need((s, p) => s.share.putNote({ id: text(p.id, 64), title: text(p.title), text: text(p.text, 2000) })));
  on('peers:setRole', need((s, p) => s.share.setRole(text(p.text))));
  on('peers:dropNote', need((s, p) => s.share.dropNote(text(p.id, 64))));
  on('peers:preview', need((s, p) => s.share.preview({ words: text(p.words, 300), hidden: ids(p.hidden, 2000) })));
  on('peers:putTopic', need((s, p) => s.share.putTopic({ id: text(p.id, 64), words: text(p.words, 300), all: p.all === true, to: ids(p.to), away: p.away === true, on: p.on !== false, hidden: ids(p.hidden, 2000), ...(Array.isArray(p.since) ? { since: ids(p.since, 5) } : {}) })));
  on('peers:dropTopic', need((s, p) => s.share.dropTopic(text(p.id, 64))));
  on('peers:accept', need((s, p) => s.accept(text(p.id, 64), text(p.number, 20))));
  on('peers:takeOver', need((s) => s.takeOver()));
  on('peers:trial', need((s) => s.trial()));
  // 온 답을 대화창에서 정리한다. AI는 답을 자료로만 읽는다(agent/tools/peers.js).
  on('peers:digest', need((s, p) => { const x = s.find(text(p.id, 64)); if (!x) return { ok: false, error: '그 질문을 못 찾았어.' }; ask(`동료에게 물어본 "${x.q.slice(0, 120)}"에 온 답을 읽고 핵심만 정리해 줘`); return { ok: true }; }));
  on('peers:letGo', () => { peers.leaving.letGo(); return { ok: true }; });
  on('peers:open', (p) => { show({ what: ['peer', 'sent', 'got'].includes(p?.what) ? p.what : '', id: text(p?.id, 64) }); return { ok: true }; }); // 대화창의 모두 찾기에서 그 사람이나 그 질문으로 바로 간다
}
module.exports = { registerPeersIpc };
