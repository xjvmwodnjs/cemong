'use strict';
// 뒤에서 하는 웹(index.js)과 로그인 대신 해 주기(logins/)를 앱의 부품(설정, 먹이기, 말풍선, 대화창)에 잇는다. main.js는 createWebApp 하나만 부른다.
const path = require('node:path');
const { createWeb } = require('./index');
const { addresses, hostOf, teamPlaces } = require('./rules');
const { createLoginApp, registerLoginIpc } = require('../logins/setup');
const { note } = require('../trace');

function createWebApp({ dir, store, getConfig, desktop, electron, feeder, windows, mask, say, notify = say, hush = () => {}, bubble = { kind: () => '' }, isLocked = () => false, active = true, downloads, create = createWeb }) {
  const looking = () => { const w = windows.get('chat'); return Boolean(w && !w.isDestroyed() && w.isVisible() && w.isFocused()); };
  // 이 대화에서 사용자가 직접 말한 적 있는 곳인가. 남의 글에서 온 주소를 사용자가 시킨 것으로 보지 않으려고 사용자의 말만 본다
  function saidBefore(host) { return Boolean(host) && store.chat.list({ session: 'main', limit: 60 }).some((m) => m.role === 'user' && addresses(m.content).some((u) => hostOf(u) === host)); }
  const hosts = () => [...(getConfig().computer?.urlHosts || []), ...teamPlaces().places.map((p) => new URL(p.url).hostname)];
  const login = createLoginApp({ file: path.join(dir, 'logins.bin'), safe: electron.safeStorage || { isEncryptionAvailable: () => false }, kv: store.kv, getConfig, isLocked, hosts, windows, say, web: () => web, onChange: () => windows.send('data:changed', { kind: 'logins' }) });
  const web = create({
    dir: path.join(dir, 'web'), kv: store.kv, getConfig, mask, screen: electron.screen, electron, downloads, tuck: desktop.tuck, addFile: (file, options) => feeder.addFile(file, options), saidBefore,
    onPrivate: () => notify({ kind: 'notice', event: 'news', text: '사적인 내용 같아 읽지 않았어. 파일은 다운로드 폴더에 있어.' }, true),
    here: () => desktop.readAddress().catch(() => ''), log: note,
    logins: login.logins, asking: login.desk.waiting, onHand: login.onHand,
    onState(view) { windows.send('web:state', view); if (!view.need && bubble.kind() === 'web') hush(); if (login.desk.waiting() && !view.need && !view.running) login.desk.close(); },
    // 대화창이 안 보이면 캐릭터가 대신 묻는다
    onNeed(need) { if (!looking() && !login.desk.waiting()) say({ kind: 'web', event: 'news', text: need.pin ? '기억해 둔 로그인을 쓰려면 PIN이 필요해.' : need.why === 'login' ? '웹에서 로그인할 차례야. 어떻게 할까?' : '웹에서 직접 확인할 일이 있어. 창을 볼래?', ttlMs: 5 * 60000, actions: need.offer ? [{ id: 'login_use', label: '응, 들어가 줘' }, { id: 'login_now', label: '다른 계정으로' }] : need.can ? [{ id: 'login_now', label: need.pin ? 'PIN 적기' : '여기서 로그인' }, { id: 'web_show', label: '창에서 직접' }] : [{ id: 'web_show', label: '보기' }, { id: 'web_stop', label: '그만하기' }] }); }
  });
  if (!active) Object.assign(web, { open: async () => { throw Object.assign(new Error('맛보기에서는 웹을 열지 않아.'), { friendly: true }); }, ahead: async () => null });
  const wipe = web.wipe;
  let quitting = false; let finished = false;
  return Object.assign(web, { logins: login, kit: login.kit, async wipe() { try { login.clear(); } finally { await wipe?.(); } },
    finishQuit(event, app) {
      if (finished) return false;
      event.preventDefault();
      if (!quitting) {
        quitting = true;
        void Promise.resolve().then(() => web.close()).catch(() => {}).finally(() => { finished = true; app.quit(); });
      }
      return true;
    }, settingsChanged() { login.tidy(); void web.stop(); } });
}

// 사람이 창에서 할 일을 마쳤다. 기다리던 일이면 저절로 이어지고, 아니면 대화로 이어 달라고 한다
async function goOn(web, ask) { const r = await web.resume(); if (r.ok && !r.going) ask('창에서 내가 할 일은 했어. 이어서 해 줘.'); return r; }

const s = (v, n = 200) => String(v ?? '').slice(0, n);
// 상태 줄과 설정이 쓰는 길. 주소를 열거나 누르라는 말은 화면에서 받지 않는다. 그것은 대화로만 시킨다
function registerWebIpc(on, { web, ask }) {
  registerLoginIpc(on, () => web.logins);
  on('web:state', () => ({ ok: true, item: web.view() }));
  on('web:show', () => web.show());
  on('web:hide', () => web.hide());
  on('web:stop', () => web.stop());
  on('web:resume', () => goOn(web, ask));
  on('web:list', () => ({ ok: true, routes: web.routes.list(), places: web.places(), team: web.teamPlaces().map((p) => p.name) }));
  on('web:forget', (p) => { if (p.place) web.forgetPlace(s(p.place, 2000)); else web.routes.remove(s(p.id, 40)); return { ok: true }; });
  on('web:test', async (p) => { try { return await web.test(s(p.url, 2000).trim()); } catch (e) { return { ok: false, error: e.friendly || e.refused ? e.message : '브라우저를 켜지 못했어.' }; } });
}
module.exports = { createWebApp, registerWebIpc, goOn };
