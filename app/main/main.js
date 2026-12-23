'use strict';
// 시작점. 부품을 만들어 서로 연결만 한다. 실제 일은 각 모듈이 한다.
const { app, BrowserWindow, nativeTheme, session, shell, clipboard, screen, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createBus } = require('./bus');
const { createPetState } = require('./petState');
const { createConfig } = require('./config');
const { createSecrets } = require('./secrets');
const { createIntegrations } = require('./integrations');
const { createGuardedFetch, isAllowed, parseBaseUrl } = require('./netGuard');
const { createClient } = require('./llm/client');
const { createMockClient } = require('./llm/mock');
const { createRegistry } = require('./agent/registry');
const { createGate } = require('./agent/gate');
const { createAgent } = require('./agent/loop');
const { createOpenCodeEngine } = require('./opencode/engine');
const { checkModel } = require('./opencode/settings');
const { openStore } = require('./store/db');
const { createMemory } = require('./memory');
const { createFeeder } = require('./ingest/feed');
const { createConnectors } = require('./connectors');
const { createComputer } = require('./computer');
const { createWindowsAdapter } = require('./computer/windowsAdapter');
const { createOpenDiveAdapter } = require('./computer/openDiveAdapter');
const { describeAction } = require('./computer/modes');
const { createTeamService, createKnowledgeService } = require('./team/service');
const { createOverlay } = require('./overlay');
const { createScheduler } = require('./proactive/scheduler');
const { createWindows } = require('./windows');
const { createTray } = require('./tray');
const { registerIpc } = require('./ipc');

const DEMO = process.argv.includes('--demo');
const SMOKE = process.argv.includes('--smoke');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
// 연습 모드는 진짜 데이터와 섞이지 않게 따로 저장한다.
app.setPath('userData', DEMO ? path.join(app.getPath('temp'), `cemong-demo-${process.pid}`) : path.join(app.getPath('appData'), 'CEmong'));
app.setAppUserModelId('local.cemong');

if (process.argv.includes('--install')) app.whenReady().then(() => require('./install').install());
else if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start).catch((e) => { console.error(e); app.exit(1); });

