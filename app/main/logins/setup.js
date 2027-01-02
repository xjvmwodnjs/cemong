'use strict';
// 로그인 대신 해 주기를 앱에 잇는다: 잠가 둔 파일, 적는 작은 창, 대화로 바로 하는 말, 화면이 부르는 길. web/setup.js가 부른다.
const { createLogins } = require('./index');
const { createDesk } = require('./desk');
const { createLoginKit } = require('./kit');

const s = (v, n = 200) => String(v ?? '').slice(0, n);
// web()은 나중에 만들어지는 뒤에서 하는 웹. isLocked: 회사 정책이 이 칸을 정했는가
function createLoginApp({ file, safe, kv, getConfig, isLocked, hosts, windows, say, web, onChange }) {
  const logins = createLogins({ file, safe, getConfig, hosts });
  const desk = createDesk({ windows, logins, give: async (v, origin) => { const r = await web().give(v, origin); onChange(); return r; } });
  const openSettings = () => windows.openWith('settings', 'settings:show', { id: 'web', word: '로그인' });
  const tidy = () => { if (isLocked('web.logins') && !logins.on()) { logins.clear(); desk.close(); } }; // 회사가 막으면 전에 기억한 것도 지운다
  // 지금 기다리고 있는 로그인을 적는 창으로 받는다
  function now() {
    const n = web().needs(); if (!n || n.why !== 'login') return { ok: false, error: '지금 기다리는 로그인이 없어.' };
    if (!n.can) return { ok: false, error: '이 로그인은 창에서 직접 해야 해. "보기"를 눌러 줘.' };
    if (n.pin && logins.locked()) return desk.open({ mode: 'pin', origin: n.origin, saved: onChange });
    return desk.open({ mode: 'now', origin: n.origin, id: n.old ? n.login : '', kind: logins.guess(n.origin), why: n.old ? n.text : '' });
  }
  async function use() { const n = web().needs(); if (!n?.offer) return { ok: false, error: '지금 기다리는 로그인이 없어.' }; if (logins.locked()) return desk.open({ mode: 'pin', origin: n.origin, use: n.offer.id, saved: onChange }); const r = await web().give({ use: n.offer.id }, n.origin); onChange(); return r; }
  function keep(p = {}) {
    if (!logins.canKeep()) return { ok: false, error: logins.on() ? '이 PC에서는 잠가서 보관할 수가 없어.' : '로그인 기억하기가 꺼져 있어.' };
    const e = logins.list().find((x) => x.id === p.id); const origin = s(p.origin, 2000); const kind = e?.kind || (['company', 'portal', 'site'].includes(p.kind) ? p.kind : origin ? logins.guess(origin) : 'company');
    return desk.open({ mode: 'keep', id: e?.id || '', kind, origin, saved: onChange });
  }
  // PIN을 걸거나 바꾸거나 끄는 창. 적는 것은 그 창에서만 받는다
  function pin(what) {
    if (!logins.canKeep()) return { ok: false, error: logins.on() ? '이 PC에서는 잠가서 보관할 수가 없어.' : '로그인 기억하기가 꺼져 있어.' };
    return desk.open({ mode: !logins.pin.on() ? 'pinset' : what === 'off' ? 'pinoff' : 'pinchange', saved: onChange });
  }
  // 사람이 창에서 직접 로그인했다. 다음부터 대신 할지 그 사이트마다 한 번만 물어본다
  function onHand(origin) {
    const asked = kv.get('logins:asked', []); if (!logins.canKeep() || asked.includes(origin)) return;
    kv.set('logins:asked', [origin, ...asked].slice(0, 200));
    say({ kind: 'web', event: 'news', text: `다음부터 ${new URL(origin).host} 로그인은 내가 할까? 한 번만 적어 주면 보안 처리해서 이 PC에만 기억해 둘게.`, ttlMs: 3 * 60000, actions: [{ id: `login_keep:${origin}`, label: '기억해 줘' }, { id: 'login_no', label: '괜찮아' }] });
  }
  tidy();
  return { logins, desk, kit: createLoginKit({ logins, desk, now, openSettings, pin }), now, use, keep, pin, tidy, onHand, changed: onChange, clear() { desk.close(); logins.clear(); kv.set('logins:asked', []); } };
}

// 적는 창이 부르는 길은 그 창에서 온 것만 받는다(desk.js가 본다). 나머지는 창을 띄우거나 지우는 일뿐이고, 비밀번호는 어느 답에도 없다
function registerLoginIpc(on, app) {
  on('login:info', (_p, e) => app().desk.info(e.sender));
  on('login:send', (p, e) => app().desk.send(p, e.sender));
  on('login:cancel', (_p, e) => app().desk.cancel(e.sender));
  on('login:list', () => ({ ok: true, on: app().logins.on(), canKeep: app().logins.canKeep(), pin: app().logins.canKeep() && app().logins.pin.on(), items: app().logins.list() }));
  on('login:now', () => app().now());
  on('login:use', () => app().use());
  on('login:keep', (p) => app().keep({ id: s(p.id, 40), kind: s(p.kind, 20) }));
  on('login:pin', (p) => app().pin(s(p.what, 10)));
  on('login:remove', (p) => { app().logins.remove(s(p.id, 40)); app().changed(); return { ok: true }; });
  on('login:leave', (p) => { app().logins.leave(s(p.id, 40), s(p.origin, 2000)); app().changed(); return { ok: true }; });
}
module.exports = { createLoginApp, registerLoginIpc };
