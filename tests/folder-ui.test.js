'use strict';
// 폴더 맡기기의 화면: 입력창의 단추, 맡은 동안 떠 있는 줄, 카드의 "묻지 않고 고치기"
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMiniDom } = require('./helpers/minidom');
const { createFolderController } = require('../app/renderer/chat/chat-folder');
const { registerFolderIpc } = require('../app/main/folder');
const { folderTalk } = require('./helpers/folder');

async function setup(t, options) {
  const { doc, ui } = createMiniDom(); const button = doc.createElement('button'); const slot = doc.createElement('div'); const toasts = []; const heard = {}; let picked = 0;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const wait = async () => { do await tick(); while (button.disabled); await tick(); }; // 폴더를 여는 동안은 단추가 잠겨 있다. PC가 바빠도 끝날 때까지 본다
  const s = await folderTalk(t, {}, { open: false, ...options });
  const channels = new Map(); registerFolderIpc((name, fn) => channels.set(name, fn), { folder: s.work, BrowserWindow: { fromWebContents: () => null } });
  const call = (name) => async () => channels.get(`folder:${name}`)(undefined, { sender: {} });
  const api = { folder: Object.fromEntries(['status', 'pick', 'close', 'ask', 'openCode'].map((n) => [n, call(n)])), on: (name, fn) => { heard[name] = fn; } };
  const ctrl = createFolderController({ api, ui, button, slot, onPicked: () => { picked += 1; }, onToast: (text, kind) => toasts.push([text, kind]) });
  await wait();
  const press = async (label) => { const b = slot.querySelectorAll('.btn').find((x) => x.textContent === label); assert.ok(b, label); b.dispatch('click'); await wait(); };
  return { ...s, wait, ctrl, button, slot, toasts, heard, press, picked: () => picked, click: async () => { button.dispatch('click'); await wait(); } };
}

test('폴더를 고르면 이름과 그만두는 단추가 보이고, 다시 누르면 놓는다', async (t) => {
  const s = await setup(t);
  assert.deepEqual([s.button.classList.contains('hidden'), s.slot.classList.contains('hidden')], [false, true]);
  await s.click(); assert.deepEqual([s.work.active(), s.picked(), s.button.getAttribute('aria-pressed')], [true, 1, 'true']);
  assert.match(s.slot.textContent, /일감고칠 때마다 물어볼게/);
  await s.press('그만 맡기기'); assert.deepEqual([s.work.active(), s.slot.classList.contains('hidden')], [false, true]);
  await s.click(); await s.click(); assert.equal(s.work.active(), false);
});

test('묻지 않고 고치는 중이면 그렇게 보이고 한 번에 돌아온다. 화면에서는 묻지 않기를 켤 수 없다', async (t) => {
  const s = await setup(t); await s.click();
  s.work.setTrust(true); s.heard['data:changed']({ kind: 'folder' }); await s.wait();
  assert.match(s.slot.textContent, /묻지 않고 하는 중/); await s.press('다시 묻기'); assert.equal(s.work.trust(), false); assert.match(s.slot.textContent, /고칠 때마다/);
});

test('고르지 않거나, 맡을 수 없거나, OpenCode가 없으면 무엇 때문인지 알린다', async (t) => {
  const none = await setup(t, { folderWork: { pickDir: async () => '' } }); await none.click(); assert.deepEqual(none.toasts, [], '스스로 닫은 창은 오류가 아니다');
  const wide = await setup(t, { folderWork: { pickDir: async () => 'C:\\' } }); await wide.click(); assert.match(wide.toasts[0][0], /드라이브 전체/);
  const s = await setup(t); await s.click(); await s.press('OpenCode로 열기'); assert.match(s.toasts[0][0], /OpenCode를 못 찾았어/);
  const good = await setup(t, { folderWork: { openCode: async (dir) => ({ ok: dir.endsWith('일감') }) } }); await good.click(); await good.press('OpenCode로 열기'); assert.match(good.toasts[0][0], /가리거나 되돌릴 수 없어/);
});

test('설정이 끄면 단추도 숨긴다', async (t) => {
  const s = await setup(t, { change: (c) => { c.capabilities.folder = false; } });
  assert.equal(s.button.classList.contains('hidden'), true);
});
