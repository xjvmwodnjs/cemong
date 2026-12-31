'use strict';
// 켜져 있는데 캐릭터만 화면에서 사라지는 일을 막는다. 여기 있는 경우는 모두 진짜 앱에서 되풀이해 본 것이다(docs/CHARACTER.md "사라지면").
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWindows, PET } = require('../app/main/windows');
const { DEFAULTS } = require('../app/main/config');

const area = { x: 0, y: 0, width: 1000, height: 800 };
const FULL = 0.2; // 캐릭터가 제대로 그려졌을 때 칠해진 몫
const EMPTY = 0.02; // 그림자만 남았을 때

function setup(t, { visible = true, alwaysOnTop = true, late = false } = {}) { // late: 창을 만든 직후에는 아직 불러오기를 시작하지도 않았다
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const said = [];
  t.mock.method(console, 'warn', (...a) => said.push(a.join(' ')));
  const config = structuredClone(DEFAULTS);
  Object.assign(config.pet, { x: 400, y: 400, size: 150, visible, alwaysOnTop });
  config.app.firstRunDone = true;
  const made = [];
  class Window extends EventEmitter {
    constructor(options) {
      super(); made.push(this); this.options = options; this.bounds = { x: 0, y: 0, width: options.width, height: options.height }; this.top = Boolean(options.alwaysOnTop); this.levels = []; this.reloads = 0; this.filled = late ? 0 : FULL; this.hiddenPage = false;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, sent: [], send: (...a) => this.webContents.sent.push(a), isLoading: () => !late && !this.loaded, invalidate() {},
        reload: () => { this.reloads += 1; this.filled = FULL; }, executeJavaScript: async () => this.hiddenPage,
        capturePage: async () => { const bits = Buffer.alloc(400); for (let i = 0; i < 100 * this.filled; i += 1) bits[i * 4 + 3] = 255; return { getSize: () => ({ width: 10, height: 10 }), toBitmap: () => bits }; } });
    }
    loadFile(file) { this.file = file; return Promise.resolve(); }
    ready() { this.loaded = true; this.webContents.emit('did-finish-load'); this.emit('ready-to-show'); }
    setIgnoreMouseEvents() {}
    setAlwaysOnTop(on, level) { this.top = on; this.levels.push(level); }
    isAlwaysOnTop() { return this.top; }
    show() { this.shown = true; this.mini = false; } showInactive() { this.show(); } focus() { this.focused = true; }
    hide() { this.shown = false; this.emit('hide'); } minimize() { this.mini = true; this.emit('minimize'); } restore() { this.mini = false; }
    isVisible() { return Boolean(this.shown) && !this.mini; } isMinimized() { return Boolean(this.mini); } isDestroyed() { return Boolean(this.dead); }
    destroy() { this.dead = true; this.emit('closed'); }
    close() { let stop = false; this.emit('close', { preventDefault() { stop = true; } }); if (!stop) this.destroy(); }
    getBounds() { return { ...this.bounds }; } setBounds(b) { Object.assign(this.bounds, b); } setPosition(x, y) { Object.assign(this.bounds, { x, y }); }
  }
  const screen = Object.assign(new EventEmitter(), { getCursorScreenPoint: () => ({ x: 5, y: 5 }), getDisplayNearestPoint: () => ({ workArea: area }), getPrimaryDisplay: () => ({ workArea: area }) });
  const app = new EventEmitter(); const power = new EventEmitter();
  const windows = createWindows({ BrowserWindow: Window, screen, app, power, getConfig: () => config, savePet: (at) => Object.assign(config.pet, at) });
  windows.createPet(); if (!late) made[0].ready();
  t.after(() => windows.destroy());
  const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
  return { windows, made, config, screen, app, power, said, settle, tick: (ms) => t.mock.timers.tick(ms), pet: () => windows.pet() };
}
const inside = (w) => w.bounds.x + PET.width / 2 >= 0 && w.bounds.x + PET.width / 2 <= area.width && w.bounds.y + PET.height / 2 <= area.height;

test('막 만들어 아직 빈 창을 고장으로 보고 다시 불러오지 않는다', async (t) => {
  const s = setup(t, { late: true });
  await s.settle(); s.tick(700); await s.settle();
  assert.deepEqual([s.made[0].reloads, s.said], [0, []]);
  s.made[0].ready(); s.made[0].filled = FULL; s.tick(6 * 60000); await s.settle();
  s.made[0].destroy(); s.tick(700); s.tick(1500); await s.settle(); s.tick(700); await s.settle(); // 다시 만든 창도 같다
  assert.deepEqual([s.made.length, s.pet().reloads], [2, 0]);
});

