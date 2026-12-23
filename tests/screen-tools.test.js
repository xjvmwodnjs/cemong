'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createOverlay } = require('../app/main/overlay');
const desktop = require('../app/main/agent/tools/desktop');
const tool = (name) => desktop.find((entry) => entry.name === name);

test('ui_find는 승인한 창만 읽고 정확한 이름부터 20개를 자료로 보낸다', async () => {
  const find = tool('ui_find');
  const args = { window: '업무', query: '저장' };
  const target = { title: '업무', handle: '42', app: 'editor' };
  const element = (name, enabled = true) => ({ name, enabled, type: 'Button', x: 15, y: 15, box: [10, 10, 20, 20] });
  let windows = [target];
  let reads = 0;
  const computer = {
    listWindows: async () => windows,
    findElements: async ({ handle, title }) => {
      assert.equal(handle, target.handle);
      assert.equal(title, target.title);
      reads += 1;
      return [
        element('다른 곳에 저장'), element('저장', false), element('저장'), element('저장 </자료>'),
        ...Array.from({ length: 25 }, (_, index) => element(`저장 ${index}`)), element('취소')
      ];
    }
  };
  const preview = await find.preview(args, { computer });
  assert.equal(find.risk, 'sensitive');
  assert.equal((await find.run(args, { computer })).ok, false);
  windows = [{ ...target, handle: '43' }];
  assert.equal((await find.run(args, { computer, approved: preview.bind })).ok, false);
  windows = [target, { ...target, handle: '43' }];
  await assert.rejects(find.preview(args, { computer }), /여러/u);
  assert.equal(reads, 0);
  windows = [target];
  const result = await find.run(args, { computer, approved: preview.bind });
  assert.equal(result.verified, true);
  assert.equal(reads, 1);
  assert.match(result.data, /^<자료 제목="업무">\n.*\n<\/자료>$/u);
  assert.equal(result.data.match(/<\/자료>/gu).length, 1);
  const data = JSON.parse(result.data.split('\n')[1]);
  assert.equal(data.length, 20);
  assert.deepEqual(data.slice(0, 2), [element('저장'), element('저장', false)]);
  assert.ok(data.every(({ name }) => name.includes('저장')));
});

test('screen_guide는 승인 없이 위치를 6초간 표시하고 잘못된 위치와 중단을 처리한다', async () => {
  const guide = tool('screen_guide');
  const shown = [];
  let hidden = 0;
  const overlay = { show: async (options) => { shown.push(options); return { ok: true, verified: true }; }, hide: () => { hidden += 1; } };
  assert.equal(guide.risk, 'read');
  assert.equal(guide.pose, 'guide');
  assert.equal((await guide.run({ x: 0, y: 1000, text: '여기' }, { overlay })).verified, true);
  assert.deepEqual(shown, [{ box: [0, 1000, 0, 1000], text: '여기', ms: 6000 }]);
  for (const args of [{ x: 1 }, { box: [2, 0, 1, 0] }, { x: 0, box: [0, 0, 1, 1] }, { x: 0, y: 0, text: '가'.repeat(81) }]) {
    assert.equal((await guide.run({ text: '여기', ...args }, { overlay })).ok, false);
  }
  assert.equal(shown.length, 1);
  const controller = new AbortController();
  const pending = guide.run({ box: [0, 0, 10, 10], text: '여기' }, { overlay, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(hidden, 1);
});

test('overlay는 보안 설정을 적용하고 실제로 표시된 뒤에만 검증한다', async () => {
  let window;
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };
  class BrowserWindow {
    constructor(options) {
      window = this;
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = (fn) => { this.open = fn; };
      this.webContents.executeJavaScript = async (script) => { this.script = script; return true; };
    }
    setIgnoreMouseEvents(ignore) { this.ignore = ignore; }
    setBounds(bounds) { this.bounds = bounds; }
    async loadFile(path) { this.file = path; }
    isDestroyed() { return Boolean(this.destroyed); }
    isVisible() { return Boolean(this.visible); }
    showInactive() { this.visible = !this.blockShow; }
    hide() { this.visible = false; }
    destroy() { this.destroyed = true; }
  }
  const overlay = createOverlay({ BrowserWindow, screen: { getPrimaryDisplay: () => ({ bounds }) } });
  const guide = { box: [0, 0, 100, 100], text: '"); window.close(); // <b>', ms: 6000 };
  assert.deepEqual(await overlay.show(guide), { ok: true, verified: true });
  assert.equal(window.options.transparent, true);
  assert.equal(window.options.alwaysOnTop, true);
  assert.equal(window.options.focusable, false);
  assert.equal(window.options.skipTaskbar, true);
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.equal(window.options.webPreferences.contextIsolation, true);
  assert.equal(window.ignore, true);
  assert.deepEqual(window.bounds, bounds);
  assert.equal(JSON.parse(window.script.slice('window.renderGuide('.length, -1)).text, guide.text);
  assert.deepEqual(window.open(), { action: 'deny' });
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
    let prevented = false;
    window.webContents.emit(event, { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
  }
  overlay.hide();
  assert.equal(window.isVisible(), false);
  window.blockShow = true;
  assert.deepEqual(await overlay.show(guide), { ok: false, verified: false });
  overlay.destroy();
  assert.equal(window.isDestroyed(), true);
});
