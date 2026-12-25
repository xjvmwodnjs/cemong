'use strict';
// 시작점. 부품을 만들어 서로 연결만 한다. 실제 일은 각 모듈이 한다.
process.env.UV_THREADPOOL_SIZE ||= '16'; // 팀 폴더가 네트워크 너머에 있어도 여러 파일을 한꺼번에 확인한다. 파일을 처음 만지기 전에 정해야 한다
const { app, BrowserWindow, nativeTheme, session, shell, clipboard, screen, nativeImage, dialog, safeStorage, ipcMain, globalShortcut, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createBus } = require('./bus');
const { createPetState } = require('./petState');
const { createConfig, cleanConfigArtifacts } = require('./config');
const { createLog } = require('./log');
const { createRecovery } = require('./recovery');
const { createSecrets } = require('./secrets');
const { createIntegrations } = require('./integrations');
const { secureUrl } = require('./integrations/oauthConfig');
const { createWindowsSessions } = require('./integrations/windowsSessions');
const { createWebSessions } = require('./integrations/webSessions');
const { createGuardedFetch, isAllowed, parseBaseUrl } = require('./netGuard');
const { createClient } = require('./llm/client');
const { createMockClient } = require('./llm/mock');
const { createRegistry } = require('./agent/registry');
const { loadPacks } = require('./packs');
const { createGate } = require('./agent/gate');
const { createAgent } = require('./agent/loop');
const { createOpenCodeEngine } = require('./opencode/engine');
const { checkModel } = require('./opencode/settings');
const { openSafeStore } = require('./store/open');
const { createVault } = require('./privacy/vault');
const { createDiagnose } = require('./diagnose');
const { createMemory } = require('./memory');
const { createFeeder } = require('./ingest/feed');
const { createConnectors } = require('./connectors');
const { createSync } = require('./sync');
const { createComputer } = require('./computer');
const { createScreenTasks } = require('./computer/task');
const { offerOf } = require('./computer/direct');
const { createWindowsAdapter } = require('./computer/windowsAdapter');
const { createOpenDiveAdapter } = require('./computer/openDiveAdapter');
const { describeAction, withPermission } = require('./computer/modes');
const { createTeamService, createKnowledgeService } = require('./team/service');
const { createOverlay } = require('./overlay');
const { createScheduler } = require('./proactive/scheduler');
const { createLimiter } = require('./proactive/limiter');
const { createFeatures } = require('./features');
const { askFeeds, splitAsk } = require('./proactive/askFeeds');
const { createBubble } = require('./bubble');
const { createWindows } = require('./windows');
const { createTray } = require('./tray');
const { registerIpc } = require('./ipc');
const { createCareServices, createChatService } = require('./care/services');
const { createShortcuts, holdEscape } = require('./shortcuts');
const { createDaily } = require('./daily');
const { createLedgerApp } = require('./ledger/setup');

const DEMO = process.argv.includes('--demo');
const SMOKE = process.argv.includes('--smoke');
const DOCTOR = process.argv.includes('--doctor');
const INSTALL = process.argv.includes('--install');
const ROLLBACK = process.argv.includes('--rollback');
const TRY = process.argv.includes('--try') ? process.env.CEMONG_TRY || 'e30' : ''; // 연결 시험(work.cmd try)
delete process.env.CEMONG_TRY;
const POLICY_BLOCKED = '정책 파일(policy.json)에 오류가 있어서 AI를 꺼 뒀어. 파일을 고치거나 지운 뒤 CE몽을 다시 켜줘.';
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
// 연습 모드는 진짜 데이터와 섞이지 않게 따로 저장한다.
const realDataDir = DEMO ? path.join(app.getPath('temp'), `cemong-demo-${process.pid}`) : path.join(app.getPath('appData'), 'CEmong');
// --doctor는 이미 실행 중인 CE몽과 Chromium 프로필 잠금이 부딪히지 않도록 임시 프로필만 쓴다.
const doctorTempDir = DOCTOR ? path.join(app.getPath('temp'), `cemong-doctor-${process.pid}`) : null;
app.setPath('userData', doctorTempDir || realDataDir);
app.setAppUserModelId('local.cemong');