function start() {
  const data = app.getPath('userData');
  fs.mkdirSync(data, { recursive: true });
  // 정책 파일: 실행 파일 옆(배포본) 또는 앱 폴더
  const policyFiles = [path.join(app.getAppPath(), 'policy.json'), path.join(path.dirname(app.getPath('exe')), 'policy.json')];
  if (DEMO) require('./demo').cleanOld(data);
  const config = createConfig({ file: path.join(data, 'settings.json'), policyFiles: DEMO ? [] : policyFiles });
  const getConfig = config.get;
  nativeTheme.themeSource = getConfig().app.theme;
  const secrets = createSecrets(path.join(data, 'key.bin'), () => parseBaseUrl(getConfig().llm.baseUrl)?.origin || '');
  const store = openStore(path.join(data, 'cemong.db'), { onTodoDone: (t) => logWork(`할 일 완료: ${t.title}`, `todo:${t.id}`) });
  const memory = createMemory({ store });
  // 업무 이력은 AI를 부르지 않고 코드가 남긴다. 개인 기억을 꺼 두면 남기지 않는다.
  const logWork = (text, ref) => { if (getConfig().capabilities.memory) memory.logWork({ text, ref }); };
  const bus = createBus();
  const icon = nativeImage.createFromPath(path.join(__dirname, '../assets/cemong/icon.png'));

  // 화면이 쓰는 세션은 인터넷이 완전히 막혀 있고, LLM 전용 세션은 설정된 주소만 나간다.
  const localOnly = /^(file|data|blob|devtools|chrome-extension):/;
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !localOnly.test(d.url) }));
  session.defaultSession.setPermissionRequestHandler((_wc, _p, done) => done(false));
  const llmSession = session.fromPartition('cemong-llm');
  llmSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !isAllowed(d.url, getConfig().llm.baseUrl) }));
  const fetch = createGuardedFetch({ fetch: (url, o) => llmSession.fetch(url, o), getBaseUrl: () => getConfig().llm.baseUrl });

  const real = createClient({ fetch, getConfig, getApiKey: () => secrets.getApiKey() });
  const mock = createMockClient();
  const useOpenCode = () => getConfig().engine.kind === 'opencode';
  // 연결 전에는 연습 모드로 답한다. 어느 쪽도 다른 쪽으로 몰래 넘어가지 않는다.
  const isMock = () => DEMO || (useOpenCode() ? !checkModel(getConfig().opencode).ok : !getConfig().llm.baseUrl || !getConfig().llm.model);
  const getClient = () => (isMock() ? mock : useOpenCode() ? openCode : real);

  const windows = createWindows({ getConfig, savePet: (at) => config.set({ pet: at }), icon });
  let bubble = null;
  let bubbleTimer = null;
  let tray = null;
  const pushPet = () => windows.pet()?.webContents.send('pet:state', { state: petState.get(), bubble });
  const petState = createPetState({ bus, onChange: pushPet });

  // 말풍선. 언제 사라질지는 여기서 정한다.
  function say({ event, text, actions: list = [], ttlMs = 8000 }) {
    clearTimeout(bubbleTimer);
    bubble = { text, actions: list.slice(0, 2), ttlMs };
    bubbleTimer = setTimeout(() => { bubble = null; pushPet(); }, ttlMs + 500);
    if (event) bus.emit(event); else pushPet();
  }
  function hush() { clearTimeout(bubbleTimer); if (bubble) { bubble = null; pushPet(); } }

  const chatVisible = () => { const w = windows.get('chat'); return Boolean(w && !w.isDestroyed() && w.isVisible() && w.isFocused()); };
  function chatEvent(e) {
    windows.send('chat:event', e);
    if (chatVisible()) return;
    // 대화창을 안 보고 있을 때만 캐릭터가 대신 알려준다.
    if (e.type === 'approval') say({ text: `${e.title} 확인해 줄래?`, ttlMs: 120000, actions: [{ id: 'open_chat', label: '볼래' }] });
    else if (e.type === 'approval_closed') hush();
    else if (e.type === 'final') say({ text: e.content.replace(/[*`#|]/g, '').slice(0, 70) + (e.content.length > 70 ? '...' : ''), ttlMs: 20000, actions: [{ id: 'open_chat', label: '볼래' }] });
    else if (e.type === 'error') say({ text: e.message, ttlMs: 12000 });
  }

  const feeder = createFeeder({ store, bus, getConfig });
  const connectors = createConnectors({ store, feeder, getConfig });
  const teamService = createTeamService({ getConfig, getClient, store, policy: config.policy, onShared: (issue) => logWork(`팀 이슈 공유: ${issue.title}`, `issue:${issue.id}`) });
  const knowledge = createKnowledgeService({ getConfig, policy: config.policy });
  const overlay = createOverlay({ BrowserWindow, screen });
  const computer = createComputer({ getConfig, adapters: { windows: createWindowsAdapter({ spawn, screen, openExternal: (u) => shell.openExternal(u), yieldFocus: windows.stepAside }), opendive: createOpenDiveAdapter() } });
  const gate = createGate({ bus, send: chatEvent });
  // 연결 전용 세션에는 켜진 연결의 출처만 열어 둔다.
  const connectionSession = session.fromPartition('cemong-connections');
  const integrations = createIntegrations({
    file: path.join(data, 'connections.json'),
    teamFiles: DEMO ? [] : [...new Set(policyFiles.map((p) => path.join(path.dirname(p), 'connections.json')))],
    config, secrets, active: !DEMO, openPath: (file) => shell.openPath(file),
    fetch: (url, options) => connectionSession.fetch(url, options),
    onChange: () => bus.emit('data', { kind: 'connections' })
  });
  connectionSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !integrations.allowed(d.url) }));
  const registry = createRegistry({ getConfig, integrations });
  const baseCtx = { store, memory, knowledge, overlay, feeder, bus, getConfig, clipboard, shell, computer: { ...computer, describe: describeAction }, team: teamService.team, prepareIssue: teamService.prepare, shareIssue: teamService.share };
  const direct = createAgent({ getClient, registry, gate, store, bus, getConfig, baseCtx });
  const openCode = createOpenCodeEngine({ getConfig, registry, gate, store, bus, baseCtx, dir: data });
  const engine = () => (!isMock() && useOpenCode() ? openCode : direct);
  const agent = {
    run: (p) => (agent.busy() ? Promise.resolve({ ok: false, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' }) : engine().run(p)),
    stop: () => { const a = direct.stop(); return openCode.stop() || a; },
    busy: () => direct.busy() || openCode.busy(),
    forget: (session) => openCode.forget(session)
  };
  const scheduler = createScheduler({ getConfig, store, connectors, say, isBusy: agent.busy });

  function ask(text) {
    const w = windows.openPage('chat');
    const go = () => { windows.send('chat:prefill', { text, autoSend: true }); };
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => setTimeout(go, 150)); else go();
  }

  const actions = {
    pushPet, chatEvent, isMock,
    chat: () => { hush(); windows.openPage('chat'); },
    team: () => windows.openPage('team'),
    settings: () => windows.openPage('settings'),
    menu: () => tray.popup(windows.pet()),
    resetPet: () => { actions.setPet({ visible: true }); windows.resetPet(); },
    setPet: (patch) => actions.applySettings({ pet: patch }),
    quit: () => app.quit(),
    applySettings(patch) {
      const before = structuredClone(getConfig());
      const next = config.set(patch);
      integrations.sync();
      if (before.pet.dnd !== next.pet.dnd) { hush(); bus.emit(next.pet.dnd ? 'dnd_on' : 'dnd_off'); }
      if (['size', 'visible', 'alwaysOnTop', 'lowPower'].some((k) => before.pet[k] !== next.pet[k])) windows.refreshPet();
      if (before.app.autostart !== next.app.autostart && app.isPackaged && !DEMO) app.setLoginItemSettings({ openAtLogin: next.app.autostart });
      if (next.computer.mode === 'off') computer.stop();
      nativeTheme.themeSource = next.app.theme;
      tray?.refresh();
      windows.send('settings:changed', next);
      return next;
    },
    fed(results) {
      bus.emit('data', { kind: 'feed' });
      const title = String(results[0].feed.title).slice(0, 30);
      const dup = results.length === 1 && results[0].duplicate;
      say({ event: 'feed_added', ttlMs: 15000, text: dup ? `이건 아까 먹은 거야! "${title}"` : results.length > 1 ? `냠냠... ${results.length}개 다 읽었어!` : `냠냠... "${title}" 읽었어!`,
        actions: results.length > 1 ? [{ id: 'ask:방금 먹인 자료들을 각각 한 줄로 요약하고 내가 할 일을 뽑아줘', label: '요약해 줘' }] : [{ id: `ask:방금 먹인 자료 "${title}"을 요약하고 내가 할 일을 뽑아줘`, label: '요약해 줘' }, { id: 'open_chat', label: '물어볼래' }] });
    },
    bubble(id) {
      hush();
      const [kind, ...rest] = id.split(':');
      const value = rest.join(':');
      if (kind === 'open_chat') windows.openPage('chat');
      else if (kind === 'open_settings') windows.openPage('settings');
      else if (kind === 'open_team') windows.openPage('team');
      else if (kind === 'ask') ask(value);
      else if (kind === 'todo_done') { store.todos.update(value, { status: 'done' }); bus.emit('data', { kind: 'todo' }); say({ event: 'action_completed_verified', text: '짜잔! 하나 해냈다!', ttlMs: 4000 }); }
      else if (kind === 'todo_later') { store.todos.update(value, { due: new Date(Date.now() + 600000).toISOString(), remindedAt: null }); say({ text: '알았어, 10분 뒤에 다시 말해줄게.', ttlMs: 4000 }); }
      else if (kind === 'open_update') shell.openPath(path.join(getConfig().team.dir, 'releases'));
    },
    openCode,
    async testLlm() {
      if (useOpenCode()) { const m = checkModel(getConfig().opencode); return m.ok ? openCode.test() : m; }
      if (!getConfig().llm.baseUrl || !getConfig().llm.model) return { ok: false, error: '주소와 모델 이름을 먼저 넣어줘.' };
      try {
        const r = await real.chat({ messages: [{ role: 'user', content: '연결 확인이야. "안녕"이라고만 답해줘.' }] });
        return r.content || r.reasoning ? { ok: true, message: `연결됐어! ${getConfig().llm.model}가 답했어.` } : { ok: false, error: '연결은 됐는데 빈 답이 왔어. 모델 이름을 확인해 줘.' };
      } catch (e) { return { ok: false, error: e.name === 'LlmError' || e.name === 'NetBlockedError' ? e.message : '연결하지 못했어.' }; }
    }
  };

  bus.on('data', (p) => windows.send('data:changed', p));
  registerIpc({ store, memory, bus, config, secrets, windows, agent, gate, feeder, teamService, actions, say, integrations });
  windows.createPet();
  tray = createTray({ icon: icon.resize({ width: 16, height: 16 }), actions, getConfig });
  if (DEMO) require('./demo').seed({ store, feeder, config, teamService, dir: data });

  windows.pet().webContents.once('did-finish-load', () => {
    if (getConfig().pet.dnd) return bus.emit('dnd_on');
    if (!getConfig().app.firstRunDone) { say({ event: 'greeting', text: '안녕! 나는 CE몽이야. 처음이니까 같이 준비해 볼까?', ttlMs: 60000, actions: [{ id: 'open_settings', label: '시작할래' }] }); windows.openPage('settings'); }
    else say({ event: 'greeting', text: '왔어?! 오늘도 같이 해보자!', ttlMs: 5000 });
  });
  let warmTimer = null;
  if (!SMOKE) { scheduler.start(); setTimeout(checkUpdate, 20000); warmTimer = setTimeout(() => integrations.warmUp(), 3000); }

  // 팀 폴더에 새 버전이 올라왔는지만 본다. 설치는 사람이 한다.
  function checkUpdate() {
    try {
      const latest = JSON.parse(fs.readFileSync(path.join(getConfig().team.dir, 'releases', 'latest.json'), 'utf8'));
      const num = (v) => String(v).split('.').map(Number).reduce((n, x) => n * 1000 + (x || 0), 0);
      if (num(latest.version) > num(app.getVersion())) say({ event: 'greeting', text: `새 버전 ${latest.version} 나왔어! ${String(latest.notes || '').slice(0, 40)}`, ttlMs: 30000, actions: [{ id: 'open_update', label: '폴더 열기' }] });
    } catch { /* 배포 폴더가 없으면 조용히 넘어간다 */ }
  }

  app.on('second-instance', (_e, _argv, _cwd, extra) => { if (extra?.quit) { app.quit(); return; } actions.setPet({ visible: true }); actions.chat(); });
  app.on('window-all-closed', () => { /* 트레이에 남아 있으므로 끄지 않는다 */ });
  app.on('before-quit', () => { clearTimeout(warmTimer); agent.stop(); computer.stop(); scheduler.stop(); overlay.destroy(); windows.destroy(); integrations.close(); openCode.close(); });
  app.on('quit', () => store.close());
  if (SMOKE) require('./demo').smoke({ app, windows, store, actions, agent, teamService, gate });
}
