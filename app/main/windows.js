'use strict';
// 창 관리. 캐릭터 창은 투명하고 항상 위에 있지만, 캐릭터 몸과 말풍선 말고는 클릭이 아래 창으로 지나간다.
const path = require('node:path');
const { createPetKeeper } = require('./petKeeper');

const PET = { width: 300, height: 340 };
const THROW = 1.1; // 이보다 빠르게(px/ms) 놓으면 던진 것으로 본다
const PAGES = {
  chat: { file: 'chat/index.html', width: 420, height: 640, minWidth: 360, minHeight: 480, frame: false },
  quick: { file: 'quick/index.html', width: 440, height: 102, minHeight: 96, maxHeight: 520, frame: false,
    skipTaskbar: true, alwaysOnTop: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false },
  settings: { file: 'settings/index.html', width: 620, height: 720, minWidth: 520, minHeight: 560, frame: true },
  team: { file: 'team/index.html', width: 1100, height: 760, minWidth: 860, minHeight: 560, frame: true },
  paper: { file: 'papers/index.html', width: 760, height: 860, minWidth: 420, minHeight: 420, frame: true }, // 뒤에서 쓰는 문서의 지금 모습(papers/desk.js)
  entry: { file: 'entry/index.html', width: 440, height: 620, minWidth: 400, minHeight: 520, frame: true, maximizable: false }, // 들어가기 전의 창(entry/index.js)
  login: { file: 'login/index.html', width: 440, height: 600, minWidth: 400, minHeight: 420, frame: true, alwaysOnTop: true, maximizable: false, minimizable: false } // 아이디와 비밀번호를 적는 작은 창(logins/desk.js)
};
// 곧 열 것 같으면 안 보이게 미리 만들어 둔다. 이만큼 안 열면 버린다(메모리를 오래 잡지 않게).
const SPARE_MS = { chat: 180000, settings: 60000, team: 60000 };
const FOLD_MS = 600000; // 접어 둔 대화창을 이만큼 안 펴면, 쓰던 글이 없을 때 닫는다
const ZOOM = { normal: 1, large: 1.12, xlarge: 1.25 }; // 글자 크기에 맞춰 창도 함께 키운다. 배율은 renderer/shared/theme.css의 --zoom과 같아야 한다
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

