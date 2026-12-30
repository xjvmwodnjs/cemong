'use strict';
// 창 관리. 캐릭터 창은 투명하고 항상 위에 있지만, 캐릭터 몸과 말풍선 말고는 클릭이 아래 창으로 지나간다.
const path = require('node:path');

const PET = { width: 300, height: 340 };
const THROW = 1.1; // 이보다 빠르게(px/ms) 놓으면 던진 것으로 본다
const PAGES = {
  chat: { file: 'chat/index.html', width: 420, height: 640, minWidth: 360, minHeight: 480, frame: false },
  quick: { file: 'quick/index.html', width: 440, height: 102, minHeight: 96, maxHeight: 520, frame: false,
    skipTaskbar: true, alwaysOnTop: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false },
  settings: { file: 'settings/index.html', width: 620, height: 720, minWidth: 520, minHeight: 560, frame: true },
  team: { file: 'team/index.html', width: 1100, height: 760, minWidth: 860, minHeight: 560, frame: true }
};
// 곧 열 것 같으면 안 보이게 미리 만들어 둔다. 이만큼 안 열면 버린다(메모리를 오래 잡지 않게).
const SPARE_MS = { chat: 180000, settings: 60000, team: 60000 };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

function createWindows({ BrowserWindow, screen, getConfig, savePet, icon, prepare = () => {}, keepQuick = () => false,
  onQuickOpen = () => {}, onSessionEnd = () => {} }) {
  const prefs = { preload: path.join(__dirname, '../preload/preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false };
  const page = (file) => path.join(__dirname, '../renderer', file);
  const open = new Map();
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

  // 마우스 위치를 직접 확인해 클릭 통과를 정한다. 파일을 끌고 오는 중에도 동작해야 해서 이 방식을 쓴다.
  function tick() {
    if (!pet || pet.isDestroyed()) return;
    let next = 600;
    if (pet.isVisible()) {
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
    const cfg = getConfig().pet;
    pet = new BrowserWindow({ ...PET, show: false, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, focusable: true, alwaysOnTop: cfg.alwaysOnTop, title: 'CE몽', icon, webPreferences: { ...prefs, backgroundThrottling: true } });
    harden(pet);
    pet.on('session-end', onSessionEnd); // 윈도우를 끌 때는 정상 종료를 기다려 주지 않는다
    pet.setIgnoreMouseEvents(true);
    applyPet();
    pet.loadFile(page('pet/index.html'));
    pet.webContents.on('did-finish-load', () => { place(cfg.x === null ? null : { x: cfg.x, y: cfg.y }); if (getConfig().pet.visible) pet.showInactive(); });
    screen.on('display-removed', () => place(current()));
    screen.on('display-metrics-changed', () => { if (!drag) place(current()); });
    tick();
    return pet;
  }
  function applyPet() {
    const cfg = getConfig().pet;
    pet.setAlwaysOnTop(cfg.alwaysOnTop, 'floating');
    if (!pet.webContents.isLoading()) { if (cfg.visible) pet.showInactive(); else pet.hide(); }
  }

  function openPage(name) {
    if (name === 'quick') return openQuick('menu');
    if (!Object.hasOwn(PAGES, name)) return null;
    const old = open.get(name);
    if (old && !old.isDestroyed()) {
      if (!spare.has(name)) { if (old.isMinimized()) old.restore(); old.show(); old.focus(); return old; }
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
    const win = new BrowserWindow({ ...size, show: false, backgroundColor: '#f6fbf8', title: 'CE몽', icon, webPreferences: prefs });
    harden(win);
    if (name === 'chat') win.on('focus', prepare);
    win.loadFile(page(file)).catch((e) => { if (quitting || win.isDestroyed()) return; console.error(`[${name}]`, e.message); win.destroy(); }); // 못 뜬 창을 남겨 두면 다음에 열 때도 안 보인다
    win.once('ready-to-show', () => { painted.add(win); if (!spare.has(name)) win.show(); });
    win.on('closed', () => { if (open.get(name) !== win) return; open.delete(name); clearTimeout(spare.get(name)); spare.delete(name); });
    open.set(name, win);
    return win;
  }
  function besidePet(win) { // 대화창은 캐릭터 옆에 연다
    if (!pet || !pet.isVisible()) return;
    const { width, height } = PAGES.chat;
    const at = current();
    const area = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }).workArea;
    const left = at.x - width - 12;
    const x = left >= area.x ? left : at.x + getConfig().pet.size + 12;
    win.setPosition(Math.round(clamp(x, area.x, area.x + area.width - width)), Math.round(clamp(at.y + getConfig().pet.size - height, area.y, area.y + area.height - height)));
  }
  // 곧 열 것 같은 창을 안 보이게 미리 만든다. 절전이거나 첫 실행 안내가 남아 있으면 하지 않는다.
  function warm(name) {
    if (quitting || !Object.hasOwn(SPARE_MS, name) || open.has(name) || getConfig().pet.lowPower || !getConfig().app.firstRunDone) return false;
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
    const win = new BrowserWindow({ ...size, show: false, backgroundColor: '#f6fbf8', title: 'CE몽', icon, webPreferences: prefs });
    harden(win);
    open.set('quick', win);
    win.on('focus', prepare);
    win.on('blur', () => { if (!keepQuick()) hideQuick(); });
    win.on('close', (e) => { if (!quitting) { e.preventDefault(); hideQuick(); } });
    win.on('closed', () => { quickLoaded = false; quickSource = null; open.delete('quick'); });
    win.webContents.on('did-finish-load', () => { quickLoaded = true; revealQuick(win); });
    win.loadFile(page(file)).catch((e) => { if (!quitting) console.error('[quick]', e.message); if (!win.isDestroyed()) win.destroy(); });
    return win;
  }
  function openQuick(source) {
    const win = prewarmQuick();
    quickSource = source;
    prepare();
    revealQuick(win);
    warm('chat'); // 짧게 묻다가 대화창으로 넘어가는 일이 많다
    return win;
  }

  return {
    focused: (name) => { const w = open.get(name); return Boolean(w && !w.isDestroyed() && w.isFocused()); },
    createPet, openPage, openWith, warm, send, applyPet, layout, openQuick, hideQuick, prewarmQuick,
    toggleQuick(source) { if (quickSource || open.get('quick')?.isVisible()) hideQuick(); else openQuick(source); },
    resizeQuick(height) {
      const win = open.get('quick');
      if (!win) return false;
      const { x, y } = win.getBounds();
      const area = screen.getDisplayNearestPoint({ x, y }).workArea;
      // setSize는 크기를 못 바꾸게 만든 창을 늘리기만 하고 줄이지 못한다. 폭도 잴 때마다 1씩 늘어나 정해 둔 값을 쓴다.
      win.setBounds({ x, y: win.isVisible() ? clamp(y, area.y, area.y + area.height - height) : y, width: PAGES.quick.width, height });
      return true;
    },
    pet: () => pet,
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
    destroy() { quitting = true; for (const name of [...spare.keys()]) cool(name); clearTimeout(poll); clearInterval(glide); open.get('quick')?.destroy(); }
  };
}
module.exports = { createWindows, PET, PAGES };
