'use strict';
// 화면 ↔ 메인 연결. 모든 응답은 {ok, ...} 모양이고, 실패해도 예외 대신 친근한 문장을 돌려준다.
const { buildOverview, buildWeeklyMarkdown } = require('./team/report');
const { ACCELERATORS } = require('./shortcuts');
const { registerLedgerIpc } = require('./ledger/ipc');
const { registerPeersIpc } = require('./peers/ipc');
const { registerCrmIpc } = require('./crm/ipc');
const { registerWebIpc } = require('./web/setup');
const { registerUpdateIpc } = require('./update/setup');
const { registerReleaseNewsIpc } = require('./update/news');
const { asksForNews } = require('../renderer/shared/release-news');
const { registerCozyIpc } = require('./care/ipc');
const { registerFolderIpc } = require('./folder');
const { registerPapersIpc } = require('./papers/setup');
const { registerEntryIpc } = require('./entry');
const { aliasProblem } = require('./team/alias');
const { frontWindow } = require('./computer/direct');
const { sayStep } = require('./computer/learned');
const { createChats } = require('./chats');
const { createFind } = require('./find');
const { readTodoLine } = require('./care/todoLine');
const { glance } = require('./ingest/glance');
const { words } = require('./site');
const { practiceMail } = require('./ingest/practice');

// 'a.b' 꼴로 펼쳐서 화면이 잠긴 칸을 바로 알 수 있게 한다.
function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, `${prefix}${k}.`, out); else out[prefix + k] = v;
  }
  return out;
}
const NO_TEAM = { ok: false, error: '팀 저장소가 아직 연결 안 됐어. 설정 → 팀 보관함에서 골라 줘.' };