test('Alt+F4로는 닫히지 않고, 그래도 없어지면 다시 만들어 있던 자리에 앉힌다', (t) => {
  const s = setup(t);
  s.pet().close();
  assert.equal(s.pet().isDestroyed(), false);
  const at = { ...s.pet().bounds };
  s.pet().destroy(); s.tick(700);
  assert.equal(s.made.length, 1, '앱이 끝나는 중일 수 있어 바로 만들지 않는다');
  s.tick(1500);
  assert.equal(s.made.length, 2);
  s.pet().ready(); s.tick(700);
  assert.deepEqual([s.pet().isVisible(), s.pet().bounds], [true, at]);
  s.pet().minimize(); s.tick(700);
  assert.equal(s.pet().isVisible(), true, '다시 만든 창도 지킨다');
  s.windows.destroy();
  s.pet().close();
  assert.equal(s.pet().isDestroyed(), true, '앱을 끌 때는 닫힌다');
  s.tick(10000);
  assert.equal(s.made.length, 2);
});

test('바깥에서 최소화하거나 숨기면 돌아오지만, 사람이 숨긴 것은 그대로 둔다', (t) => {
  const s = setup(t);
  for (const how of ['minimize', 'hide']) { s.pet()[how](); s.tick(700); assert.equal(s.pet().isVisible(), true, how); }
  assert.equal(s.said.length, 2, '까닭을 기록에 남긴다');
  s.config.pet.visible = false; s.windows.applyPet(); s.tick(20000);
  assert.equal(s.pet().isVisible(), false);
  s.config.pet.visible = true; s.windows.applyPet();
  assert.equal(s.pet().isVisible(), true);
});

test('화면을 다시 불러오는 사이에 숨기기를 골라도 바로 숨는다', (t) => {
  const s = setup(t); s.pet().loaded = false; s.config.pet.visible = false; s.windows.applyPet();
  assert.equal(s.pet().isVisible(), false); s.pet().ready(); assert.equal(s.pet().isVisible(), false);
});

test('다른 창 뒤로 밀리면 다시 맨 위로 온다. 작업 표시줄에 묶이는 단계는 쓰지 않는다', (t) => {
  const s = setup(t);
  s.pet().top = false; s.tick(3000);
  assert.equal(s.pet().top, true);
  assert.ok(!s.pet().levels.some((l) => ['floating', 'torn-off-menu', 'modal-panel', 'main-menu', 'status', undefined].includes(l)), '전체 화면 창이 있으면 작업 표시줄과 함께 맨 아래로 내려간다');
  const calls = s.pet().levels.length; s.tick(30000);
  assert.equal(s.pet().levels.length, calls, '멀쩡할 때는 다른 창 위로 끼어들지 않는다');
  const free = setup((t.mock.timers.reset(), t), { alwaysOnTop: false });
  free.tick(5000);
  assert.equal(free.pet().top, false, '맨 위를 끈 사람의 창은 올리지 않는다');
});

test('화면 밖으로 나가면 돌아오고, 모니터가 빠졌다 돌아오면 앉혀 둔 자리로 간다. 옮기는 중에는 건드리지 않는다', (t) => {
  const s = setup(t); const at = { ...s.pet().bounds };
  s.pet().setBounds({ x: -9000, y: -9000 }); s.tick(3000);
  assert.deepEqual(s.pet().bounds, at);
  Object.assign(area, { width: 500, height: 400 }); s.screen.emit('display-metrics-changed');
  assert.ok(inside(s.pet()));
  Object.assign(area, { width: 1000, height: 800 }); s.screen.emit('display-added');
  assert.deepEqual(s.pet().bounds, at);
  s.windows.dragStart(); s.pet().setBounds({ x: 3000, y: 3000 });
  const held = s.said.length; s.tick(5000);
  assert.equal(s.said.length, held);
});

