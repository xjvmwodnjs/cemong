'use strict';
// 시작점. 부품을 만들어 서로 연결만 한다. 실제 일은 각 모듈이 한다.
const ready = require('./update/early')(); // 막 바뀐 새 판이 부품을 읽다가 죽으면 바로 끝나서 전 판으로 돌아가게 한다
process.env.UV_THREADPOOL_SIZE ||= '16'; // 팀 폴더가 네트워크 너머에 있어도 여러 파일을 한꺼번에 확인한다. 파일을 처음 만지기 전에 정해야 한다
const { app, BrowserWindow, nativeTheme, session, shell, clipboard, screen, nativeImage, dialog, safeStorage, ipcMain, globalShortcut, powerMonitor, powerSaveBlocker } = require('electron');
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
const { createRegistry } = require('./agent/registry');
const { loadPacks } = require('./packs');
const { createGate } = require('./agent/gate');
const { createAgent } = require('./agent/loop');
const { createOpenCodeEngine } = require('./opencode/engine');
const { createBrain } = require('./brain');
const { createSight } = require('./sight');
const { createEasy, openConsole } = require('./opencode/easy');
const { openSafeStore } = require('./store/open');
const { createVault } = require('./privacy/vault');
const { createDiagnose } = require('./diagnose');
const { createMemory } = require('./memory');
const { createFeeder } = require('./ingest/feed');
const { createOpener } = require('./ingest/sealed'); const { isPractice } = require('./ingest/practice');
const { createConnectors } = require('./connectors');
const { createSync } = require('./sync');
const { createComputer } = require('./computer');
const { createScreenTasks } = require('./computer/task');
const { offerOf, askable, usable, ALLOWED } = require('./computer/direct');
const { createFolderWork } = require('./folder');
const { createLearned } = require('./computer/learned');
const { createReplay } = require('./computer/replay');
const { createSelection } = require('./computer/selection');
const { clean } = require('./privacy/clean');
const { createWindowsAdapter } = require('./computer/windowsAdapter');
const { createOpenDiveAdapter } = require('./computer/openDiveAdapter');
const { describeAction, withPermission } = require('./computer/modes');
const { createTeamService, createKnowledgeService } = require('./team/service');
const { createOverlay } = require('./overlay');
const { createScheduler } = require('./proactive/scheduler');
const { createCrmApp } = require('./crm/setup');
const { createWebApp } = require('./web/setup'); const { createPapers } = require('./papers/setup');
const { createLimiter } = require('./proactive/limiter');
const { createFeatures } = require('./features');
const { fedNotice } = require('./proactive/askFeeds');
const { createBubble } = require('./bubble');
const { createBubblePress } = require('./bubblePress');
const { createWindows } = require('./windows');
const { createTray } = require('./tray'); const { createEntry } = require('./entry');
const { registerIpc } = require('./ipc');
const { createCareServices, createChatService } = require('./care/services');
const { createCozy } = require('./care/cozy');
const { createUndo } = require('./care/undo');
const { createShortcuts, holdEscape } = require('./shortcuts');
const { createDaily } = require('./daily');
const { createLedgerApp } = require('./ledger/setup');
const { createPeersApp } = require('./peers/setup');
const { createUpdateApp, createProof } = require('./update/setup'); const { createReleaseNews, hadProfile, installedPrevious } = require('./update/news');

const DEMO = process.argv.includes('--demo');
const SMOKE = process.argv.includes('--smoke');
const DOCTOR = process.argv.includes('--doctor');
const [INSTALL, ROLLBACK] = ['--install', '--rollback'].map((x) => process.argv.includes(x));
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
const proof = createProof({ dir: path.join(realDataDir, 'update'), exe: app.getPath('exe') }); // 새 판으로 막 바뀌었으면 잘 켜졌는지 도우미가 지켜본다
const recovery = createRecovery({
  log,
  say: (msg) => sayRef.fn(msg),
  relaunch() {
    process.env.CEMONG_RELAUNCHED = '1';
    const args = [...process.argv.slice(1).filter((a) => !['--relaunched', '--updated', '--update-failed'].includes(a)), '--relaunched'];
    app.relaunch({ args });
  },
  exit: (code) => app.exit(code),
  showErrorBox: (title, body) => dialog.showErrorBox(title, body),
  headless: SMOKE || DOCTOR || Boolean(TRY), proving: proof.proving
});

