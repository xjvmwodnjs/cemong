'use strict';
// 말풍선 단추를 눌렀을 때 할 일. 단추의 id는 '이름:값' 꼴이다(proactive/scheduler.js, care/cozy.js, features/host.js가 만든다).
const path = require('node:path');
const { splitAsk } = require('./proactive/askFeeds');
const { goOn } = require('./web/setup');
const { glance } = require('./ingest/glance');

function createBubblePress({ store, bus, say, lines, windows, ask, cozy, undo, features, shell, getConfig, showLedger, showPeers, peers, crm, web, updateNow = async () => ({}) }) {
  const kinds = {
    open_chat: () => windows.openPage('chat'),
    open_settings: () => windows.openPage('settings'),
    open_team: () => windows.openPage('team'),
    ask: (value) => ask(value),
    ask_feed(value) { const [ids, text] = splitAsk(value); ask(text, ids.map((i) => store.feeds.get(i)).filter(Boolean).map((f) => ({ id: f.id, title: f.title }))); },
    feed_todos(value) { // 막 먹인 자료에서 보인 할 일을 한 번에 담는다
      const feed = store.feeds.get(value); if (!feed) return;
      const { result, undo: back } = undo.during(() => glance(feed, { have: store.todos.list({}) }).todos.map((t) => store.todos.add({ title: t.title, due: t.due, customer: t.customer, feedId: feed.id })));
      if (result.length) say({ event: 'action_completed_verified', text: lines.took(result.length), ttlMs: 8000, actions: back ? [{ id: `undo:${back}`, label: '되돌리기' }] : [] });
      bus.emit('data', { kind: 'todo' });
    },
    todo_done(value) {
      const { result, undo: back } = undo.during(() => store.todos.update(value, { status: 'done' }));
      if (result) say({ event: 'action_completed_verified', text: lines.todo(), ttlMs: 6000, actions: back ? [{ id: `undo:${back}`, label: '되돌리기' }] : [] });
      bus.emit('data', { kind: 'todo' });
    },
    todo_later(value) { store.todos.update(value, { due: new Date(Date.now() + 600000).toISOString(), remindedAt: null }); say({ text: lines.later(), ttlMs: 4000 }); },
    open_record: (value) => showLedger({ record: value }),
    open_org: () => showLedger({ org: true }),
    open_manage: () => showLedger({ manage: true }),
    open_crm: (value) => showLedger({ crm: true, key: value }), // 업무 시스템에 올릴 것(crm/setup.js)
    async crm_ok(value) { const r = await crm?.press(value); if (r && !r.ok) showLedger({ crm: true, key: r.show }); },
    crm_later: (value) => void crm?.later(value),
    async web_show() { const why = web.view().need?.why; const r = await web.show(); if (!r.ok) say({ text: r.error, ttlMs: 8000 }); else if (why !== 'login') say({ kind: 'web', text: '창에서 보고, 다 했으면 눌러 줘.', ttlMs: 10 * 60000, actions: [{ id: 'web_done', label: '다 했어, 이어서' }] }); }, // 뒤에서 하던 페이지를 그대로 꺼낸다(web/setup.js)
    web_done: () => void goOn(web, ask), web_stop: () => void web.stop(),
    login_now() { const r = web.logins.now(); if (!r.ok) say({ text: r.error, ttlMs: 8000 }); }, async login_use() { const r = await web.logins.use(); if (!r.ok) say({ text: r.error, ttlMs: 8000 }); }, // 기다리던 로그인(logins/setup.js)
    login_keep: (origin) => void web.logins.keep({ origin }),
    open_peers: (value) => { const [what, id = ''] = value.split(':'); showPeers({ what, id }); },
    peer_paper: (value) => peers?.press(value), // 이 자료를 동료에게 보여도 되는지 물은 말풍선(peers/offer.js)
    feat: (value) => void features.bubble(value),
    feat_show: (value) => features.open(value),
    async update_now() { say({ text: '옷 갈아입고 올게! 잠깐만 기다려 줘.', ttlMs: 60000 }); const r = await updateNow(); if (r?.error) say({ event: 'task_failed', text: r.error, ttlMs: 12000 }); },
    open_update: () => shell.openPath(path.join(getConfig().team.dir, 'releases'))
  };
  return (id) => {
    const [kind, ...rest] = String(id).split(':'); const value = rest.join(':');
    if (!cozy.press(kind, value) && Object.hasOwn(kinds, kind)) kinds[kind](value);
  };
}
module.exports = { createBubblePress };
