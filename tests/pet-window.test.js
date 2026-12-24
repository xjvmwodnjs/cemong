'use strict';
// 캐릭터를 끌고 던질 때 창이 어디에 멈추는지 본다. 화면 밖으로 사라지면 안 된다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWindows, PET } = require('../app/main/windows');
const { DEFAULTS } = require('../app/main/config');

function setup(t, { lowPower = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const config = structuredClone(DEFAULTS);
  Object.assign(config.pet, { x: 400, y: 400, size: 150, lowPower });
  let cursor = { x: 475, y: 475 };
  class Window extends EventEmitter {
    constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {}, isLoading: () => true }); this.bounds = { x: 0, y: 0, ...PET }; this.dead = false; }
    loadFile() { return Promise.resolve(); }
    setIgnoreMouseEvents() {} setAlwaysOnTop() {} hide() {}
    showInactive() { this.shown = true; }
    isVisible() { return Boolean(this.shown); }
    isDestroyed() { return this.dead; }
    getBounds() { return { ...this.bounds }; }
    setBounds(b) { Object.assign(this.bounds, b); }
  }
  const area = { x: 0, y: 0, width: 1000, height: 800 };
  const screen = Object.assign(new EventEmitter(), { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: () => ({ workArea: area }), getPrimaryDisplay: () => ({ workArea: area }) });
  const saved = [];
  const windows = createWindows({ BrowserWindow: Window, screen, getConfig: () => config, savePet: (at) => saved.push(at) });
  windows.createPet();
  windows.pet().webContents.emit('did-finish-load');
  t.after(() => windows.destroy());
  const grab = (x, y) => { windows.dragStart(); cursor = { x, y }; t.mock.timers.tick(20); };
  return { windows, saved, grab, tick: (ms) => t.mock.timers.tick(ms) };
}

test('살며시 놓으면 그 자리에 바로 앉는다', (t) => {
  const s = setup(t);
  let done = 0;
  s.grab(575, 525);
  assert.equal(s.windows.dragEnd({ vx: 0.2, vy: 0.1 }, () => { done += 1; }), false);
  assert.deepEqual([s.saved.at(-1), done], [{ x: 500, y: 450 }, 1]);
});

test('던지면 그 방향으로 미끄러지다 화면 안에서 멈추고, 멈춘 뒤에 한 번만 알린다', (t) => {
  for (const [vx, vy] of [[2, 0], [-9, -9], [99, 99]]) {
    t.mock.timers.reset();
    const s = setup(t);
    let done = 0;
    s.grab(575, 525);
    assert.equal(s.windows.dragEnd({ vx, vy }, () => { done += 1; }), true);
    assert.equal(done, 0);
    s.tick(3000);
    const at = s.saved.at(-1);
    assert.equal(done, 1);
    assert.equal(s.saved.length, 1);
    assert.ok(at.x >= 0 && at.x <= 850 && at.y >= 0 && at.y <= 650, JSON.stringify(at));
    assert.ok(Math.sign(at.x - 500) === Math.sign(vx), '던진 쪽으로 간다');
  }
});

test('날아가는 중에 다시 잡으면 손을 따라오고, 절전이거나 이상한 값이면 던지지 않는다', (t) => {
  const s = setup(t);
  let done = 0;
  s.grab(575, 525);
  s.windows.dragEnd({ vx: 2, vy: 0 }, () => { done += 1; });
  s.tick(32);
  s.grab(300, 300);
  s.tick(3000);
  assert.equal(done, 0, '잡힌 뒤에는 착지하지 않는다');
  assert.equal(s.windows.dragEnd({ vx: NaN, vy: Infinity }, () => { done += 1; }), false);
  assert.equal(s.windows.dragEnd({ vx: 2 }), false, '잡지 않았으면 던질 것도 없다');
  assert.equal(done, 1);
  t.mock.timers.reset();
  const low = setup(t, { lowPower: true });
  low.grab(575, 525);
  assert.equal(low.windows.dragEnd({ vx: 2, vy: 2 }), false);
});