test('그래픽 장치가 다시 시작되거나 절전에서 돌아온 뒤 그림이 비어 있으면 화면을 다시 불러온다', async (t) => {
  const s = setup(t);
  const look = async () => { s.tick(6500); await s.settle(); };
  s.pet().filled = 0; await look();
  assert.equal(s.pet().reloads, 0, '막 켜져서 그림을 읽는 중일 때는 기다린다');
  s.pet().filled = FULL; s.tick(20000); await look();
  assert.equal(s.pet().reloads, 0, '그림이 있으면 그대로 둔다');
  for (const shake of [() => s.app.emit('child-process-gone', {}, { type: 'GPU' }), () => s.power.emit('resume'), () => s.power.emit('unlock-screen'), () => s.screen.emit('display-added')]) {
    const n = s.pet().reloads; s.pet().filled = EMPTY; shake(); await look();
    assert.equal(s.pet().reloads, n + 1);
  }
  const n = s.pet().reloads; s.pet().filled = EMPTY; s.app.emit('child-process-gone', {}, { type: 'Utility' }); await look();
  assert.equal(s.pet().reloads, n);
  s.tick(5 * 60000); await s.settle();
  assert.equal(s.pet().reloads, n + 1, '까닭을 몰라도 5분 안에는 알아챈다');
  s.power.emit('lock-screen'); s.pet().filled = EMPTY; s.tick(11 * 60000); await s.settle();
  assert.equal(s.pet().reloads, n + 1, '잠긴 화면에서는 보지 않는다');
});

test('다른 프로그램이 계속 숨기면 끝없이 다투지 않는다', (t) => {
  const s = setup(t); let shows = 0;
  const w = s.pet(); const show = w.showInactive.bind(w); w.showInactive = () => { shows += 1; show(); w.hide(); };
  w.hide(); s.tick(60000);
  assert.ok(shows <= 8, String(shows));
  assert.equal(s.said.length <= 2, true);
});

test('캐릭터를 누르면 대화창이 열리고 다시 누르면 접힌다. 접은 창은 자리와 쓰던 글을 그대로 들고 돌아온다', async (t) => {
  const s = setup(t);
  assert.equal(await s.windows.toggleChat(), true);
  const chat = s.made[1]; chat.ready();
  assert.equal(chat.isVisible(), true);
  chat.setPosition(33, 44);
  assert.equal(await s.windows.toggleChat(), false);
  assert.deepEqual([chat.isVisible(), chat.isDestroyed(), s.windows.showing()], [false, false, true]);
  assert.equal(await s.windows.toggleChat(), true);
  assert.deepEqual([s.made.length, chat.isVisible(), chat.bounds.x, chat.bounds.y], [2, true, 33, 44]);
  await s.windows.toggleChat();
  s.windows.send('settings:changed', {});
  assert.equal(chat.isDestroyed(), false, '설정이 바뀌어도 쓰던 글을 버리지 않는다');
  s.tick(600000);
  assert.ok(chat.webContents.sent.some(([name]) => name === 'chat:tidy'), '오래 접혀 있으면 쓰던 것이 없는지 화면에 묻는다');
  s.pet().setBounds({ x: 0, y: 0 });
  await s.windows.toggleChat();
  assert.notDeepEqual([chat.bounds.x, chat.bounds.y], [33, 44], '그사이 캐릭터를 옮겼으면 옆자리로 온다');
  await s.windows.toggleChat(); chat.close(); s.tick(1200000);
  assert.equal(await s.windows.toggleChat(), true);
  assert.equal(s.made.length, 3, '닫힌 뒤에는 새로 연다');
});

test('최소화했거나 다른 창에 완전히 가려진 대화창은 접지 않고 앞으로 가져온다', async (t) => {
  const s = setup(t);
  await s.windows.toggleChat(); const chat = s.made[1]; chat.ready();
  chat.minimize();
  assert.equal(await s.windows.toggleChat(), true);
  assert.equal(chat.isVisible(), true);
  chat.hiddenPage = true; chat.focused = false;
  assert.equal(await s.windows.toggleChat(), true);
  assert.deepEqual([chat.isVisible(), chat.focused], [true, true]);
  chat.hiddenPage = false;
  assert.equal(await s.windows.toggleChat(), false);
  // 응답이 없는 대화창도 눌러서 접을 수 있다
  await s.windows.toggleChat(); chat.webContents.executeJavaScript = () => new Promise(() => {});
  const folding = s.windows.toggleChat(); const twice = s.windows.toggleChat(); s.tick(500);
  assert.deepEqual([await folding, await twice, chat.isVisible()], [false, false, false]);
  await s.windows.toggleChat(); const n = chat.webContents.sent.length; s.tick(1200000);
  assert.equal(chat.webContents.sent.slice(n).some(([name]) => name === 'chat:tidy'), false, '다시 연 창을 치우려 들지 않는다');
});