let extraRedact = () => [];
const log = createLog({ dir: path.join(realDataDir, 'logs'), extraPatterns: () => extraRedact() });
require('./trace').open({ dir: realDataDir });
const sayRef = { fn: () => {} };
const recovery = createRecovery({
  log,
  say: (msg) => sayRef.fn(msg),
  relaunch() {
    process.env.CEMONG_RELAUNCHED = '1';
    const args = [...process.argv.slice(1).filter((a) => a !== '--relaunched'), '--relaunched'];
    app.relaunch({ args });
  },
  exit: (code) => app.exit(code),
  showErrorBox: (title, body) => dialog.showErrorBox(title, body),
  headless: SMOKE || DOCTOR || Boolean(TRY)
});

if (!DOCTOR && !INSTALL && !ROLLBACK) {
  log.captureConsole();
  recovery.install();
  app.on('browser-window-created', (_e, win) => recovery.attachWindow(win, `win-${win.id}`));
}

const checkSafeStorage = () => (typeof safeStorage.isAsyncEncryptionAvailable === 'function'
  ? safeStorage.isAsyncEncryptionAvailable()
  : safeStorage.isEncryptionAvailable());

const policyPaths = () => [path.join(app.getAppPath(), 'policy.json'), path.join(path.dirname(app.getPath('exe')), 'policy.json')];
const connectionTeamFiles = () => [...new Set(policyPaths().map((p) => path.join(path.dirname(p), 'connections.json')))];

if (INSTALL) app.whenReady().then(() => require('./install').install());
else if (ROLLBACK) app.whenReady().then(() => require('./install').rollback());
else if (DOCTOR) app.whenReady().then(() => require('./demo').runDoctor({ app, screen, data: realDataDir, temp: doctorTempDir, demo: DEMO,
  policyPaths, connectionTeamFiles, checkSafeStorage, setRedaction: (fn) => { extraRedact = fn; }, log })).catch((e) => { console.error(e);
  try { fs.rmSync(doctorTempDir, { recursive: true, force: true }); } catch {}
  app.exit(1);
});
else if (!app.requestSingleInstanceLock()) { if (TRY) { console.log('CE몽이 켜져 있어. 트레이에서 끈 뒤 다시 해 줘.'); app.exit(1); } else app.quit(); }
else app.whenReady().then(start).catch((e) => recovery.handleStartupError(e));

