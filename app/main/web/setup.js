'use strict';
// 뒤에서 하는 웹(index.js)을 앱의 부품(설정, 먹이기, 말풍선, 대화창)에 잇는다. main.js는 createWebApp 하나만 부른다.
const path = require('node:path');
const { createWeb } = require('./index');
const { addresses, hostOf } = require('./rules');
const { note } = require('../trace');

function createWebApp({ dir, store, getConfig, desktop, electron, feeder, windows, mask, say, hush = () => {}, bubble = { kind: () => '' }, active = true, downloads, create = createWeb }) {
  const looking = () => { const w = windows.get('chat'); return Boolean(w && !w.isDestroyed() && w.isVisible() && w.isFocused()); };
  // 이 대화에서 사용자가 직접 말한 적 있는 곳인가. 남의 글에서 온 주소를 사용자가 시킨 것으로 보지 않으려고 사용자의 말만 본다
  function saidBefore(host) { return Boolean(host) && store.chat.list({ session: 'main', limit: 60 }).some((m) => m.role === 'user' && addresses(m.content).some((u) => hostOf(u) === host)); }
  const web = create({
    dir: path.join(dir, 'web'), kv: store.kv, getConfig, mask, screen: electron.screen, electron, downloads, tuck: desktop.tuck, addFile: (file) => feeder.addFile(file), saidBefore,
    here: () => desktop.readAddress().catch(() => ''), log: note,
    onState(view) { windows.send('web:state', view); if (!view.need && bubble.kind() === 'web') hush(); },
    // 대화창이 안 보이면 캐릭터가 대신 묻는다
    onNeed(need) { if (!looking()) say({ kind: 'web', event: 'news', text: need.text, ttlMs: 5 * 60000, actions: [{ id: 'web_show', label: '보기' }, { id: 'web_stop', label: '그만하기' }] }); }
  });
  if (!active) Object.assign(web, { open: async () => { throw Object.assign(new Error('맛보기에서는 웹을 열지 않아.'), { friendly: true }); }, ahead: async () => null });
  return web;
}

// 사람이 창에서 할 일을 마쳤다. 기다리던 일이면 저절로 이어지고, 아니면 대화로 이어 달라고 한다
async function goOn(web, ask) { const r = await web.resume(); if (r.ok && !r.going) ask('창에서 내가 할 일은 했어. 이어서 해 줘.'); return r; }

const s = (v, n = 200) => String(v ?? '').slice(0, n);
// 상태 줄과 설정이 쓰는 길. 주소를 열거나 누르라는 말은 화면에서 받지 않는다. 그것은 대화로만 시킨다
function registerWebIpc(on, { web, ask }) {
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