function createWindows({ BrowserWindow, screen, app = null, power = null, getConfig, savePet, icon, prepare = () => {}, keepQuick = () => false,
  onQuickOpen = () => {}, onSessionEnd = () => {}, locked = () => false }) { // locked: 아직 들어오지 않았으면 들어가기 창만 보인다
  const prefs = { preload: path.join(__dirname, '../preload/preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false };
  const page = (file) => path.join(__dirname, '../renderer', file);
  const textSize = () => (Object.hasOwn(ZOOM, getConfig().app?.textSize) ? getConfig().app.textSize : 'normal');
  const asText = () => ({ query: { text: textSize() } });
  // 글자 크기만큼 키운 창 크기. 화면보다 커지지는 않는다.
  function sized(size) {
    const zoom = ZOOM[textSize()]; if (zoom === 1) return size;
    const { width, height } = screen.getPrimaryDisplay().workArea;
    return Object.fromEntries(Object.entries(size).map(([k, v]) => [k, typeof v === 'number' ? Math.min(Math.round(v * zoom), /width/i.test(k) ? width : height) : v]));
  }
  const open = new Map();
  const wished = new WeakMap(); // 글자 크기에 맞춰 바꾼 창 → 바꾼 뒤의 크기와 커지려던 크기
  const spare = new Map(); // 미리 만들어 두고 아직 보여 주지 않은 창 → 버릴 시각을 재는 타이머
  const painted = new WeakSet();
  let pet = null;
  let regions = [];
  let vertical = 'up';
  let drag = null;
  let glide = null;
  let poll = null;
  let ignoring = null;
  let looking = null;
  let quickSource = null;
  let quickLoaded = false;
  let quitting = false;
  let folded = null; // 캐릭터를 눌러 접어 둔 대화창: { timer, at: 접을 때의 캐릭터 자리 }

  // 렌더러가 다른 주소로 이동하거나 새 창을 열지 못하게 한다.
  function harden(win) {
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-attach-webview', (e) => e.preventDefault());
    if (win.removeMenu) win.removeMenu();
  }

  function send(channel, payload) {
    // 설정이나 자료가 통째로 바뀌면 미리 만들어 둔 창은 버린다. 처음부터 새로 여는 것과 늘 같아야 한다.
    if (channel === 'settings:changed' || (channel === 'data:changed' && payload?.kind === 'all')) for (const name of [...spare.keys()]) cool(name);
    for (const win of [pet, ...open.values()]) if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  // 캐릭터는 창의 아래쪽(up) 또는 위쪽(down) 가운데에 있다.
  function petBox(layout = vertical) {
    const size = getConfig().pet.size;
    return { x: (PET.width - size) / 2, y: layout === 'up' ? PET.height - size : 0, size };
  }
  function layout() {
    const { size, lowPower, reactions } = getConfig().pet;
    return { vertical, size, lowPower, reactions };
  }

  // 저장된 위치(캐릭터 왼쪽 위)를 화면 안으로 맞춘다. 모니터를 뺐을 때 사라지지 않게 하려는 것이다.
  function place(want) {
    const size = getConfig().pet.size;
    const area = (want ? screen.getDisplayNearestPoint({ x: Math.round(want.x + size / 2), y: Math.round(want.y + size / 2) }) : screen.getPrimaryDisplay()).workArea;
    const at = want || { x: area.x + area.width - size - 40, y: area.y + area.height - size };
    const x = clamp(at.x, area.x, area.x + area.width - size);
    const y = clamp(at.y, area.y, area.y + area.height - size);
    vertical = y - area.y < PET.height - size ? 'down' : 'up'; // 위에 말풍선 자리가 없으면 아래로
    const box = petBox();
    pet.setBounds({ x: Math.round(x - box.x), y: Math.round(y - box.y), ...PET });
    pet.webContents.send('pet:layout', layout());
    return { x: Math.round(x), y: Math.round(y) };
  }
  function current() {
    const b = pet.getBounds();
    const box = petBox();
    return { x: b.x + box.x, y: b.y + box.y };
  }

  // 마지막으로 앉힌 자리. 모니터가 빠졌다 돌아오면 이 자리로 되돌아간다.
  const home = () => { const { x, y } = getConfig().pet; return x === null ? null : { x, y }; };
  const keeper = createPetKeeper({ screen, pet: () => pet, box: petBox, wanted: () => getConfig().pet.visible && !locked(), onTop: () => getConfig().pet.alwaysOnTop, moving: () => Boolean(drag || glide),
    show: () => pet.showInactive(), raise, place: () => place(home()), rebuild: makePet });

  // 마우스 위치를 직접 확인해 클릭 통과를 정한다. 파일을 끌고 오는 중에도 동작해야 해서 이 방식을 쓴다.
  function tick() {
    if (quitting) return;
    keeper.look();
    let next = 600;
    if (!pet.isDestroyed() && pet.isVisible()) {
      const c = screen.getCursorScreenPoint();
      const b = pet.getBounds();
      if (drag) {
        pet.setBounds({ x: Math.round(c.x - drag.dx), y: Math.round(c.y - drag.dy), ...PET });
        next = 16;
      } else {
        const p = { x: c.x - b.x, y: c.y - b.y };
        const hit = regions.some((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
        if (hit === ignoring || ignoring === null) { ignoring = !hit; pet.setIgnoreMouseEvents(ignoring); if (hit) warm('chat'); }
        const box = petBox();
        const dx = p.x - (box.x + box.size / 2);
        const dy = p.y - (box.y + box.size / 2);
        const near = Math.hypot(dx, dy) < 420;
        next = near ? 50 : 200;
        const look = near && !getConfig().pet.lowPower ? { x: Math.round(clamp(dx / 180, -1, 1) * 10) / 10, y: Math.round(clamp(dy / 180, -1, 1) * 10) / 10 } : null;
        if (JSON.stringify(look) !== JSON.stringify(looking)) { looking = look; pet.webContents.send('pet:look', look); }
      }
    }
    poll = setTimeout(tick, next);
  }

  function createPet() {
    makePet();
    for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(name, () => { if (!drag && !glide && !pet.isDestroyed()) place(home()); keeper.shaken(); });
    // 그래픽 장치가 다시 시작되거나 절전·잠금에서 돌아오면 그림이 비어 있을 수 있다
    app?.on('child-process-gone', (_e, what) => { if (what?.type === 'GPU') keeper.shaken(); });
    power?.on('lock-screen', () => keeper.locked(true));
    for (const name of ['resume', 'unlock-screen']) power?.on(name, () => { keeper.locked(false); keeper.shaken(); });
    tick();
    return pet;
  }
  // 창 종류가 toolbar라서 Alt+Tab과 작업 보기에 나오지 않고(거기서 닫히지 않고), 가상 데스크톱을 옮겨도 따라온다.
  function makePet() {
    const cfg = getConfig().pet;
    ignoring = null; looking = null; drag = null; regions = [];
    pet = new BrowserWindow({ ...PET, type: 'toolbar', show: false, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, focusable: true, alwaysOnTop: cfg.alwaysOnTop, title: 'CE몽', icon, webPreferences: { ...prefs, backgroundThrottling: true } });
    harden(pet);
    pet.on('session-end', onSessionEnd); // 윈도우를 끌 때는 정상 종료를 기다려 주지 않는다
    pet.on('close', (e) => { if (!quitting) e.preventDefault(); }); // 캐릭터를 누른 뒤의 Alt+F4. 끄기는 메뉴에 있다
    for (const name of ['minimize', 'hide', 'closed']) pet.on(name, keeper.soon);
    keeper.loaded(); // 불러오기 전의 빈 창을 "그림이 비었다"고 보지 않게
    pet.setIgnoreMouseEvents(true);
    applyPet();
    pet.loadFile(page('pet/index.html'));
    pet.webContents.on('did-finish-load', () => { keeper.loaded(); place(home()); if (getConfig().pet.visible && !locked()) pet.showInactive(); });
  }
  // floating 단계는 "작업 표시줄 바로 뒤"에 놓는다. 전체 화면 창이 있으면 작업 표시줄이 맨 아래로 내려가서 캐릭터도 같이 묻힌다. 그래서 그 위 단계를 쓴다.
  function raise() { pet.setAlwaysOnTop(getConfig().pet.alwaysOnTop, 'pop-up-menu'); }
  function applyPet() {
    const cfg = getConfig().pet;
    raise();
    if (!cfg.visible || locked()) pet.hide(); else if (!pet.webContents.isLoading()) pet.showInactive(); // 불러오는 중이라도 숨기는 것은 바로 한다
  }

  function openPage(name) {
    if (locked()) name = 'entry';
    if (name === 'quick') return openQuick('menu');
    if (!Object.hasOwn(PAGES, name)) return null;
    const old = open.get(name);
    if (old && !old.isDestroyed()) {
      if (!spare.has(name)) { if (name === 'chat') unfold(old); if (old.isMinimized()) old.restore(); old.show(); old.focus(); return old; }
      clearTimeout(spare.get(name)); spare.delete(name);
      if (name === 'chat') besidePet(old);
      if (painted.has(old)) { old.show(); old.focus(); } // 아직 그리는 중이면 다 그린 뒤 스스로 뜬다
      return old;
    }
    const win = build(name);
    if (name === 'chat') besidePet(win);
    return win;
  }
  function build(name) {
    const { file, ...size } = PAGES[name];
    const win = new BrowserWindow({ ...sized(size), show: false, backgroundColor: '#f6fbf8', title: 'CE몽', icon, webPreferences: prefs });
    harden(win);
    if (name === 'chat') win.on('focus', prepare);
    win.loadFile(page(file), asText()).catch((e) => { if (quitting || win.isDestroyed()) return; console.error(`[${name}]`, e.message); win.destroy(); }); // 못 뜬 창을 남겨 두면 다음에 열 때도 안 보인다
    win.once('ready-to-show', () => { painted.add(win); if (!spare.has(name)) win.show(); });
    win.on('closed', () => { if (open.get(name) !== win) return; if (name === 'chat') unfold(null); open.delete(name); clearTimeout(spare.get(name)); spare.delete(name); });
    open.set(name, win);
    return win;
  }
  /* 캐릭터를 누르면 대화창이 열리고, 열려 있으면 접힌다. 접은 창은 쓰던 글과 보던 자리를 그대로 들고 있다가 다시 누르면 돌아온다.
     다른 창에 완전히 가려져 있으면 접지 않고 앞으로 가져온다. 안 보이는 것을 접으면 눌러도 아무 일이 없는 것 같다. */
  let toggling = null; // 확인하는 사이에 또 누른 것은 같은 한 번으로 본다. 따로 세면 둘 다 접어 버린다
  function toggleChat() { toggling ||= foldOrOpen().finally(() => { toggling = null; }); return toggling; }
  async function foldOrOpen() {
    const win = open.get('chat');
    const up = win && !win.isDestroyed() && !spare.has('chat') && win.isVisible() && !win.isMinimized();
    if (!up || await covered(win)) { openPage('chat'); return true; }
    if (win.isDestroyed()) return false;
    win.hide();
    folded = { at: current(), timer: setInterval(() => { if (!win.isDestroyed()) win.webContents.send('chat:tidy'); }, FOLD_MS) };
    return false;
  }
  function unfold(win) {
    if (!folded) return;
    clearInterval(folded.timer);
    const { at } = folded; folded = null;
    if (win && JSON.stringify(at) !== JSON.stringify(current())) besidePet(win); // 그사이 캐릭터를 옮겼다
  }
  function covered(win) { // Chromium이 가려진 창을 안다
    let timer = null;
    return Promise.race([win.webContents.executeJavaScript('document.hidden').catch(() => false), new Promise((done) => { timer = setTimeout(() => done(false), 400); })]).finally(() => clearTimeout(timer));
  }
  function besidePet(win) { // 대화창은 캐릭터 옆에 연다
    if (!pet || pet.isDestroyed() || !pet.isVisible()) return;
    const { width, height } = win.getBounds();
    const at = current();
    const area = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }).workArea;
    const left = at.x - width - 12;
    const x = left >= area.x ? left : at.x + getConfig().pet.size + 12;
    win.setPosition(Math.round(clamp(x, area.x, area.x + area.width - width)), Math.round(clamp(at.y + getConfig().pet.size - height, area.y, area.y + area.height - height)));
  }
  // 곧 열 것 같은 창을 안 보이게 미리 만든다. 절전이거나 첫 실행 안내가 남아 있으면 하지 않는다.
  function warm(name) {
    if (quitting || locked() || !Object.hasOwn(SPARE_MS, name) || open.has(name) || getConfig().pet.lowPower || !getConfig().app.firstRunDone) return false;
    const timer = setTimeout(() => cool(name), SPARE_MS[name]); timer.unref?.();
    spare.set(name, timer);
    build(name);
    return true;
  }
  function cool(name) { if (spare.has(name)) open.get(name)?.destroy(); }

  // 창을 열고, 화면이 다 뜬 뒤에 무엇을 보여 줄지 알려 준다.
  function openWith(name, channel, payload) {
    const win = openPage(name);
    const go = () => { if (!win.isDestroyed()) win.webContents.send(channel, payload); };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', go); else go();
  }

  function positionQuick(win) {
    const visible = pet && !pet.isDestroyed() && pet.isVisible();
    const at = visible ? current() : screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }).workArea;
    const { width, height } = win.getBounds();
    const left = at.x - width - 12;
    const x = visible ? (left >= area.x ? left : at.x + getConfig().pet.size + 12) : area.x + (area.width - width) / 2;
    const y = visible ? at.y + getConfig().pet.size - height : area.y + area.height / 5;
    win.setPosition(Math.round(clamp(x, area.x, area.x + area.width - width)), Math.round(clamp(y, area.y, area.y + area.height - height)));
  }
  function hideQuick() {
    quickSource = null;
    open.get('quick')?.hide();
  }
  function revealQuick(win) {
    if (!quickLoaded || !quickSource) return;
    const source = quickSource;
    quickSource = null;
    if (!win.isVisible()) positionQuick(win);
    win.show();
    win.focus();
    onQuickOpen();
    win.webContents.send('quick:open', { source });
  }
  function prewarmQuick() {
    if (open.has('quick')) return open.get('quick');
    const { file, ...size } = PAGES.quick;
    const win = new BrowserWindow({ ...sized(size), show: false, backgroundColor: '#f6fbf8', title: 'CE몽', icon, webPreferences: prefs });
    harden(win);
    win.setAlwaysOnTop(true, 'pop-up-menu');
    open.set('quick', win);
    win.on('focus', prepare);
    win.on('blur', () => { if (!keepQuick()) hideQuick(); });
    win.on('close', (e) => { if (!quitting) { e.preventDefault(); hideQuick(); } });
    win.on('closed', () => { quickLoaded = false; quickSource = null; open.delete('quick'); });
    win.webContents.on('did-finish-load', () => { quickLoaded = true; revealQuick(win); });
    win.loadFile(page(file), asText()).catch((e) => { if (!quitting) console.error('[quick]', e.message); if (!win.isDestroyed()) win.destroy(); });
    return win;
  }
  function openQuick(source) {
    if (locked()) return openPage('entry');
    const win = prewarmQuick();
    quickSource = source;
    prepare();
    revealQuick(win);
    warm('chat'); // 짧게 묻다가 대화창으로 넘어가는 일이 많다
    return win;
  }

  return {
    focused: (name) => { const w = open.get(name); return Boolean(w && !w.isDestroyed() && w.isFocused()); },
    // 들어왔으면 캐릭터를 보이고, 나갔으면 들어가기 창만 남긴다. 쓰던 창은 닫지 않고 숨겨서, 다시 들어오면 쓰던 글이 그대로 있다
    door() {
      applyPet();
      if (!locked()) { open.get('entry')?.close(); return; }
      for (const [name, w] of open) if (name !== 'entry' && !w.isDestroyed()) w.hide();
      openPage('entry');
    },
    createPet, openPage, toggleChat, openWith, warm, send, applyPet, layout, openQuick, hideQuick, prewarmQuick,
    toggleQuick(source) { if (quickSource || open.get('quick')?.isVisible()) hideQuick(); else openQuick(source); },
    resizeQuick(asked) {
      const win = open.get('quick');
      if (!win) return false;
      const { x, y } = win.getBounds();
      const area = screen.getDisplayNearestPoint({ x, y }).workArea;
      // setSize는 크기를 못 바꾸게 만든 창을 늘리기만 하고 줄이지 못한다. 폭도 잴 때마다 1씩 늘어나 정해 둔 값을 쓴다.
      const { width, height } = sized({ width: PAGES.quick.width, height: asked });
      win.setBounds({ x, y: win.isVisible() ? clamp(y, area.y, area.y + area.height - height) : y, width, height });
      return true;
    },
    // 글자 크기를 바꾸면 열려 있는 창도 그만큼 키우거나 줄인다. 그대로 두면 키운 글이 좁은 창에 갇힌다. 꽉 채운 창은 두고 본다.
    textChanged(before) {
      const ratio = ZOOM[textSize()] / (ZOOM[before] || 1);
      for (const [name, win] of open) {
        if (win.isDestroyed() || spare.has(name)) continue;
        const least = sized({ width: PAGES[name].minWidth || PAGES[name].width, height: PAGES[name].minHeight });
        win.setMinimumSize(least.width, least.height);
        if (win.isMaximized() || win.isMinimized()) continue;
        const { x, y, ...now } = win.getBounds(); const area = screen.getDisplayNearestPoint({ x, y }).workArea;
        const last = wished.get(win); // 화면에 막혀 덜 커졌으면 커지려던 크기에서 셈한다. 그사이 사람이 크기를 바꿨으면 그 크기에서
        const from = last && Math.abs(last.width - now.width) < 3 && Math.abs(last.height - now.height) < 3 ? last.wish : now;
        const wish = { width: from.width * ratio, height: from.height * ratio };
        const next = { width: Math.round(clamp(wish.width, least.width, area.width)), height: Math.round(clamp(wish.height, least.height, area.height)) };
        wished.set(win, { ...next, wish });
        win.setBounds({ x: Math.round(clamp(x, area.x, area.x + area.width - next.width)), y: Math.round(clamp(y, area.y, area.y + area.height - next.height)), ...next });
      }
    },
    pet: () => pet,
    showing: () => [...open].some(([name, w]) => !w.isDestroyed() && !spare.has(name) && (name !== 'quick' || w.isVisible())), // 사람이 열어 둔 창이 있는가
    get: (name) => open.get(name),
    refreshPet() { applyPet(); place(current()); },
    resetPet() { savePet(place(null)); },
    setRegions(list) {
      const ok = (n) => Number.isFinite(n) && Math.abs(n) < 5000;
      regions = (Array.isArray(list) ? list : []).slice(0, 40).filter((r) => r && [r.x, r.y, r.w, r.h].every(ok));
    },
    dragStart() { clearInterval(glide); glide = null; const c = screen.getCursorScreenPoint(); const b = pet.getBounds(); drag = { dx: c.x - b.x, dy: c.y - b.y }; clearTimeout(poll); tick(); },
    /* 놓기. 빠르게 던지면 조금 미끄러지다 멈춘다(화면 끝에서는 살짝 튕긴다). 미끄러지기 시작했으면 true.
       done은 자리를 잡은 뒤에 한 번 부른다. */
    dragEnd(how, done = () => {}) {
      if (!drag) return false;
      drag = null;
      const speed = (n) => (Number.isFinite(n) ? clamp(n, -2.4, 2.4) : 0);
      let vx = speed(how?.vx); let vy = speed(how?.vy);
      const settle = () => { clearInterval(glide); glide = null; if (pet.isDestroyed()) return; savePet(place(current())); done(); };
      if (Math.hypot(vx, vy) < THROW || getConfig().pet.lowPower) { settle(); return false; }
      const at = current(); const size = getConfig().pet.size;
      const area = screen.getDisplayNearestPoint({ x: Math.round(at.x + size / 2), y: Math.round(at.y + size / 2) }).workArea;
      const x1 = area.x + area.width - size; const y1 = area.y + area.height - size; const box = petBox();
      glide = setInterval(() => {
        if (pet.isDestroyed()) return settle();
        at.x += vx * 16; at.y += vy * 16; vx *= 0.9; vy *= 0.9;
        if (at.x < area.x || at.x > x1) { at.x = clamp(at.x, area.x, x1); vx *= -0.55; }
        if (at.y < area.y || at.y > y1) { at.y = clamp(at.y, area.y, y1); vy *= -0.55; }
        pet.setBounds({ x: Math.round(at.x - box.x), y: Math.round(at.y - box.y), ...PET });
        if (Math.hypot(vx, vy) < 0.08) settle();
      }, 16);
      return true;
    },
    // PC를 조작할 때 CE몽 창이 앞에 있으면 입력이 자기한테 들어간다. 잠깐 내려갔다가 끝나면 조용히 돌아온다.
    async stepAside() {
      const mine = [...open.values()].filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized());
      for (const w of mine) w.minimize();
      if (mine.length) await new Promise((r) => setTimeout(r, 350));
      return () => { for (const w of mine) if (!w.isDestroyed()) w.showInactive(); };
    },
    destroy() { quitting = true; keeper.close(); clearInterval(folded?.timer); for (const name of [...spare.keys()]) cool(name); clearTimeout(poll); clearInterval(glide); open.get('quick')?.destroy(); }
  };
}
module.exports = { createWindows, PET, PAGES, ZOOM };