function start() {
  const data = realDataDir;
  fs.mkdirSync(data, { recursive: true });
  // 정책 파일: 실행 파일 옆(배포본) 또는 앱 폴더
  const policyFiles = policyPaths();
  if (DEMO) require('./demo').cleanOld(data);
  const config = createConfig({ file: path.join(data, 'settings.json'), policyFiles: DEMO ? [] : policyFiles, log });
  extraRedact = () => config.policy().redactPatterns || [];
  const getConfig = config.get;
  // 데모는 켤 때마다 새 자료로 시작하므로, 만들고 있는 묶음은 `demo.cmd --packs=이름`으로 켜 본다.
  const demoPacks = DEMO && process.argv.find((a) => a.startsWith('--packs='));
  if (demoPacks) config.set({ packs: { enabled: demoPacks.slice(8).split(',').filter(Boolean) } });
  const packs = loadPacks({ enabled: getConfig().packs.enabled });
  const packStatus = () => packs.status(getConfig().packs.enabled, config.packReferences());
  nativeTheme.themeSource = getConfig().app.theme;
  // 화면이 쓰는 세션은 인터넷이 완전히 막혀 있고, LLM 전용 세션은 설정된 주소만 나간다.
  const localOnly = /^(file|data|blob|devtools|chrome-extension):/;
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !localOnly.test(d.url) }));
  session.defaultSession.setPermissionRequestHandler((_wc, _p, done) => done(false));
  const icon = nativeImage.createFromPath(path.join(__dirname, '../assets/icon.png'));
  const windows = createWindows({ BrowserWindow, screen, getConfig, savePet: (at) => config.set({ pet: at }), icon,
    prepare: () => { agent.prepare(); if (!getConfig().pet.lowPower) computer.warm(); }, onSessionEnd: () => opened.keeper.seal(), keepQuick: () => agent.busy() || gate.pending() > 0,
    onQuickOpen: () => { if (bubble.kind() === 'reply') hush(); } }); // 승인 안내는 답할 때까지 남긴다
  windows.createPet(); // 캐릭터부터 띄운다. 그림을 그리는 동안 아래에서 나머지를 잇고, 화면의 요청은 이 함수가 끝난 뒤에 받는다
  const secrets = createSecrets(path.join(data, 'key.bin'), () => parseBaseUrl(getConfig().llm.baseUrl)?.origin || '');
  // 개인정보 문이 알아야 할 것: 빼지 않을 내 호칭, [나]로 적을 내 이름, 팀 정책이 정한 추가 모양. 문을 끄는 값은 없다.
  const privacy = () => { const { name, nickname } = getConfig().user; return { own: nickname && nickname !== name ? [nickname] : [], me: name, patterns: extraRedact() }; };
  const vault = createVault({ getOptions: privacy });
  const opened = openSafeStore(path.join(data, 'cemong.db'), {
    privacy,
    onTodoDone(t) {
      logWork(`할 일 완료: ${t.title}`, `todo:${t.id}`);
      if (!agent.busy() && !getConfig().pet.dnd) notify({ text: lines.todo(), ttlMs: 4000 });
      care.award('todo', t.id);
      features.emit('todo_done', { todo: t });
    },
    log,
    onBroken: () => say({ event: 'task_failed', text: '내 자료 파일에 이상이 보여. 나를 껐다 켜면 최근 백업으로 고쳐 볼게.', ttlMs: 60000 })
  });
  const store = opened.store;
  const memory = createMemory({ store });
  // 업무 이력은 AI를 부르지 않고 코드가 남긴다. 개인 기억을 꺼 두면 남기지 않는다.
  const logWork = (text, ref) => { if (getConfig().capabilities.memory) memory.logWork({ text, ref }); };
  const bus = createBus();

  const llmSession = session.fromPartition('cemong-llm');
  llmSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !isAllowed(d.url, getConfig().llm.baseUrl) }));
  const fetch = createGuardedFetch({ fetch: (url, o) => llmSession.fetch(url, o), getBaseUrl: () => getConfig().llm.baseUrl });
  const real = createClient({ fetch, getConfig, getApiKey: () => secrets.getApiKey(), getLink: () => integrations.llm.link(), vault });
  const mock = createMockClient();
  const policyBroken = () => Boolean(config.policy().broken);
  const blockedClient = { mock: true, chat: async () => { throw new Error(POLICY_BLOCKED); } };
  const useOpenCode = () => getConfig().engine.kind === 'opencode';
  const apiSet = () => Boolean(integrations.llm.link() || (getConfig().llm.baseUrl && getConfig().llm.model));
  // 연결 전에는 연습 모드로 답한다. 정책 파일이 깨지면 안전하게 실패(fail-closed)해 AI를 끈다.
  const isMock = () => !policyBroken() && (DEMO || (useOpenCode() ? !checkModel(getConfig().opencode).ok : !apiSet()));
  const getClient = () => (policyBroken() ? blockedClient : isMock() ? mock : useOpenCode() ? openCode : real);
  let tray = null;
  const pushPet = () => { const w = windows.pet(); if (w && !w.isDestroyed()) w.webContents.send('pet:state', {
    state: petState.get(), bubble: bubble.get(), stage: getConfig().care.enabled ? care.get().stage : 0
  }); };
  const petState = createPetState({ bus, onChange: pushPet });
  const bubble = createBubble({ bus, push: pushPet });

  const { say, hush, notify } = bubble;
  sayRef.fn = say;
  const { today, focus, care, pat, lines, reset } = createCareServices({ store, bus, getConfig, notify, onFocusDone: (item) => features.emit('focus_done', { minutes: item.minutes }) });
  const looking = (name) => { const w = windows.get(name); return Boolean(w && !w.isDestroyed() && w.isVisible() && (name === 'quick' || w.isFocused())); };
  function chatEvent(given) {
    const e = vault.reveal(given); windows.send('chat:event', e);
    if (e.type === 'approval_closed' && bubble.kind() === 'approval') hush();
    // 대화창을 안 보고 있을 때만 캐릭터가 대신 알려준다. 승인 카드는 빠른 창에 없으므로 빠른 창만 떠 있으면 알린다.
    if (looking('chat') || (looking('quick') && e.type !== 'approval')) return;
    if (e.type === 'approval') say({ kind: 'approval', text: lines.approval(e.title), ttlMs: 600000, actions: [{ id: 'open_chat', label: '볼래' }] });
    else if (e.type === 'final') say({ kind: 'reply', text: e.content.replace(/[*`#|]/g, '').slice(0, 70) + (e.content.length > 70 ? '...' : ''), ttlMs: 20000, actions: [{ id: 'open_chat', label: '볼래' }] });
    else if (e.type === 'error') say({ kind: 'reply', text: e.message, ttlMs: 12000 });
  }
  const rawFeeder = createFeeder({ store, bus, getConfig });
  const feeder = Object.fromEntries(Object.entries(rawFeeder).map(([key, add]) => [key, (...args) => {
    const result = add(...args);
    void Promise.resolve(result).then((r) => { if (r?.ok && !r.duplicate) { care.award('feed'); features.emit('feed_added', { feed: r.feed }); void ledger.feed(r.feed); } }).catch(() => {});
    return result;
  }]));
  const teamCopy = path.join(data, 'team-copy'); // 팀 폴더에서 읽은 것의 사본. 다음에 켰을 때 바뀐 것만 읽는다
  const teamService = createTeamService({ getConfig, getClient, store, packs, policy: config.policy, copyDir: teamCopy, onShared: (issue) => { logWork(`팀 이슈 공유: ${issue.title}`, `issue:${issue.id}`); features.emit('issue_shared', { issue }); } });
  const knowledge = createKnowledgeService({ getConfig, policy: config.policy, copyDir: teamCopy });
  const overlay = createOverlay({ BrowserWindow, screen });
  const border = createOverlay({ BrowserWindow, screen });
  const tasks = createScreenTasks({ getConfig, overlay, border, yieldFocus: windows.stepAside, onEscape: holdEscape(globalShortcut), launch: (target) => computer.perform({ type: 'launch', target }), locked: () => powerMonitor.getSystemIdleState(60) === 'locked' });
  const computer = createComputer({ getConfig, tasks, adapters: { windows: createWindowsAdapter({ spawn, screen, openExternal: (u) => shell.openExternal(u), yieldFocus: windows.stepAside, stay: true }), opendive: createOpenDiveAdapter() } });
  const gate = createGate({ bus, send: chatEvent, ...offerOf({ config, apply: (p) => actions.applySettings(p) }) });
  // 연결 전용 세션에는 켜진 연결의 출처와 정책·동의를 통과한 인증 서버 출처만 열어 둔다.
  const connectionSession = session.fromPartition('cemong-connections');
  const windowsSessions = createWindowsSessions({ session, allowed: (url) => integrations.allowedWindows(url) });
  const integrations = createIntegrations({
    file: path.join(data, 'connections.json'),
    teamFiles: DEMO ? [] : connectionTeamFiles(),
    config, secrets, active: !DEMO, openPath: (file) => shell.openPath(file),
    openExternal: (url) => {
      try { if (!secureUrl(new URL(url))) return Promise.resolve(false); } catch { return Promise.resolve(false); }
      return shell.openExternal(url);
    },
    fetch: (url, options) => connectionSession.fetch(url, options),
    windowsFetch: windowsSessions.fetch,
    webSessions: createWebSessions({ session, BrowserWindow, allowed: (e, origin) => integrations.allowedWeb(e, origin) }),
    onWindowsHosts: windowsSessions.setHosts,
    onChange: () => bus.emit('data', { kind: 'connections' })
  });
  const sync = createSync({ files: () => (DEMO ? [] : [...connectionTeamFiles(), path.join(data, 'connections.json')]), store, feeder, getConfig, policy: config.policy, readRaw: (...a) => integrations.readRaw(...a) });
  const ledger = createLedgerApp({ dir: data, store, getConfig, policy: config.policy, integrations, bus, notify, getClient, emit: (name, payload) => features.emit(name, payload) });
  const connectors = createConnectors({ store, feeder, getConfig, sync });
  connectionSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !integrations.allowed(d.url) }));
  const registry = createRegistry({ getConfig, tools: packs.tools, integrations, features: () => features, hint: sync.hint });
  const baseCtx = { store, vault, memory, knowledge, ledger, overlay, feeder, bus, getConfig, clipboard, shell, computer: { ...computer, describe: describeAction }, team: teamService.team, prepareIssue: teamService.prepare, shareIssue: teamService.share };
  const direct = createAgent({ getClient, registry, gate, store, bus, getConfig, packs, baseCtx });
  const openCode = createOpenCodeEngine({ getConfig, registry, gate, store, bus, packs, baseCtx, dir: data });
  const { createInstant } = require('./agent/instant');
  const instant = createInstant({ store, registry, gate, bus, getConfig, focus, care, commands: require('./computer/command').createCommands({ tasks, getConfig }), now: () => new Date(), baseCtx });
  const agent = createChatService({ instant, direct, openCode, useOpenCode, isMock, policyBroken, policyError: POLICY_BLOCKED, smoke: SMOKE, vault, onTalk: () => care.visit() });
  const limiter = createLimiter({ getConfig, isBusy: () => agent.busy(), isFocused: focus.active });
  const features = createFeatures({ taken: (name) => packs.tools.has(name), store, memory, calendar: sync.calendar, knowledge, bus, getConfig, getClient, limiter, say, windows, ledger,
    agent, gate, registry, baseCtx, integrations, teamService, send: chatEvent, askChat: (text) => ask(text), aiReady: () => DEMO || !isMock() });
  const shortcuts = createShortcuts({ globalShortcut, toggle: () => windows.toggleQuick('shortcut') });
  const diagEngine = DEMO
    ? { inspect: async () => ({ ok: true, version: '2.0.0-demo', exe: 'demo' }), models: async () => ({ ok: true, items: ['demo/mock'] }) }
    : openCode;
  const diagnose = createDiagnose({
    packStatus,
    connections: integrations,
    appVersion: app.getVersion(),
    dataDir: data,
    config,
    engine: diagEngine,
    computer, log,
    isEncryptionAvailable: checkSafeStorage, privacyState: () => store.privacy.state(), ledgerState: () => ledger.status()
  });
  const scheduler = createScheduler({ getConfig, store, connectors, say, lines, jobs: policyBroken() ? [] : packs.jobs,
    isBusy: agent.busy, isFocused: focus.active, limiter, features });
  const ask = (text, feeds) => windows.openWith('chat', 'chat:prefill', { text, autoSend: true, feeds });
  const daily = createDaily({ store, getConfig, version: app.getVersion(), notify, quiet: () => focus.active() || getConfig().pet.dnd, onExpired: () => { ledger.forgetGone(); bus.emit('data', { kind: 'all' }); } });
  const actions = {
    pushPet, chatEvent, isMock,
    quickOpen: windows.openQuick,
    focusActive: focus.active,
    toggleFocus: () => { if (focus.get().active) focus.stop(); else focus.start({ minutes: 25 }); },
    chat: () => { hush(); windows.openPage('chat'); },
    team: () => windows.openPage('team'),
    showLedger: (at) => windows.openWith('team', 'ledger:show', at),
    settings: () => windows.openPage('settings'),
    menu: () => { tray.popup(windows.pet()); windows.warm('settings'); windows.warm('team'); }, // 고르는 동안 미리 만든다
    resetPet: () => { actions.setPet({ visible: true }); windows.resetPet(); },
    setPet: (patch) => actions.applySettings({ pet: patch }),
    quit: () => app.quit(),
    applySettings(patch) {
      const before = structuredClone(getConfig());
      const next = config.set(withPermission(patch, before));
      integrations.sync();
      if (before.pet.dnd !== next.pet.dnd) { hush(); bus.emit(next.pet.dnd ? 'dnd_on' : 'dnd_off'); }
      if (['size', 'visible', 'alwaysOnTop', 'lowPower', 'reactions'].some((k) => before.pet[k] !== next.pet[k])) windows.refreshPet();
      if (before.app.autostart !== next.app.autostart && app.isPackaged && !DEMO) app.setLoginItemSettings({ openAtLogin: next.app.autostart });
      if (next.computer.mode === 'off') computer.stop();
      if (before.shortcut.enabled !== next.shortcut.enabled || before.shortcut.quick !== next.shortcut.quick) shortcuts.apply(next.shortcut);
      if (before.care.enabled !== next.care.enabled) pushPet();
      nativeTheme.themeSource = next.app.theme;
      tray?.refresh();
      windows.send('settings:changed', next);
      return next;
    },
    fed(results) {
      const title = String(results[0].feed.title).slice(0, 30);
      const dup = results.length === 1 && results[0].duplicate;
      notify({ event: 'feed_added', ttlMs: 15000, text: dup ? lines.duplicate(title) : lines.feed(), note: lines.removed(results.reduce((n, r) => n + (r.removed || 0), 0)),
        actions: [askFeeds(results.map((r) => r.feed), results.length > 1 ? '이 자료들을 각각 한 줄로 요약하고 내가 할 일을 뽑아줘' : '이 자료를 요약하고 내가 할 일을 뽑아줘', '요약해 줘'),
          ...(results.length > 1 ? [] : [{ id: 'open_chat', label: '물어볼래' }])] });
    },
    bubble(id) {
      hush();
      const [kind, ...rest] = id.split(':');
      const value = rest.join(':');
      if (kind === 'open_chat') windows.openPage('chat');
      else if (kind === 'open_settings') windows.openPage('settings');
      else if (kind === 'open_team') windows.openPage('team');
      else if (kind === 'ask') ask(value);
      else if (kind === 'ask_feed') { const [ids, text] = splitAsk(value); ask(text, ids.map((i) => store.feeds.get(i)).filter(Boolean).map((f) => ({ id: f.id, title: f.title }))); }
      else if (kind === 'todo_done') { if (store.todos.update(value, { status: 'done' })) bus.emit('action_completed_verified'); bus.emit('data', { kind: 'todo' }); }
      else if (kind === 'todo_later') { store.todos.update(value, { due: new Date(Date.now() + 600000).toISOString(), remindedAt: null }); say({ text: lines.later(), ttlMs: 4000 }); }
      else if (kind === 'open_record') actions.showLedger({ record: value });
      else if (kind === 'feat') void features.bubble(value);
      else if (kind === 'feat_show') features.open(value);
      else if (kind === 'open_update') shell.openPath(path.join(getConfig().team.dir, 'releases'));
    },
    openCode,
    diagnose: () => diagnose.run(),
    async openLogs() {
      try {
        fs.mkdirSync(log.dir, { recursive: true });
        const err = await shell.openPath(log.dir);
        return err ? { ok: false, error: '로그 폴더를 열지 못했어.' } : { ok: true, path: log.dir };
      } catch {
        return { ok: false, error: '로그 폴더를 열지 못했어.' };
      }
    },
    wipeData() {
      agent.stop(); gate.clearSession();
      agent.forgetAll().catch((e) => console.error('[opencode]', e.message));
      store.wipe(); vault.clear(); ledger.wipe().catch((e) => console.error('[ledger]', e.message));
      bubble.reset();
      reset();
      // 비밀값 삭제가 막혀도 나머지는 끝까지 지우고, 막힌 이유는 마지막에 알린다.
      let secretError = null;
      try { secrets.clearAll(); } catch (e) { secretError = e; }
      integrations.wipe(); void teamService.team.drop(); void knowledge.drop();
      opened.cleanArtifacts();
      cleanConfigArtifacts(path.join(data, 'settings.json'));
      log.clearAll();
      bus.emit('data', { kind: 'all' });
      if (secretError) throw secretError;
    },
    async testLlm() {
      if (policyBroken()) return { ok: false, error: POLICY_BLOCKED };
      if (useOpenCode()) { const m = checkModel(getConfig().opencode); return m.ok ? openCode.test() : m; }
      if (!apiSet()) return { ok: false, error: '주소와 모델 이름을 먼저 넣어줘.' };
      try {
        const r = await real.chat({ messages: [{ role: 'user', content: '연결 확인이야. "안녕"이라고만 답해줘.' }] });
        return r.content || r.reasoning ? { ok: true, message: `연결됐어! ${integrations.llm.link()?.model || getConfig().llm.model}가 답했어.` } : { ok: false, error: '연결은 됐는데 빈 답이 왔어. 모델 이름을 확인해 줘.' };
      } catch (e) { return { ok: false, error: e.name === 'LlmError' || e.name === 'NetBlockedError' ? e.message : '연결하지 못했어.' }; }
    }
  };
  bus.on('data', (p) => windows.send('data:changed', p));
  bus.on('focus:changed', (item) => { windows.send('focus:changed', item); tray?.refresh(); });
  bus.on('todo_added', (todo) => { if (todo?.id) features.emit('todo_added', { todo }); });
  bus.on('care:changed', (item) => { windows.send('care:changed', item); pushPet(); });
  registerIpc({ ipcMain, dialog, BrowserWindow, app, clipboard, store, memory, bus, config, secrets, windows, agent, gate,
    feeder, teamService, actions, say, integrations, packStatus, today, care, focus, pat, shortcuts, features, sync, ledger, tasks });
  tray = createTray({ icon: icon.resize({ width: 16, height: 16 }), actions, getConfig });
  shortcuts.apply(getConfig().shortcut);
  if (DEMO) require('./demo').seed({ store, feeder, config, teamService, ledger, dir: data });

  windows.pet().webContents.once('did-finish-load', () => {
    const cfgNotice = config.status().settingsNotice;
    if (policyBroken()) {
      say({ event: 'task_failed', text: POLICY_BLOCKED, ttlMs: 30000, actions: [{ id: 'open_settings', label: '설정 보기' }] });
    } else if (opened.notice) {
      say({ event: 'task_failed', text: opened.notice, ttlMs: 20000 });
    } else if (cfgNotice) {
      say({ event: 'task_failed', text: cfgNotice.message, ttlMs: 20000 });
    } else if (getConfig().pet.dnd) {
      bus.emit('dnd_on');
    } else if (!getConfig().app.firstRunDone) {
      say({ event: 'greeting', text: lines.firstRun(), ttlMs: 60000, actions: [{ id: 'open_settings', label: '시작할래' }] });
      windows.openPage('settings');
    } else if (!focus.active()) {
      say({ event: 'greeting', text: today.get().greeting, ttlMs: 5000 });
    }
    const item = focus.resume();
    if (item.active) bus.emit('focus:changed', item);
    care.visit();
  });
  powerMonitor.on('resume', focus.resume);
  let away = 0;
  const leave = () => { away = Date.now(); computer.stop(); }; // 보는 사람이 없으면 화면을 만지지 않는다
  const cameBack = () => { features.emit('came_back', { minutes: away ? Math.round((Date.now() - away) / 60000) : 0 }); away = 0; };
  powerMonitor.on('lock-screen', leave); powerMonitor.on('unlock-screen', cameBack);
  let [warmTimer, prepareTimer] = [null, null];
  if (!SMOKE && !TRY) {
    scheduler.start();
    daily.start(); ledger.start();
    setTimeout(() => features.emit('app_start'), 15000);
    warmTimer = setTimeout(() => { if (!policyBroken()) integrations.warmUp(); for (const shelf of [teamService.team(), knowledge()]) shelf?.status().catch(() => {}); }, 3000); // 팀 자료도 미리 훑어 둔다
    prepareTimer = setTimeout(() => { void agent.prepare(); prewarmWhenIdle(); }, 2000);
    if (!DEMO) opened.keeper.start(); // 자료 전체 확인과 백업은 창이 뜬 뒤 뒤에서
  }

  function prewarmWhenIdle() {
    if (agent.busy()) prepareTimer = setTimeout(prewarmWhenIdle, 1000); else windows.prewarmQuick();
  }

  app.on('second-instance', (_e, _argv, _cwd, extra) => { if (extra?.quit) { app.quit(); return; } actions.setPet({ visible: true }); actions.chat(); });
  app.on('window-all-closed', () => { /* 트레이에 남아 있으므로 끄지 않는다 */ });
  app.on('before-quit', () => {
    void opened.keeper.stop(); clearTimeout(warmTimer); clearTimeout(prepareTimer); daily.stop(); void ledger.close(); bubble.close();
    powerMonitor.removeListener('resume', focus.resume); powerMonitor.removeListener('lock-screen', leave); powerMonitor.removeListener('unlock-screen', cameBack); features.close();
    focus.destroy(); petState.destroy(); shortcuts.close(); agent.stop(); computer.stop();
    scheduler.stop(); overlay.destroy(); border.destroy(); windows.destroy(); integrations.close(); openCode.close();
  });
  app.on('quit', () => store.close());
  if (TRY) require('./integrations/tryOut').tryOut({ app, integrations, sync, config, llm: real, spec: TRY });
  if (SMOKE) require('./demo').smoke({ app, windows, store, actions, agent, teamService, gate, ledger, canShare: packs.tools.has('team_share_issue') });
}
