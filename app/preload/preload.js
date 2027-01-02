'use strict';
// 화면이 쓸 수 있는 기능의 전부. 여기 없는 것은 화면에서 할 수 없다.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (channel, payload) => ipcRenderer.invoke(channel, payload).catch(() => ({ ok: false, error: '앗, 잠깐 엉켰어. 다시 해볼까?' }));
// 복사한 글은 사람이 방금 누르거나 친 직후에만 읽는다. 화면이 스스로 읽어 갈 수 없다.
const pressed = () => globalThis.navigator?.userActivation?.isActive === true;
let lent = 0; // 고른 글을 찾다가 없으면 복사한 글로 넘어간다. 찾는 동안 시간이 흘러도 그 한 번은 방금 누른 것으로 친다
const EVENTS = new Set(['pet:state', 'pet:layout', 'pet:look', 'chat:event', 'web:state', 'papers:state', 'login:again', 'settings:changed', 'data:changed', 'chat:prefill', 'chat:tidy',
  'focus:changed', 'care:changed', 'quick:open', 'features:show', 'ledger:show', 'peers:show', 'settings:show', 'tour:start', 'update:showNews']);

contextBridge.exposeInMainWorld('cemong', {
  pet: {
    ready: () => call('pet:ready'), setHitRegions: (r) => call('pet:regions', r), dragStart: () => call('pet:dragStart'), dragEnd: (how) => call('pet:dragEnd', how),
    chat: () => call('pet:chat'), menu: () => call('pet:menu'), bubbleAction: (id) => call('pet:bubbleAction', id), dragHover: (on) => call('pet:dragHover', on)
  },
  chat: {
    send: (p) => call('chat:send', p), stop: () => call('chat:stop'), history: (s, word) => call('chat:history', word ? { session: s, word } : s), resume: () => call('chat:resume'),
    clear: (s) => call('chat:clear', s), typing: (on) => call('chat:typing', on), prepare: () => call('chat:prepare'), suggest: () => call('chat:suggest')
  },
  today: { get: () => call('today:get') },
  past: {
    list: (p) => call('past:list', p), open: (id) => call('past:open', id),
    remove: (id) => call('past:remove', id), removeAll: () => call('past:removeAll')
  },
  find: { all: (p) => call('find:all', p) },
  focus: { start: (p) => call('focus:start', p), stop: () => call('focus:stop'), get: () => call('focus:get') },
  care: { get: () => call('care:get'), pat: () => call('care:pat') },
  quick: {
    open: () => call('quick:open'), close: () => call('quick:close'), resize: (height) => call('quick:resize', height),
    picked: () => (pressed() ? (lent = Date.now(), call('pick:text')) : Promise.resolve({ ok: false, error: '버튼을 직접 눌러야 고른 글을 읽을 수 있어.' })),
    clipboard: () => { const ok = pressed() || Date.now() - lent < 12000; lent = 0; return ok ? call('quick:clipboard') : Promise.resolve({ ok: false, error: '버튼을 직접 눌러야 복사한 글을 읽을 수 있어.' }); }
  },
  screen: { front: () => call('screen:front'), check: () => call('screen:check') },
  learned: { list: () => call('learned:list'), draft: (id) => call('learned:draft', id), save: (p) => call('learned:save', p), remove: (name) => call('learned:remove', name), copy: (name) => call('learned:copy', name) },
  undo: { run: (id) => call('undo:run', id) },
  tune: { peek: (text) => call('tune:peek', text), apply: (text) => call('tune:apply', text) },
  wardrobe: { get: () => call('wardrobe:get'), wear: (id) => call('wardrobe:wear', id) },
  postcard: { art: (p) => call('postcard:art', p), copy: (url) => call('postcard:copy', url), save: (url) => call('postcard:save', url) },
  approval: { respond: (id, decision) => call('approval:respond', { id, decision }) },
  feed: {
    addText: (p) => call('feed:addText', p),
    addFiles: (files) => call('feed:addFiles', Array.from(files || []).slice(0, 20).map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    // 화면을 캡처해 붙여넣은 그림. 진짜 파일이면 addFiles로 읽으라고 알려 준다.
    addPicture: (file, bytes) => (webUtils.getPathForFile(file) ? Promise.resolve({ ok: false, onDisk: true }) : call('feed:addPicture', { bytes: bytes instanceof ArrayBuffer && bytes.byteLength <= 30 * 1024 * 1024 ? new Uint8Array(bytes) : null })),
    list: (p) => call('feed:list', p), get: (id) => call('feed:get', id), glance: (id) => call('feed:glance', id), practice: () => call('feed:practice'), remove: (id) => call('feed:remove', id)
  },
  todo: { list: (p) => call('todo:list', p), add: (p) => call('todo:add', p), read: (p) => call('todo:read', p), update: (id, patch) => call('todo:update', { id, patch }), remove: (id) => call('todo:remove', id) },
  memory: { list: () => call('memory:list'), add: (p) => call('memory:add', p), update: (id, text) => call('memory:update', { id, text }), remove: (id) => call('memory:remove', id) },
  team: {
    status: () => call('team:status'), list: (f) => call('team:list', f), overview: () => call('team:overview'), draft: (p) => call('team:draft', p),
    preview: (i) => call('team:preview', i), share: (i) => call('team:share', i), update: (id, patch) => call('team:update', { id, patch }),
    withdraw: (id) => call('team:withdraw', id), weekly: (p) => call('team:weekly', p)
  },
  entry: { // 들어올 수 있는 사람(docs/LOGIN.md). list부터는 관리자만
    view: (fresh) => call('entry:view', { fresh: fresh === true }), login: () => call('entry:login'), logout: () => call('entry:logout'), ask: (word) => call('entry:ask', { word }), code: (code) => call('entry:code', { code }), suggest: (units) => call('entry:suggest', { units }),
    list: () => call('entry:list'), answer: (id, yes) => call('entry:answer', { id, yes: yes === true }), add: (text) => call('entry:add', { text }), drop: (id) => call('entry:drop', { id })
  },
  org: { // 조직별로 나눠 보기(docs/ORG.md)
    view: (fresh) => call('org:view', { fresh: fresh === true }), ask: (p) => call('org:ask', p), cancel: (id) => call('org:cancel', { id }), asks: () => call('org:asks'), answer: (id, yes) => call('org:answer', { id, yes: yes === true }),
    people: () => call('org:people'), remove: (id) => call('org:remove', { id }), units: (units) => call('org:units', { units }), move: (id, to) => call('org:move', { id, to }), place: (id) => call('org:place', { id })
  },
  lead: { // 초대, 관리자, 넘기기(docs/ORG.md 5, 6절)
    peek: (code) => call('lead:peek', { id: code }), join: (p) => call('lead:join', p), codes: () => call('lead:codes'), code: (p) => call('lead:code', p), uncode: (id) => call('lead:uncode', { id }),
    place: (p) => call('lead:place', p), next: (p) => call('lead:next', p), admins: () => call('lead:admins'), admin: (p) => call('lead:admin', p), unadmin: (id) => call('lead:unadmin', { id }), handover: (p) => call('lead:handover', p),
    state: () => call('lead:state'), check: (id, yes) => call('lead:check', { id, yes: yes === true }), log: () => call('lead:log'), keys: () => call('lead:keys'), key: (p) => call('lead:key', p), unkey: (id) => call('lead:unkey', { id })
  },
  ledger: {
    status: () => call('ledger:status'), sync: () => call('ledger:sync'), info: () => call('ledger:info'), people: () => call('ledger:people'), setInfo: (p) => call('ledger:setInfo', p),
    projects: (f) => call('ledger:projects', f), open: (id) => call('ledger:open', id), search: (f) => call('ledger:search', f),
    addProject: (p) => call('ledger:addProject', p), setProject: (id, patch) => call('ledger:setProject', { id, patch }), mergeProject: (id, into) => call('ledger:mergeProject', { id, into }),
    hideProject: (id) => call('ledger:hideProject', id), follow: (id, on) => call('ledger:follow', { id, on }), seen: (id) => call('ledger:seen', id),
    preview: (p) => call('ledger:preview', p), add: (items) => call('ledger:add', items), set: (id, patch) => call('ledger:set', { id, patch }), rewrite: (id, patch) => call('ledger:rewrite', { id, patch }),
    erase: (id) => call('ledger:erase', id), report: (id) => call('ledger:report', id), thank: (id) => call('ledger:thank', id), showAgain: (id) => call('ledger:showAgain', id),
    complete: (part) => call('ledger:complete', part), parse: (line) => call('ledger:parse', line), addLine: (line) => call('ledger:addLine', line),
    basket: () => call('ledger:basket'), take: (items) => call('ledger:take', items), skip: (ids) => call('ledger:skip', ids), distill: (p) => call('ledger:distill', p),
    brief: (id) => call('ledger:brief', id), weekly: (p) => call('ledger:weekly', p), exportFile: (p) => call('ledger:export', p),
    mine: () => call('ledger:mine'), eraseMine: () => call('ledger:eraseMine'), show: (at) => call('ledger:reveal', at)
  },
  peers: {
    status: () => call('peers:status'), all: (p) => call('peers:all', p), prepare: (p) => call('peers:prepare', p), ask: (p) => call('peers:ask', p), seen: (id) => call('peers:seen', { id }), forget: (id) => call('peers:forget', id),
    suggest: (id) => call('peers:suggest', id), answer: (p) => call('peers:answer', p), decline: (id) => call('peers:decline', id),
    setRole: (p) => call('peers:setRole', p), putNote: (p) => call('peers:putNote', p), dropNote: (id) => call('peers:dropNote', id), preview: (p) => call('peers:preview', p), putTopic: (p) => call('peers:putTopic', p), dropTopic: (id) => call('peers:dropTopic', id),
    look: (p) => call('peers:look', p), peek: (p) => call('peers:peek', p), paper: (p) => call('peers:paper', p), hush: (p) => call('peers:hush', p),
    accept: (id, number) => call('peers:accept', { id, number }), takeOver: () => call('peers:takeOver'), letGo: () => call('peers:letGo'), trial: () => call('peers:trial'), digest: (id) => call('peers:digest', id), open: (at) => call('peers:open', at)
  },
  crm: {
    status: () => call('crm:status'), list: () => call('crm:list'), view: (key) => call('crm:view', { key }), edit: (key, values) => call('crm:edit', { key, values }),
    send: (p) => call('crm:send', p), byHand: (p) => call('crm:byHand', p), add: (p) => call('crm:add', p), link: (kind, id) => call('crm:link', { kind, id }),
    later: (key) => call('crm:later', { key }), skip: (key) => call('crm:skip', { key }), back: (key) => call('crm:back', { key }),
    quiet: (on) => call('crm:quiet', { on }), open: (key) => call('crm:open', { key }), type: (text) => call('crm:type', { text })
  },
  web: { state: () => call('web:state'), show: () => call('web:show'), hide: () => call('web:hide'), resume: () => call('web:resume'), stop: () => call('web:stop'), list: () => call('web:list'), forget: (p) => call('web:forget', p), test: (url) => call('web:test', { url }) },
  papers: { state: () => call('papers:state'), view: () => call('papers:view'), show: () => call('papers:show'), save: (sure) => call('papers:save', { sure: sure === true }), launch: () => call('papers:launch'), reveal: () => call('papers:reveal'), close: () => call('papers:close') }, // 뒤에서 쓰는 문서(docs/PAPERS.md)
  login: { // 로그인 기억하기(docs/LOGIN.md). info와 send는 적는 창에서만 받아 준다
    info: () => call('login:info'), send: (p) => call('login:send', p), cancel: () => call('login:cancel'), list: () => call('login:list'),
    now: () => call('login:now'), use: () => call('login:use'), keep: (p) => call('login:keep', p), pin: (what) => call('login:pin', { what }), remove: (id) => call('login:remove', { id }), leave: (id, origin) => call('login:leave', { id, origin })
  },
  folder: { status: () => call('folder:status'), pick: () => call('folder:pick'), close: () => call('folder:close'), ask: () => call('folder:ask'), openCode: () => call('folder:openCode') },
  update: { status: () => call('update:status'), check: () => call('update:check'), now: () => call('update:now'),
    news: (opts) => call('update:news', opts), newsSeen: (ids) => call('update:newsSeen', ids), tryNote: (text) => call('update:tryNote', text) },
  features: {
    list: () => call('features:list'), setEnabled: (id, value) => call('features:setEnabled', { id, value }),
    cards: () => call('features:cards'), news: () => call('features:news'), seen: (id) => call('features:seen', id),
    press: (p) => call('features:press', p)
  },
  sight: { status: () => call('sight:status'), test: () => call('sight:test') },
  fit: { status: () => call('fit:status'), measure: () => call('fit:measure') },
  models: { list: (force) => call('models:list', force), use: (id) => call('models:use', id) },
  opencode: { inspect: () => call('opencode:inspect'), models: () => call('opencode:models'), stats: () => call('opencode:stats'), pick: () => call('opencode:pick'),
    find: () => call('opencode:find'), connect: (model) => call('opencode:connect', model), login: () => call('opencode:login') },
  guide: { seen: (id) => call('guide:seen', id) },
  settings: {
    get: () => call('settings:get'), set: (p) => call('settings:set', p), setApiKey: (k) => call('settings:setApiKey', k),
    testLlm: () => call('settings:testLlm'), pickFolder: (p) => call('settings:pickFolder', p), policy: () => call('settings:policy'), defaults: () => call('settings:defaults')
  },
  connections: {
    list: () => call('connections:list'),
    setEnabled: (id, value) => call('connections:setEnabled', { id, value }),
    setSecret: (id, value, name) => call('connections:setSecret', { id, value, name }),
    test: (id) => call('connections:test', id), openFile: () => call('connections:openFile'),
    reload: () => call('connections:reload'), syncList: () => call('connections:syncList'), setSync: (id, value) => call('connections:setSync', { id, value }),
    login: (id, confirm) => call('connections:login', confirm === undefined ? id : { id, confirm }),
    logout: (id) => call('connections:logout', id)
  },
  app: {
    open: (n) => call('app:open', n), openSettings: (id, word) => call('app:openSettings', { id, word }), warm: (n) => call('app:warm', n), info: () => call('app:info'), exportData: () => call('app:exportData'),
    wipeData: () => call('app:wipeData'), close: () => call('app:close'), copy: (t) => call('app:copy', t),
    diagnose: () => call('app:diagnose'), openLogs: () => call('app:openLogs')
  },
  on(channel, cb) {
    if (!EVENTS.has(channel) || typeof cb !== 'function') return () => {};
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  }
});