if (!DOCTOR && !INSTALL && !ROLLBACK) {
  log.captureConsole();
  recovery.install(); ready();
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
else if (!app.requestSingleInstanceLock()) { if (TRY) { console.log('CE몽이 켜져 있어. 트레이에서 끈 뒤 다시 해 줘.'); app.exit(1); } else if (process.argv.includes('--updated')) app.exit(3); else app.quit(); } // 3: 사람이 먼저 켰다(update/proof.js의 TAKEN)
else app.whenReady().then(start).catch((e) => recovery.handleStartupError(e));

function start() {
  const data = realDataDir; const existing = !DEMO && !SMOKE && !TRY && hadProfile(data);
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
  const icon = nativeImage.createFromPath(path.join(__dirname, '../assets/icon.png')); let entry = null; // 들어올 수 있는 사람인지(docs/LOGIN.md)
  const windows = createWindows({ BrowserWindow, screen, app, power: powerMonitor, getConfig, savePet: (at) => config.set({ pet: at }), icon,
    prepare: () => { agent.prepare(); if (!getConfig().pet.lowPower) computer.warm(); }, onSessionEnd: () => opened.keeper.seal(), keepQuick: () => agent.busy() || gate.pending() > 0, locked: () => !entry || entry.locked(),
    onQuickOpen: () => { if (bubble.kind() === 'reply') hush(); cozy.quickOpened(); } }); // 승인 안내는 답할 때까지 남긴다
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
  const undo = createUndo({ riskOf: (name) => registry.get(name)?.risk, onChange: (kind) => { if (kind === 'feed') peers.fed(); bus.emit('data', { kind }); } }); // 되돌린 자료는 동료에게 맡겨 둔 묶음에서도 바뀌어야 한다
  const store = undo.watch(opened.store); const used = existing && getConfig().app.firstRunDone === true; /* 처음 안내를 마치지 않은 사람에게는 모두 새것이다 */ const releaseNews = createReleaseNews({ kv: store.kv, version: app.getVersion(), existing: used, previous: app.isPackaged && used ? installedPrevious(app.getPath('exe')) : null });
  const memory = createMemory({ store });
  // 업무 이력은 AI를 부르지 않고 코드가 남긴다. 개인 기억을 꺼 두면 남기지 않는다.
  const logWork = (text, ref) => { if (getConfig().capabilities.memory) memory.logWork({ text, ref }); };
  const bus = createBus();

  const llmSession = session.fromPartition('cemong-llm');
  llmSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !isAllowed(d.url, getConfig().llm.baseUrl) }));
  const fetch = createGuardedFetch({ fetch: (url, o) => llmSession.fetch(url, o), getBaseUrl: () => getConfig().llm.baseUrl });
  const real = createClient({ fetch, getConfig, getApiKey: () => secrets.getApiKey(), getLink: () => integrations.llm.link(), vault });
  const policyBroken = () => Boolean(config.policy().broken);
  const brain = createBrain({ getConfig, broken: policyBroken, blocked: POLICY_BLOCKED, demo: DEMO, real, link: () => integrations.llm.link(), openCode: () => openCode, registry: () => registry, packs, kv: store.kv, policy: config.policy, onChange: () => bus.emit('data', { kind: 'fit' }) });
  const { isMock, getClient, fit } = brain;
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
    const e = brain.models.dress(vault.reveal(given)); if (!e) return; windows.send('chat:event', e);
    if (e.type === 'approval_closed' && bubble.kind() === 'approval') hush();
    // 대화창을 안 보고 있을 때만 캐릭터가 대신 알려준다. 승인 카드는 빠른 창에 없으므로 빠른 창만 떠 있으면 알린다.
    if (looking('chat') || (looking('quick') && e.type !== 'approval')) return;
    if (e.type === 'approval') say({ kind: 'approval', text: lines.approval(e.title), ttlMs: 600000, actions: [{ id: 'open_chat', label: '볼래' }] });
    else if (e.type === 'final') say({ kind: 'reply', text: e.content.replace(/[*`#|]/g, '').slice(0, 70) + (e.content.length > 70 ? '...' : ''), ttlMs: 20000, actions: [{ id: 'open_chat', label: '볼래' }] });
    else if (e.type === 'error') say({ kind: 'reply', text: e.message, ttlMs: 12000, ...(e.swap && { actions: [{ id: 'open_chat', label: '볼래' }] }) });
  }
  const sight = createSight({ getConfig, integrations: () => integrations, openCode: () => openCode, useOpenCode: brain.useOpenCode, blocked: () => DEMO || policyBroken(), kv: store.kv, say });
  const openSealed = createOpener({ getConfig, openCode: () => openCode, useOpenCode: () => !DEMO && !policyBroken() && brain.useOpenCode() });
  const rawFeeder = createFeeder({ store, bus, getConfig, eyes: sight.eyes, openSealed });
  const feeder = Object.fromEntries(Object.entries(rawFeeder).map(([key, add]) => [key, (...args) => {
    const result = add(...args);
    void Promise.resolve(result).then((r) => { if (r?.ok && !r.duplicate && !isPractice(r.feed)) { care.award('feed'); features.emit('feed_added', { feed: r.feed }); void ledger.feed(r.feed); peers.fed(r.feed); crm.fed(r.feed); } }).catch(() => {});
    return result;
  }]));
  const [overlay, border] = [1, 2].map(() => createOverlay({ BrowserWindow, screen }));
  const mask = (t) => clean(t, store.privacy.options()).text;
  const learned = createLearned({ store, mask, onChange: () => bus.emit('data', { kind: 'learned' }), taken: (name) => { const m = instant.match(name); return Boolean(m && m.kind !== 'learned'); } });
  const plainTasks = undo.watchScreen(createScreenTasks({ getConfig, overlay, border, yieldFocus: windows.stepAside, onEscape: holdEscape(globalShortcut), launch: (target) => computer.perform({ type: 'launch', target }), locked: () => powerMonitor.getSystemIdleState(60) === 'locked' }));
  const tasks = learned.watch(plainTasks); // 한 일을 적어 두어 "방금 한 거 외워 줘"를 할 수 있게 한다
  const desktop = createWindowsAdapter({ spawn, screen, openExternal: (u) => shell.openExternal(u), yieldFocus: windows.stepAside, stay: true });
  const computer = createComputer({ getConfig, tasks, adapters: { windows: desktop, opendive: createOpenDiveAdapter() } });
  const isLocked = (at) => { const [group, key] = at.split('.'); return config.policy().locked?.[group]?.[key] !== undefined; };
  const selection = createSelection({ adapter: desktop, getConfig, store, locked: () => ['window', 'clipboard'].some((k) => isLocked(`capabilities.${k}`) && !getConfig().capabilities[k]) });
  const folder = createFolderWork({ getConfig, openSealed, privacy: () => store.privacy.options(), vault, bus, undo, guarded: [data, path.dirname(app.getPath('exe'))], homeDirs: () => ['desktop', 'documents', 'downloads'].map((name) => app.getPath(name)), trash: (file) => shell.trashItem(file),
    async pickDir(owner, defaultPath) { const at = owner || windows.get('chat'); const o = { properties: ['openDirectory', 'createDirectory'], title: 'CE몽에게 맡길 폴더 고르기', buttonLabel: '이 폴더 맡기기', ...(defaultPath ? { defaultPath } : {}) }; const r = await (at && !at.isDestroyed() ? dialog.showOpenDialog(at, o) : dialog.showOpenDialog(o)); return r.canceled ? '' : r.filePaths[0]; },
    async openCode(cwd) { const r = await openCode.inspect(); return r.ok ? openConsole(r.exe, { cwd }) : { ok: false, error: r.error }; } });
  const web = createWebApp({ dir: data, store, getConfig, isLocked, desktop, electron: { BrowserWindow, session, screen, safeStorage }, downloads: app.getPath('downloads'), feeder, windows, mask, say, hush, bubble, active: !DEMO && !SMOKE }); const papers = createPapers({ folder, reach: folder.reach, documents: () => app.getPath('documents'), openSealed, undo, windows, shell });
  const gate = createGate({ bus, send: chatEvent, mode: () => getConfig().approval.mode, ...offerOf({ config, folder, apply: (p) => actions.applySettings(p) }) });
  // 연결 전용 세션에는 켜진 연결의 출처와 정책·동의를 통과한 인증 서버 출처만 열어 둔다.
  const connectionSession = session.fromPartition('cemong-connections');
  const windowsSessions = createWindowsSessions({ session, allowed: (url) => integrations.allowedWindows(url) });
  const integrations = createIntegrations({
    file: path.join(data, 'connections.json'), served: path.join(data, 'served.json'),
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
  entry = createEntry({ integrations: DEMO || SMOKE || TRY ? null : integrations, kv: store.kv, secrets, onIn: windows.door, onOut: windows.door, onChange: () => bus.emit('data', { kind: 'entry' }), name: () => getConfig().user.name || getConfig().user.nickname, learnName: (v) => config.set({ user: { name: v } }), say: (text) => { if (!getConfig().pet.dnd) notify({ event: 'news', text, ttlMs: 20000, actions: [{ id: 'open_manage', label: '볼래' }] }); } });
  const sync = createSync({ files: () => (DEMO ? [] : [...connectionTeamFiles(), path.join(data, 'connections.json')]), store, feeder, getConfig, policy: config.policy, readRaw: (...a) => integrations.readRaw(...a) });
  const teamCopy = path.join(data, 'team-copy'); // 팀 폴더에서 읽은 것의 사본. 다음에 켰을 때 바뀐 것만 읽는다
  const teamService = createTeamService({ getConfig, integrations, getClient, store, packs, policy: config.policy, copyDir: teamCopy, onShared: (issue) => { logWork(`팀 이슈 공유: ${issue.title}`, `issue:${issue.id}`); features.emit('issue_shared', { issue }); } });
  const knowledge = createKnowledgeService({ getConfig, integrations, policy: config.policy, copyDir: teamCopy });
  const ledger = createLedgerApp({ dir: data, store, getConfig, policy: config.policy, integrations, bus, notify, getClient, emit: (name, payload) => features.emit(name, payload), onMade: (ids) => { peers.made(ids); crm.wrote(ids); }, version: app.getVersion() });
  const peers = createPeersApp({ store, getConfig, policy: config.policy, integrations, secrets, bus, notify, ledger, watching: () => windows.focused('team'),
    power: { block: () => powerSaveBlocker.start('prevent-app-suspension'), release: (id) => powerSaveBlocker.stop(id), onBattery: () => powerMonitor.isOnBatteryPower() } });
  const crm = createCrmApp({ store, getConfig, policy: config.policy, integrations, ledger, teamService, bus, notify, logWork, emit: (name, payload) => features.emit(name, payload) });
  const connectors = createConnectors({ store, feeder, getConfig, sync });
  connectionSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !integrations.allowed(d.url) }));
  const registry = createRegistry({ getConfig, tools: packs.tools, integrations, features: () => features, hint: sync.hint, level: fit.level, hot: (t) => (t.capability === 'folder' && folder.active()) || (t.capability === 'papers' && papers.state().on), askable: () => askable(getConfig(), config.policy()?.locked) });
  const baseCtx = { store, vault, folder, careful: fit.careful, memory, knowledge, ledger, peers, crm, web, papers, overlay, feeder, bus, getConfig, isLocked, undo, applySettings: (p) => actions.applySettings(p), settingsSaved: () => config.status().saveResult?.ok === true, clipboard, shell, computer: { ...computer, describe: describeAction, recall: learned.recall, canTurnOn: () => askable(getConfig(), config.policy()?.locked), turnOn: () => usable(actions.applySettings(ALLOWED)) }, team: teamService.team, prepareIssue: teamService.prepare, shareIssue: teamService.share, teamAt: teamService.at };
  const direct = createAgent({ getClient, registry, gate, store, bus, getConfig, packs, baseCtx });
  const openCode = createOpenCodeEngine({ ...brain.watch, getConfig, registry, gate, store, bus, packs, baseCtx, dir: data });
  const easy = createEasy({ engine: openCode, getConfig, policy: config.policy, demo: DEMO, test: brain.test, apply: (p) => actions.applySettings(p), openLogin: (exe) => openConsole(exe, { cwd: path.join(data, 'opencode') }) });
  const { createInstant } = require('./agent/instant');
  const cozy = createCozy({ store, memory, undo, care, getConfig, isLocked, applySettings: (p) => actions.applySettings(p), say, bubble, bus, windows, ask: (text) => ask(text), match: (t) => instant.match(t), selection, restore: vault.restoreDeep });
  const instant = createInstant({ store, registry, gate, bus, getConfig, focus, care, kits: [web.kit, papers.kit, ...cozy.kits], invite: ledger.invite, commands: require('./computer/command').createCommands({ tasks, getConfig }), learned: createReplay({ tasks: plainTasks, learned, getConfig, mask }), now: () => new Date(), baseCtx });
  const agent = createChatService({ instant, direct, openCode, useOpenCode: brain.byEngine, aside: fit, isMock, policyBroken, policyError: POLICY_BLOCKED, smoke: SMOKE, vault, learned, undo, selection, web, papers, invite: ledger.invite, onTalk: (typed) => { care.visit(); cozy.heard(typed); } });
  const limiter = createLimiter({ getConfig, isBusy: () => agent.busy(), isFocused: focus.active });
  const features = createFeatures({ taken: (name) => packs.tools.has(name), store, memory, calendar: sync.calendar, knowledge, bus, getConfig, getClient, limiter, say, windows, ledger,
    agent, gate, registry, baseCtx, integrations, teamService, send: chatEvent, askChat: (text) => ask(text), aiReady: () => DEMO || !isMock() });
  const shortcuts = createShortcuts({ globalShortcut, toggle: () => windows.toggleQuick('shortcut') });
  const diagEngine = DEMO ? { inspect: async () => ({ ok: true, version: '2.0.0-demo', exe: 'demo' }), models: async () => ({ ok: true, items: ['demo/mock'] }) } : openCode;
  const diagnose = createDiagnose({
    packStatus,
    connections: integrations,
    appVersion: app.getVersion(),
    dataDir: data,
    config,
    engine: diagEngine,
    computer, log,
    isEncryptionAvailable: checkSafeStorage, sight, privacyState: () => store.privacy.state(), ledgerState: () => ledger.status(), teamState: () => teamService.team()?.status(), peersState: () => peers.status(), updateState: () => updates.status()
  });
  const scheduler = createScheduler({ getConfig, store, connectors, say, lines, jobs: policyBroken() ? [] : packs.jobs,
    isBusy: agent.busy, isFocused: focus.active, limiter, features, nudge: cozy.nudge });
  const ask = (text, feeds) => windows.openWith('chat', 'chat:prefill', { text, autoSend: true, feeds });
  const pressBubble = createBubblePress({ store, bus, say, lines, windows, ask, cozy, undo, features, shell, getConfig, peers, crm, web, updateNow: () => updates.now(), showLedger: (at) => actions.showLedger(at), showPeers: (at) => windows.openWith('team', 'peers:show', at) });
  const updates = createUpdateApp({ dataDir: data, exe: app.getPath('exe'), packaged: app.isPackaged && !DEMO && !SMOKE && !TRY, version: app.getVersion(), getConfig, policy: config.policy, integrations, windows, notify, bus, quit: () => app.quit(),
    busy: () => agent.busy() || gate.pending() > 0 || focus.active() || tasks.active() || papers.unsaved(), idle: () => powerMonitor.getSystemIdleTime(), quiet: () => focus.active() || getConfig().pet.dnd });
  const daily = createDaily({ store, getConfig, version: app.getVersion(), notify, release: teamService.release, auto: updates.auto, quiet: () => focus.active() || getConfig().pet.dnd, onExpired: () => { ledger.forgetGone(); peers.fed(); bus.emit('data', { kind: 'all' }); } });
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
      cozy.settingsChanged(before, next); folder.settingsChanged(); if (JSON.stringify(before.web) !== JSON.stringify(next.web) || before.capabilities.web !== next.capabilities.web) web.settingsChanged();
      if (['peers', 'team', 'ledger', 'capabilities', 'user'].some((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]))) peers.settingsChanged();
      if (JSON.stringify(before.update) !== JSON.stringify(next.update)) updates.settingsChanged();
      if (!before.app.firstRunDone && next.app.firstRunDone) say({ event: 'greeting', text: lines.welcome(), ttlMs: 9000, actions: [{ id: 'open_chat', label: '대화 열기' }] }); // 첫 안내를 마친 순간. "시작할래"가 남아 있지 않게
      nativeTheme.themeSource = next.app.theme; if (before.app.textSize !== next.app.textSize) windows.textChanged(before.app.textSize);
      tray?.refresh();
      windows.send('settings:changed', next);
      return next;
    },
    fed: (results) => notify(fedNotice(results, lines)),
    bubble(id) { hush(); pressBubble(id); },
    openCode,
    diagnose: () => diagnose.run(),
    async openLogs() {
      try { fs.mkdirSync(log.dir, { recursive: true }); if (!(await shell.openPath(log.dir))) return { ok: true, path: log.dir }; } catch { /* 아래에서 알린다 */ }
      return { ok: false, error: '로그 폴더를 열지 못했어.' };
    },
    wipeData() {
      agent.stop(); gate.clearSession(); folder.close(); papers.wipe();
      agent.forgetAll().catch((e) => console.error('[opencode]', e.message));
      store.wipe(); peers.wipe().catch((e) => console.error('[peers]', e.message)); cozy.wipe(); vault.clear(); learned.reset(); ledger.wipe().catch((e) => console.error('[ledger]', e.message));
      bubble.reset(); reset(); web.wipe().catch((e) => console.error('[web]', e.message));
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
    testLlm: brain.test, models: brain.models, fit, easy, sight
  };
  bus.on('data', (p) => windows.send('data:changed', p));
  bus.on('focus:changed', (item) => { windows.send('focus:changed', item); tray?.refresh(); });
  bus.on('todo_added', (todo) => { if (todo?.id) features.emit('todo_added', { todo }); });
  bus.on('care:changed', (item) => { windows.send('care:changed', item); pushPet(); });
  registerIpc({ ipcMain, dialog, BrowserWindow, app, clipboard, store, memory, bus, config, secrets, windows, agent, gate,
    feeder, teamService, actions, say, integrations, packStatus, today, care, focus, pat, shortcuts, features, sync, ledger, peers, crm, web, entry, openUrl: (u) => (/^https?:\/\//i.test(u) ? shell.openExternal(u) : undefined), updates, releaseNews, tasks, computer, learned, undo, cozy, folder, papers, nativeImage });
  tray = createTray({ icon: icon.resize({ width: 16, height: 16 }), actions, getConfig });
  shortcuts.apply(getConfig().shortcut);
  if (DEMO) require('./demo').seed({ store, feeder, config, teamService, ledger, dir: data });

  const face = windows.pet().webContents; face.on('did-finish-load', proof.shown); face.on('render-process-gone', proof.broken);
  face.once('did-finish-load', () => entry.whenIn(() => {
    if (policyBroken() && proof.proving()) { app.exit(1); return; } // 새 판에 딸려 온 정책이 깨졌다. AI가 꺼진 채로 두지 말고 전 판으로 돌아간다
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
  }));
  powerMonitor.on('resume', focus.resume); powerMonitor.on('resume', peers.resumed);
  for (const name of ['on-ac', 'on-battery']) powerMonitor.on(name, peers.powerChanged);
  let away = 0; const leave = () => { away = Date.now(); computer.stop(); peers.locked(); folder.locked(); }; // 보는 사람이 없으면 화면을 만지지 않는다
  const cameBack = () => { features.emit('came_back', { minutes: away ? Math.round((Date.now() - away) / 60000) : 0 }); away = 0; peers.unlocked(); };
  powerMonitor.on('lock-screen', leave); powerMonitor.on('unlock-screen', cameBack);
  let [warmTimer, prepareTimer] = [null, null];
  if (!SMOKE && !TRY) entry.whenIn(() => {
    scheduler.start(); daily.start(); ledger.start(); peers.start(); crm.start(); updates.start();
    setTimeout(() => features.emit('app_start'), 15000);
    warmTimer = setTimeout(() => { if (!policyBroken()) integrations.warmUp(); for (const shelf of [teamService.team(), knowledge()]) shelf?.status().catch(() => {}); }, 3000); // 팀 자료도 미리 훑어 둔다
    prepareTimer = setTimeout(() => { void agent.prepare(); prewarmWhenIdle(); }, 2000);
    if (!DEMO) opened.keeper.start(); // 자료 전체 확인과 백업은 창이 뜬 뒤 뒤에서
  });
  entry.begin();

  function prewarmWhenIdle() {
    if (agent.busy()) prepareTimer = setTimeout(prewarmWhenIdle, 1000); else windows.prewarmQuick();
  }

  app.on('second-instance', (_e, _argv, _cwd, extra) => { if (extra?.quit) { app.quit(); return; } actions.setPet({ visible: true }); actions.chat(); });
  app.on('window-all-closed', () => { /* 트레이에 남아 있으므로 끄지 않는다 */ });
  app.on('before-quit', () => {
    entry.close(); void opened.keeper.stop(); clearTimeout(warmTimer); clearTimeout(prepareTimer); daily.stop(); updates.close(); void ledger.close(); peers.close(); crm.close(); void web.close(); bubble.close();
    powerMonitor.removeListener('resume', focus.resume); powerMonitor.removeListener('lock-screen', leave); powerMonitor.removeListener('unlock-screen', cameBack); features.close();
    focus.destroy(); petState.destroy(); cozy.close(); shortcuts.close(); agent.stop(); computer.stop();
    scheduler.stop(); overlay.destroy(); border.destroy(); windows.destroy(); integrations.close(); openCode.close(); sight.close();
  });
  app.on('quit', () => store.close());
  if (TRY) require('./integrations/tryOut').tryOut({ app, integrations, sync, config, llm: real, sight, spec: TRY });
  if (SMOKE) require('./demo').smoke({ app, windows, store, actions, agent, teamService, gate, ledger, canShare: packs.tools.has('team_share_issue') });
}