function registerIpc(d) {
  const { ipcMain, dialog, BrowserWindow, app, clipboard, store, memory, bus, config, secrets, windows, agent, gate,
    feeder, teamService, actions, say, integrations, packStatus, today, care, focus, pat, shortcuts, features, sync, ledger, peers, crm, web, openUrl, updates, tasks, computer, learned, undo, cozy, folder, papers } = d;
  const on = (channel, fn) => ipcMain.handle(channel, async (event, payload) => {
    // 우리 앱의 화면(file://)에서 온 요청만 받는다.
    if (!String(event.senderFrame?.url || '').startsWith('file://')) return { ok: false, error: '허용되지 않은 요청이야.' };
    try { return (await fn(payload ?? {}, event)) ?? { ok: true }; } catch (e) {
      if (channel === 'app:wipeData' && e?.code === 'SECRETS_CLEAR_FAILED') return { ok: false, error: e.message };
      console.error('[ipc]', channel, e);
      return { ok: false, error: '앗, 하다가 막혔어. 다시 해볼까?' };
    }
  });
  const changed = (kind) => bus.emit('data', { kind });
  const chats = () => createChats({ store, agent, gate, getConfig: () => config.get(), undo, onChange: changed });
  const finder = createFind({ store, ledger, peers });
  const item = (x, missing) => (x ? { ok: true, item: x } : { ok: false, error: missing });

  // 캐릭터
  on('pet:ready', () => { windows.pet().webContents.send('pet:layout', windows.layout()); actions.pushPet(); });
  on('pet:regions', (r) => windows.setRegions(r));
  on('pet:dragStart', () => { bus.emit('drag_start'); windows.dragStart(); });
  on('pet:dragEnd', (how) => {
    if (windows.dragEnd(how, () => bus.emit(how.shaken === true ? 'shaken' : 'dropped'))) bus.emit('falling');
  });
  on('pet:chat', async () => ({ ok: true, open: await windows.toggleChat() }));
  on('pet:menu', () => actions.menu());
  on('pet:bubbleAction', (id) => actions.bubble(String(id)));
  on('pet:dragHover', (hover) => bus.emit(hover === true ? 'feed_hover' : 'feed_leave'));

  // 대화
  on('screen:front', () => frontWindow(tasks, config.get()));
  on('screen:check', () => computer.check());
  // 외운 일(computer/learned.js). 하는 것은 채팅으로만 한다. 여기서는 보고, 이름 붙이고, 지운다.
  on('learned:list', () => ({ ok: true, items: learned.list().map(learned.view) }));
  on('learned:draft', (id) => { const r = learned.draft(typeof id === 'string' ? id : undefined); return r.ok ? { ok: true, item: { id: r.id, steps: r.steps.map(sayStep), fields: r.fields } } : r; });
  on('learned:save', ({ id, name, ask, replace }) => learned.save({ id: String(id ?? ''), name, ask: Array.isArray(ask) ? ask.filter(Number.isInteger).slice(0, 40) : undefined, replace: replace === true }));
  on('learned:remove', (name) => learned.remove(String(name)));
  on('learned:copy', async (name) => { const text = learned.copy(String(name)); if (text) await clipboard.writeText(text); return text ? { ok: true } : { ok: false, error: '그런 이름은 외운 적이 없어.' }; });
  on('chat:send', ({ text, session = 'main', feedIds, clip, screen, typed }) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 20000) return { ok: false, error: '메시지는 1~20000자로 적어줘.' };
    if (asksForNews(text)) { windows.openWith('chat', 'update:showNews'); return { ok: true, news: true }; }
    if (typeof session !== 'string' || !session.trim() || session.length > 120 || /^(?:feature|past):/.test(session)) return { ok: false, error: '대화 이름을 확인해 줘.' };
    if (feedIds !== undefined && (!Array.isArray(feedIds) || feedIds.length > 10 ||
      Array.from(feedIds).some((id) => typeof id !== 'string' || !id.trim() || id.length > 120))) {
      return { ok: false, error: '자료는 열 개까지 붙일 수 있어. 골라서 다시 보내줘.' };
    }
    if (clip !== undefined && (typeof clip !== 'string' || clip.length > 20000)) return { ok: false, error: '복사한 글은 20000자까지 보낼 수 있어.' };
    if (screen !== undefined && !/^[1-9]\d{0,18}$/.test(String(screen))) return { ok: false, error: '창을 다시 골라줘.' };
    const result = agent.launch({ text: text.trim(), session, feedIds, clip: clip?.trim(), typed: typed === true, ...(screen ? { screen: String(screen) } : {}), send: actions.chatEvent });
    return result.ok ? { ok: true, ...(result.stopped ? { stopped: true } : {}) } : result;
  });
  on('chat:prepare', () => { void agent.prepare(); });
  on('chat:resume', () => ({ ok: true, busy: agent.busy(), cards: gate.cards(), postcard: cozy.card() }));
  on('chat:stop', () => ({ ok: true, stopped: agent.stop() }));
  // word: 모두 찾기에서 고른 말. 오래된 말이면 거기까지 더 읽어 준다
  on('chat:history', (p) => {
    const session = typeof p === 'string' ? p : typeof p.session === 'string' ? p.session : 'main';
    const spot = typeof p.word === 'string' ? finder.locate(session, p.word.slice(0, 80)) : null;
    return { ok: true, items: store.chat.list({ session, limit: Math.min(2000, Math.max(200, (spot?.back || 0) + 20)) }), ...(spot ? { found: spot.id } : {}) };
  });
  on('chat:clear', (session) => {
    const s = typeof session === 'string' ? session : 'main';
    if (s === 'main') return chats().putAway();
    agent.stop(); store.chat.clear(s); gate.clearSession(s); agent.forget(s);
  });
  on('past:list', (p) => chats().list(p));
  on('past:open', (id) => chats().open(id));
  on('past:remove', (id) => chats().remove(id));
  on('past:removeAll', () => chats().removeAll());
  on('find:all', ({ query, limit }) => finder.find(query, { limit }));
  on('chat:typing', (typing) => { if (!agent.busy()) bus.emit(typing === true ? 'listening' : 'listening_end'); });
  on('approval:respond', ({ id, decision }) => ({ ok: gate.respond(id, decision) }));

  on('today:get', () => ({ ok: true, item: today.get() }));
  on('focus:start', (p) => focus.start(p));
  on('focus:stop', () => { focus.resume(); return { ok: true, item: focus.stop() }; });
  on('focus:get', () => ({ ok: true, item: focus.get() }));
  on('care:get', () => ({ ok: true, item: care.get() }));
  on('care:pat', () => ({ ok: true, item: pat() }));
  on('quick:open', (_p, e) => {
    actions.quickOpen(e.sender === windows.pet()?.webContents ? 'pet' : 'menu');
  });
  on('quick:close', () => windows.hideQuick());
  on('quick:resize', (height) => {
    if (!Number.isInteger(height) || height < 96 || height > 520) return { ok: false, error: '빠른 창 높이는 96~520 사이로 골라줘.' };
    return windows.resizeQuick(height) ? { ok: true } : { ok: false, error: '빠른 창을 먼저 열어줘.' };
  });
  on('quick:clipboard', async (_p, e) => {
    const win = windows.get('quick');
    if (!win?.isVisible() || e.sender !== win.webContents) return { ok: false, error: '빠른 창에서 붙여넣기 버튼을 눌러줘.' };
    if (cozy.clipboardLocked()) return { ok: false, error: '회사 설정이 복사한 글 읽기를 잠가 뒀어. 입력칸에 직접 붙여넣어 줘.' };
    const text = await clipboard.readText(); // 이 Electron 판부터는 나중에 답한다
    return { ok: true, text: text.slice(0, 20000), truncated: text.length > 20000 };
  });

  // 자료
  const customers = () => [...store.todos.list({}).map((t) => t.customer), ...(ledger?.get()?.projects({ all: true }) ?? []).map((x) => x.customer)];
  on('feed:glance', (id) => { const f = store.feeds.get(id); return f ? { ok: true, item: glance(f, { customers: customers(), have: store.todos.list({}) }) } : { ok: false, error: '그 자료를 못 찾았어.' }; });
  on('feed:practice', async () => { const r = await feeder.addText(practiceMail()); if (r.ok) actions.fed([r]); return r.ok ? { ok: true, item: r.feed } : r; }); // 처음 쓰는 사람의 연습용 메일
  on('feed:addText', async (p) => {
    const r = await feeder.addText({ text: String(p.text || ''), title: p.title, source: p.source || '붙여넣기', kind: p.kind || 'text' });
    if (!r.ok) { // 캐릭터에게 끌어다 놓은 글은 알려 줄 창이 없어 말풍선으로 말한다
      if (p.source === 'drop') { bus.emit('feed_leave'); say({ event: 'task_failed', text: r.error, ttlMs: 8000 }); }
      return r;
    }
    actions.fed([r]);
    return { ok: true, item: r.feed, duplicate: r.duplicate };
  });
  on('feed:addFiles', async (paths) => {
    const results = [];
    for (const p of Array.isArray(paths) ? paths : []) { papers.dropped(p); results.push(await feeder.addFile(String(p))); } // "방금 놓은 문서 고쳐 줘"라고 할 수 있게 자리는 메모리에만 둔다
    if (!results.length) results.push({ ok: false, error: '이 PC에 저장된 파일이 아니라서 못 읽었어. 폴더나 바탕화면에 저장한 뒤 그 파일을 놓아 줘.' });
    const good = results.filter((r) => r.ok);
    const errors = results.filter((r) => !r.ok).map((r) => r.error);
    if (good.length) actions.fed(good); else { bus.emit('feed_leave'); if (errors[0]) say({ event: 'task_failed', text: errors[0], ttlMs: 8000 }); }
    return { ok: good.length > 0, items: good.map((r) => r.feed), errors, error: good.length ? undefined : errors[0] };
  });
  // 캡처해서 붙여넣은 그림. 파일로 남기지 않고 글자만 읽는다.
  on('feed:addPicture', async (p) => {
    const r = await feeder.addPicture({ bytes: p.bytes, title: `캡처한 그림 ${new Date().toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` });
    if (!r.ok) return r;
    actions.fed([r]);
    return { ok: true, item: r.feed, duplicate: r.duplicate, looked: r.looked };
  });
  on('feed:list', (p) => ({ ok: true, items: store.feeds.list({ query: p.query || '', limit: Math.min(200, p.limit || 50), brief: true }) }));
  on('feed:get', (id) => item(store.feeds.get(id), '그 자료를 못 찾았어.'));
  on('feed:remove', (id) => { const { undo: back } = undo.during(() => store.feeds.remove(id)); ledger.forgetFeed(id); peers.fed(); changed('feed'); return { ok: true, undo: back }; });

  // 할 일, 기억
  on('todo:list', (p) => ({ ok: true, items: store.todos.list(p.status && p.status !== 'all' ? { status: p.status } : {}) }));
  // 한 줄로 적은 할 일. 날짜와 고객을 어떻게 읽었는지 적는 동안 보여 주고, 넣을 때도 같은 규칙으로 읽는다. plain: 날짜로 읽지 않는다
  const readLine = (p) => readTodoLine(p.line, { plain: p.plain === true, customers: customers() });
  on('todo:read', (p) => ({ ok: true, item: readLine(p) }));
  on('todo:add', (given) => {
    const p = typeof given.line === 'string' ? { ...given, ...readLine(given) } : given;
    const title = String(p.title || '').trim().slice(0, 200);
    if (!title) return { ok: false, error: '할 일을 한마디로 적어줘!' };
    const t = store.todos.add({ title, due: p.due ? toDue(p.due) : null, note: String(p.note || ''), customer: String(p.customer || ''), feedId: p.feedId || null });
    changed('todo');
    bus.emit('todo_added', t); // 직접 넣었을 때도 끄덕임. 집중·방해 금지 중에는 petState가 알아서 뺀다.
    return { ok: true, item: t };
  });
  on('todo:update', ({ id, patch }) => {
    if (!store.todos.get(id)) return { ok: false, error: '그 할 일을 못 찾았어.' };
    const next = { ...patch };
    if (next.due) { next.due = toDue(next.due); next.remindedAt = null; if (!next.due) return { ok: false, error: '날짜를 못 알아들었어. 다시 골라 줘.' }; }
    const { undo: back } = undo.during(() => store.todos.update(id, next));
    changed('todo');
    if (patch.status === 'done') bus.emit('action_completed_verified');
    return { ok: true, item: store.todos.get(id), undo: back };
  });
  on('todo:remove', (id) => { const { undo: back } = undo.during(() => store.todos.remove(id)); changed('todo'); return { ok: true, undo: back }; });
  on('memory:list', () => ({ ok: true, items: store.memories.list({}) }));
  on('memory:add', (p) => { const r = memory.save({ kind: ['preference', 'style', 'fact'].includes(p.kind) ? p.kind : require('./memory/kit').kindOf(String(p.text || '')), text: String(p.text || '') }); if (r.ok) changed('memory'); return r; });
  on('memory:update', (p) => { const { result: r, undo: back } = undo.during(() => memory.revise(String(p?.id || ''), String(p?.text || ''))); if (r.ok) changed('memory'); return { ...r, undo: back }; });
  on('memory:remove', (id) => { const { undo: back } = undo.during(() => store.memories.remove(id)); changed('memory'); return { ok: true, undo: back }; });
  registerEntryIpc(on, d.entry);
  registerCozyIpc(on, { cozy, undo, learned, windows, clipboard, nativeImage: d.nativeImage, dialog, BrowserWindow });

  // 팀
  const withTeam = (fn) => async (p) => { const t = teamService.team(); return t ? fn(t, p) : NO_TEAM; };
  // 닿지 않을 때 빈 목록을 주면 화면이 "올린 이슈가 없다"고 말하게 된다
  const reading = (run) => withTeam(async (t, p) => { const s = await t.status(); return s.ok ? run(t, p) : { ok: false, error: s.error }; });
  on('team:status', async () => {
    const t = teamService.team();
    if (!t) return { ok: true, connected: false, dir: '' };
    const s = await t.status();
    const c = s.ok ? await t.config() : {};
    return { ...s, ok: true, connected: s.ok === true, dir: config.get().team.dir, where: teamService.where(), name: c.name || '우리 팀', categories: c.categories || [], customers: c.customers || [], error: s.error };
  });
  on('team:list', reading(async (t, f) => ({ ok: true, issues: await t.list(f), me: teamService.me() })));
  on('team:overview', reading(async (t) => ({ ok: true, overview: buildOverview(await t.list({}), { now: new Date() }), me: teamService.me() })));
  on('team:weekly', reading(async (t, p) => ({ ok: true, markdown: buildWeeklyMarkdown(await t.list({}), {
    now: new Date(), days: p.days || 7, issueTerm: packStatus().terms.issue
  }) })));
  on('team:draft', (p) => teamService.draft({ text: p.text, feedId: p.feedId }));
  let previewAt = null; // 미리보기를 본 자리(팀 폴더나 저장 서버)에만 올린다
  on('team:preview', (issue) => { previewAt = teamService.at(); return teamService.prepare(issue); });
  on('team:share', withTeam(async (_t, issue) => {
    const r = await teamService.share(issue, previewAt);
    if (r.ok && r.verified) { changed('team'); bus.emit('action_completed_verified'); }
    return r;
  }));
  on('team:update', withTeam(async (t, { id, patch }) => {
    const old = await t.get(id);
    if (!old) return { ok: false, error: '그 이슈를 못 찾았어.' };
    const p = await teamService.prepare({ ...old, ...patch, id: old.id, createdAt: old.createdAt }); // 고친 글도 똑같이 가린다
    if (!p.ok) return { ok: false, error: p.errors.join(' ') };
    const safe = Object.fromEntries(Object.keys(patch || {}).filter((k) => k in p.issue).map((k) => [k, p.issue[k]]));
    const r = await t.update(id, safe);
    if (r.ok) changed('team');
    return r;
  }));
  on('team:withdraw', withTeam(async (t, id) => { const r = await t.withdraw(id); if (r.ok) changed('team'); return r; }));

  registerLedgerIpc(on, { ledger, dialog, BrowserWindow, bus, show: (at) => actions.showLedger(at) });
  registerPeersIpc(on, { peers, bus, ask: (text) => windows.openWith('chat', 'chat:prefill', { text, autoSend: true }), show: (at) => windows.openWith('team', 'peers:show', at) });
  registerWebIpc(on, { web, ask: (text) => windows.openWith('chat', 'chat:prefill', { text, autoSend: true }) });
  registerCrmIpc(on, { crm, openUrl, ask: (text) => windows.openWith('chat', 'chat:prefill', { text, autoSend: true }) });
  registerUpdateIpc(on, updates); registerFolderIpc(on, { folder, BrowserWindow }); registerPapersIpc(on, { papers });
  registerReleaseNewsIpc(on, { news: d.releaseNews, features, windows });

  // 기능(app/features). 카드와 소식을 그리고, 사람이 누른 버튼만 전한다.
  on('features:list', () => ({ ok: true, ...features.list() }));
  on('features:setEnabled', ({ id, value }) => {
    const patch = features.choose(String(id), value);
    if (!patch) return { ok: false, error: '그런 기능은 없어.' };
    actions.applySettings(patch);
    changed('features');
    return { ok: true, ...features.list() };
  });
  on('features:cards', async () => ({ ok: true, items: await features.cards() }));
  on('features:news', () => ({ ok: true, items: features.news() }));
  on('features:press', (p) => features.press({ feature: String(p.feature || ''), button: String(p.button || ''), value: typeof p.value === 'string' ? p.value.slice(0, 4000) : p.value ?? '', news: p.news ? String(p.news) : undefined }));
  on('features:seen', (id) => features.seen(String(id)));

  // 연결 동의와 키, 회사 계정 로그인은 전용 통로에서만 처리한다.
  on('connections:list', () => integrations.list());
  on('connections:setEnabled', ({ id, value }) => integrations.setEnabled(id, value));
  on('connections:setSecret', ({ id, value, name }) => integrations.setSecret(id, value, name));
  on('connections:test', (id) => integrations.test(id));
  on('connections:openFile', () => integrations.openFile());
  on('connections:reload', () => { sync.reload(); return integrations.reload(); });
  // 자동 수집: 무엇을 가져올지는 connections.json의 sync가, 켤지는 사용자가 정한다.
  on('connections:syncList', () => ({ ok: true, ...sync.list() }));
  on('connections:setSync', ({ id, value }) => {
    const r = sync.choose(String(id), value);
    if (!r.ok) return r;
    actions.applySettings(r.patch);
    return { ok: true, ...sync.list() };
  });
  on('connections:login', (p) => {
    const id = typeof p === 'string' ? p : p?.id;
    const confirm = typeof p === 'object' && p ? p.confirm : undefined;
    return integrations.login(id, confirm);
  });
  on('connections:logout', (p) => integrations.logout(typeof p === 'string' ? p : p?.id));

  // 설정과 앱
  on('settings:get', () => ({ ok: true, item: config.get(), saveResult: config.status?.().saveResult, hasApiKey: secrets.has(), forms: words().forms, packs: packStatus(), shortcut: shortcuts.get() }));
  on('settings:set', ({ connections: _connections, ...patch }) => {
    for (const [name, key] of [['shortcut', 'enabled'], ['pet', 'reactions'], ['care', 'enabled']]) {
      if (patch[name] !== undefined && (!patch[name] || typeof patch[name] !== 'object' || Array.isArray(patch[name]) ||
        (Object.hasOwn(patch[name], key) && typeof patch[name][key] !== 'boolean'))) {
        return { ok: false, error: '설정 값을 다시 골라줘.' };
      }
    }
    if (Object.hasOwn(patch.shortcut || {}, 'quick') && !ACCELERATORS.includes(patch.shortcut.quick)) {
      return { ok: false, error: '목록에 있는 단축키로 골라줘.' };
    }
    if (Object.hasOwn(patch.team || {}, 'alias')) { const why = aliasProblem(config.get(), patch.team.alias); if (why) return { ok: false, error: why }; }
    const item = actions.applySettings(patch);
    return { ok: true, item, saveResult: config.status?.().saveResult, packs: packStatus(), shortcut: shortcuts.get() };
  });
  on('settings:defaults', () => ({ ok: true, item: config.defaults() })); // "처음 값으로"
  // 안내(둘러보기, 첫걸음, 시작 준비)를 봤다고 적는다. 여러 창이 함께 적어도 서로 지우지 않게 여기서 더한다
  on('guide:seen', (id) => {
    const seen = config.get().guide.seen;
    if (typeof id !== 'string' || !/^[a-z]+(?::[a-z0-9-]+)?$/.test(id) || id.length > 40) return { ok: false, error: '그런 안내는 없어.' };
    if (!seen.includes(id)) actions.applySettings({ guide: { seen: [...seen, id].slice(-50) } });
    return { ok: true };
  });
  on('settings:setApiKey', (key) => secrets.setApiKey(typeof key === 'string' ? key : ''));
  on('settings:policy', () => ({ ok: true, item: { defaults: config.policy().defaults, locked: flatten(config.policy().locked), broken: Boolean(config.policy().broken), errors: config.policy().errors || [] } }));
  on('settings:testLlm', () => actions.testLlm());
  on('fit:status', () => ({ ok: true, ...actions.fit.status() })); // 모델에 맞춘 정도(agent/fit.js)
  on('sight:status', async () => ({ ok: true, ...await actions.sight.status() })); // 그림을 보는 모델(sight.js)
  on('sight:test', () => actions.sight.test());
  on('fit:measure', () => actions.fit.measure());
  // OpenCode: 설치 확인과 모델 목록. 둘 다 AI를 부르지 않는다.
  on('opencode:inspect', async () => { const { exe, ...r } = await actions.openCode.inspect(); return { ...r, path: exe || '' }; });
  on('opencode:models', () => actions.openCode.models());
  // 고를 수 있는 모델과 바꾸기(opencode/choices.js). 이름은 늘 OpenCode가 알려 준 것에서만 온다
  on('models:list', (force) => actions.models.list(force === true));
  on('models:use', (id) => { const r = actions.models.use(String(id || '')); if (r.ok) actions.applySettings(r.patch); return r.ok ? { ok: true, name: r.name } : r; });
  on('opencode:stats', () => ({ ok: true, ...actions.openCode.stats() }));
  // 누르기 한 번으로 잇기(opencode/easy.js). connect만 AI를 부른다.
  on('opencode:find', () => actions.easy.find());
  on('opencode:connect', (model) => actions.easy.connect(model));
  on('opencode:login', () => actions.easy.login());
  on('opencode:pick', async (_p, event) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openFile'], title: 'opencode.exe 고르기', filters: [{ name: '실행 파일', extensions: ['exe'] }] });
    return r.canceled ? { ok: false, canceled: true, error: '파일을 고르지 않았어.' } : { ok: true, path: r.filePaths[0] };
  });
  on('settings:pickFolder', async (_p, event) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory'], title: '폴더 고르기' });
    return r.canceled ? { ok: false, canceled: true, error: '폴더를 고르지 않았어.' } : { ok: true, path: r.filePaths[0] };
  });
  on('app:open', (name) => (typeof name === 'string' && windows.openPage(name) ? { ok: true } : { ok: false, error: '그런 화면은 없어.' }));
  on('app:openSettings', (p) => { windows.openWith('settings', 'settings:show', { id: String(p.id || '').slice(0, 40), word: String(p.word || '').slice(0, 60) }); return { ok: true }; });
  on('app:warm', (name) => { windows.warm(String(name)); });
  on('app:info', () => ({ ok: true, name: 'CE몽', version: app.getVersion(), mock: actions.isMock(), dataDir: app.getPath('userData'), privacy: store.privacy.state() }));
  on('app:close', (_p, event) => BrowserWindow.fromWebContents(event.sender)?.close());
  on('app:copy', async (text) => { await clipboard.writeText(String(text)); return { ok: (await clipboard.readText()).length > 0 }; });
  on('app:exportData', async (_p, event) => {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), { defaultPath: 'CE몽_내데이터.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled) return { ok: false, canceled: true, error: '내보내기를 그만뒀어.' };
    await store.exportTo(r.filePath);
    return { ok: true, path: r.filePath };
  });
  on('app:wipeData', () => actions.wipeData());
  on('app:diagnose', () => actions.diagnose());
  on('app:openLogs', () => actions.openLogs());
}

// 날짜만 고르면 그날 아침 9시로 본다.
function toDue(v) {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T09:00:00` : v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
module.exports = { registerIpc, flatten };
