'use strict';
// 곧 열 것 같은 창을 미리 만들어 두는 규칙. 빨라지더라도 처음부터 새로 여는 것과 결과가 같아야 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWindows } = require('../app/main/windows');
const { DEFAULTS } = require('../app/main/config');

function setup(t, { lowPower = false, firstRunDone = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const config = structuredClone(DEFAULTS);
  Object.assign(config.pet, { x: 400, y: 400, size: 150, lowPower });
  config.app.firstRunDone = firstRunDone;
  const made = [];
  const failing = { next: false };
  let cursor = { x: 5, y: 5 };
  class Window extends EventEmitter {
    constructor(o) {
      super(); made.push(this); this.o = o; this.sent = []; this.loading = true; this.bounds = { x: 0, y: 0, width: o.width, height: o.height };
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send: (...a) => this.sent.push(a), isLoading: () => this.loading });
    }
    loadFile(file) { this.file = file; return failing.next ? Promise.reject(new Error('못 읽음')) : Promise.resolve(); }
    ready() { this.loading = false; this.webContents.emit('did-finish-load'); this.emit('ready-to-show'); }
    show() { this.shown = true; this.shows = (this.shows || 0) + 1; } showInactive() { this.shown = true; } hide() { this.shown = false; } focus() { this.focused = true; }
    destroy() { this.dead = true; this.emit('closed'); }
    isVisible() { return Boolean(this.shown); } isMinimized() { return false; } isDestroyed() { return Boolean(this.dead); }
    setIgnoreMouseEvents() {} setAlwaysOnTop() {} getBounds() { return { ...this.bounds }; } setBounds(b) { Object.assign(this.bounds, b); } setPosition(x, y) { this.at = [x, y]; }
  }
  const area = { x: 0, y: 0, width: 1600, height: 900 };
  const screen = Object.assign(new EventEmitter(), { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: () => ({ workArea: area }), getPrimaryDisplay: () => ({ workArea: area }) });
  const windows = createWindows({ BrowserWindow: Window, screen, getConfig: () => config, savePet() {} });
  windows.createPet(); made[0].ready();
  t.after(() => windows.destroy());
  return { windows, made, failing, config, tick: (ms) => t.mock.timers.tick(ms), point(x, y) { cursor = { x, y }; t.mock.timers.tick(700); } };
}

test('캐릭터에 마우스를 올리면 대화창을 안 보이게 만들어 두고, 열면 그 창이 바로 뜬다', (t) => {
  const s = setup(t);
  s.windows.setRegions([{ x: 75, y: 190, w: 150, h: 150 }]);
  s.tick(700);
  assert.equal(s.made.length, 1, '멀리 있을 때는 만들지 않는다');
  s.point(475, 475);
  assert.equal(s.made.length, 2);
  const chat = s.made[1];
  chat.ready();
  assert.equal(chat.isVisible(), false);
  assert.equal(s.windows.openPage('chat'), chat);
  assert.deepEqual([chat.isVisible(), chat.focused, s.made.length], [true, true, 2]);
  assert.ok(chat.at, '열 때의 캐릭터 옆자리에 놓는다');
  s.tick(600000);
  assert.equal(chat.isDestroyed(), false, '열린 창은 버리지 않는다');
});

test('아직 그리는 중에 열면 다 그린 뒤 한 번만 뜨고, 알릴 것은 화면이 뜬 뒤에 전한다', (t) => {
  const s = setup(t);
  assert.equal(s.windows.warm('chat'), true);
  assert.equal(s.windows.warm('chat'), false, '두 번 만들지 않는다');
  s.windows.openWith('chat', 'chat:prefill', { text: '안녕' });
  const chat = s.made[1];
  assert.deepEqual([chat.isVisible(), chat.sent.length], [false, 0]);
  chat.ready();
  assert.equal(chat.shows, 1);
  assert.deepEqual(chat.sent, [['chat:prefill', { text: '안녕' }]]);
});

