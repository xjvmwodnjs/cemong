'use strict';
/* 아이디와 비밀번호를 받는 작은 창. 대화창과 따로 두어 대화 기록, AI, 화면 읽기에 닿지 않게 한다. 화면 캡처에도 찍히지 않는다.
   두 가지로 열린다: 지금 로그인해야 하는 페이지가 있을 때(now), 미리 기억해 두거나 고칠 때(keep). */
const text = (v, n) => (typeof v === 'string' && v.length <= n && !/[\0\r\n]/.test(v) ? v : '');

function createDesk({ windows, logins, give }) {
  let ask = null; // { mode, origin, ... } 지금 창이 묻고 있는 것
  const win = () => { const w = windows.get('login'); return w && !w.isDestroyed() ? w : null; };
  const mine = (sender) => Boolean(ask && sender && win()?.webContents === sender); // 이 창에서 온 것만 받는다
  function open(given) {
    ask = { mode: 'keep', origin: '', id: '', kind: 'site', ...given };
    const had = win(); const w = windows.openPage('login');
    w.setContentProtection?.(true);
    if (had) w.webContents.send('login:again'); else w.once('closed', () => { ask = null; });
    return { ok: true };
  }
  function close() { ask = null; win()?.close(); return { ok: true }; }
  function info(sender) {
    if (!mine(sender)) return { ok: false };
    const { mode, origin, id, kind, why = '' } = ask; const list = logins.list(); const had = list.find((e) => e.id === id) || null;
    return { ok: true, item: { mode, why, origin, host: origin ? new URL(origin).host : '', plain: origin.startsWith('http:'), strange: Boolean(origin) && !logins.ours(origin), kind: had?.kind || kind, had: had && { id: had.id, name: had.name, user: had.user, at: had.at },
      others: mode === 'now' ? list.filter((e) => e.id !== id && !e.wrong && !e.at.includes(origin)).slice(0, 4).map((e) => ({ id: e.id, name: e.name, user: e.user })) : [], canKeep: logins.canKeep(), have: list.map((e) => e.kind) } };
  }
  // { use } 기억해 둔 것으로, 또는 { user, password, keep, kind, origin }
  async function send(p, sender) {
    if (!mine(sender)) return { ok: false, error: '이 창에서는 받을 수 없어.' };
    const at = ask; const user = text(p.user, 200).trim(); const password = text(p.password, 500); const kind = ['company', 'portal', 'site'].includes(p.kind) ? p.kind : 'site';
    try {
      if (at.mode === 'now') {
        if (!p.use && ((!user && !at.id) || !password)) return { ok: false, error: '아이디와 비밀번호를 모두 적어 줘.' };
        const r = await give(p.use ? { use: text(p.use, 40) } : { user, password, keep: p.keep === true && logins.canKeep(), kind, id: at.id }, at.origin);
        if (r.ok && !r.note && ask === at) close(); // 덧붙일 말이 있으면 창에서 보여 준다
        return r;
      }
      let origin = at.origin; const typed = text(p.origin, 2000).trim();
      if (typed) { try { origin = new URL(/^https?:\/\//i.test(typed) ? typed : `https:${'//'}${typed}`).origin; } catch { return { ok: false, error: '주소를 다시 확인해 줘.' }; } }
      const e = logins.save({ id: at.id, kind, user, password, origin }); close();
      at.saved?.(e); return { ok: true, item: { name: e.name } };
    } catch (e) { return { ok: false, error: e.friendly ? e.message : '기억해 두지 못했어. 다시 해 볼래?' }; }
  }
  return { open, close, info, send, cancel: (sender) => (mine(sender) ? close() : { ok: false }), busy: () => Boolean(ask && win()), waiting: () => ask?.mode === 'now' && Boolean(win()) };
}
module.exports = { createDesk };
