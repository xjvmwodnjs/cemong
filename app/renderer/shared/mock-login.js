/* 브라우저 미리보기용 모의 API: 로그인 기억하기. 적는 창은 ?login=now|old|keep|change|strange|pin|pinset|pinchange|pinoff 로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (root.cemong && root.cemong.login) return;
  if (root.cemong && !root.CEmongMock) return;
  const want = new URLSearchParams(root.location.search).get('login') || 'now';
  let items = [{ id: 'l1', kind: 'company', name: '사내 계정', user: 'ho••••••', at: ['https://sso.example.internal', 'https://mail.example.internal'], usedAt: new Date().toISOString(), wrong: want === 'old' }, { id: 'l2', kind: 'portal', name: '사내 포털', user: 'ho••••', at: ['https://portal.example.internal'], usedAt: '', wrong: true }, { id: 'l3', kind: 'site', name: 'room.example.internal', user: 'te••••', at: ['https://room.example.internal'], usedAt: '', wrong: false }];
  const base = { mode: 'now', why: '', origin: 'https://portal.example.internal', host: 'portal.example.internal', plain: false, strange: false, kind: 'portal', had: null, others: [], canKeep: true, have: [] };
  const faces = { now: {}, old: { why: '기억해 둔 사내 포털 로그인으로 portal.example.internal에 들어가지지 않았어.', had: items[1] }, others: { others: [items[0]] }, keep: { mode: 'keep', origin: '', host: '', kind: 'company' }, change: { mode: 'keep', origin: '', host: '', had: items[0], kind: 'company' },
    strange: { origin: 'http://site.test', host: 'site.test', plain: true, strange: true, kind: 'site' }, nokeep: { canKeep: false }, pin: { mode: 'pin' }, pinset: { mode: 'pinset', origin: '', host: '' }, pinchange: { mode: 'pinchange', origin: '', host: '' }, pinoff: { mode: 'pinoff', origin: '', host: '' } };
  const api = {
    info: async () => ({ ok: true, item: { ...base, ...(faces[want] || {}) } }),
    send: (p) => new Promise((done) => setTimeout(() => done(p.password === 'wrong' ? { ok: false, error: '들어가지지 않았어. 아이디와 비밀번호를 다시 봐 줘. 여러 번 틀리면 계정이 잠길 수 있어.' } : { ok: true }), 500)),
    cancel: async () => ({ ok: true }), now: async () => ({ ok: true }), use: async () => ({ ok: true }), keep: async () => ({ ok: true }), pin: async () => ({ ok: true }),
    list: async () => ({ ok: true, on: true, canKeep: true, pin: want === 'pin', items: items }), remove: async (id) => { items = items.filter((x) => x.id !== id); return { ok: true }; },
    leave: async (id, origin) => { items = items.map((x) => (x.id === id ? { ...x, at: x.at.filter((o) => o !== origin) } : x)); return { ok: true }; }
  };
  if (root.cemong) root.cemong.login = api; else root.cemong = { login: api };
})(typeof window !== 'undefined' ? window : globalThis);