test('안 열면 버리고, 설정이나 자료가 통째로 바뀌면 미리 만든 창을 쓰지 않는다', (t) => {
  const s = setup(t);
  s.windows.warm('settings'); s.windows.warm('chat');
  const [, settings, chat] = s.made;
  s.tick(60000);
  assert.deepEqual([settings.isDestroyed(), chat.isDestroyed()], [true, false]);
  s.windows.send('data:changed', { kind: 'todo' });
  assert.equal(chat.isDestroyed(), false);
  s.windows.send('data:changed', { kind: 'all' });
  assert.equal(chat.isDestroyed(), true, '내 데이터를 지운 뒤에 옛 대화가 보이면 안 된다');
  s.windows.warm('team');
  s.windows.send('settings:changed', {});
  assert.equal(s.made[3].isDestroyed(), true);
  const open = s.windows.openPage('team');
  open.ready();
  s.windows.send('settings:changed', {});
  assert.equal(open.isDestroyed(), false, '보고 있는 창은 그대로 둔다');
});

test('절전이거나 첫 실행 안내가 남아 있으면 미리 만들지 않고, 모르는 이름도 만들지 않는다', (t) => {
  for (const o of [{ lowPower: true }, { firstRunDone: false }]) {
    t.mock.timers.reset();
    const s = setup(t, o);
    assert.equal(s.windows.warm('chat'), false);
    assert.equal(s.made.length, 1);
  }
  t.mock.timers.reset();
  const s = setup(t);
  for (const name of ['quick', 'constructor', '../x']) assert.equal(s.windows.warm(name), false);
});

test('미리 만들다 실패한 창은 남겨 두지 않아서, 열 때 새로 만든 창이 제대로 뜬다', async (t) => {
  const s = setup(t);
  t.mock.method(console, 'error', () => {});
  s.failing.next = true;
  s.windows.warm('chat');
  await new Promise((r) => { setImmediate(r); });
  assert.equal(s.made[1].isDestroyed(), true);
  s.failing.next = false;
  s.windows.openWith('chat', 'chat:prefill', { text: '안녕' });
  s.made[2].ready();
  assert.deepEqual([s.made.length, s.made[2].shows, s.made[2].sent], [3, 1, [['chat:prefill', { text: '안녕' }]]]);
});

test('글자를 키우면 창도 그만큼 커지고, 열려 있던 창도 따라 바뀐다. 화면보다 커지지는 않는다', (t) => {
  const s = setup(t);
  for (const part of ['isMaximized', 'isMinimized']) Object.getPrototypeOf(s.made[0])[part] = function check() { return Boolean(this[part === 'isMaximized' ? 'max' : 'min']); };
  Object.getPrototypeOf(s.made[0]).setMinimumSize = function least(w, h) { this.least = [w, h]; };
  const chat = s.windows.openPage('chat'); const team = s.windows.openPage('team'); team.max = true;
  s.config.app.textSize = 'xlarge'; s.windows.textChanged('normal');
  assert.deepEqual([chat.bounds.width, chat.bounds.height, chat.least], [525, 800, [450, 600]]);
  assert.deepEqual([team.bounds.width, team.least], [1100, [1075, 700]], '꽉 채운 창은 크기를 그대로 둔다');
  s.config.app.textSize = 'normal'; s.windows.textChanged('xlarge');
  assert.deepEqual([chat.bounds.width, chat.bounds.height], [420, 640]);
  // 화면에 막혀 덜 커진 창도 되돌리면 처음 크기가 된다. 사람이 그사이 줄인 창은 그 크기에서 셈한다
  chat.bounds.height = 800;
  s.config.app.textSize = 'xlarge'; s.windows.textChanged('normal');
  assert.equal(chat.bounds.height, 900);
  s.config.app.textSize = 'normal'; s.windows.textChanged('xlarge');
  assert.equal(chat.bounds.height, 800);
  s.config.app.textSize = 'xlarge'; s.windows.textChanged('normal'); chat.bounds.height = 800;
  s.config.app.textSize = 'normal'; s.windows.textChanged('xlarge');
  assert.equal(chat.bounds.height, 640);
  s.config.app.textSize = 'xlarge'; const settings = s.windows.openPage('settings');
  assert.deepEqual([settings.o.width, settings.o.height, settings.o.minWidth], [775, 900, 650]); // 화면 높이 900을 넘지 않는다
  s.config.app.textSize = '엉뚱한 값'; s.windows.textChanged('normal');
  assert.equal(chat.bounds.width, 420);
});
