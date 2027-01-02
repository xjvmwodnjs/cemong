'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

function show({ locked = {}, scope = 'pick' } = {}) {
  const { ui } = createMiniDom();
  const window = { CEmongUI: ui };
  for (const file of ['settings-fields.js', 'settings-folder.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/renderer/settings', file), 'utf8'), { window });
  }
  const patches = [];
  const ctx = {
    settings: { folder: { scope, places: ['C:\\새일|only|read'] }, files: { allowedDirs: ['C:\\예전일'] }, capabilities: { files: false } },
    policy: { locked },
    pickFolder: async () => 'C:\\일감',
    savePatch: async (patch) => { patches.push(JSON.parse(JSON.stringify(patch))); return true; }
  };
  const box = window.CEmongSettingsFolder.buildFolder(ctx, (_id, title, desc, ...children) => ui.el('article', {}, title, desc, ...children));
  const button = (text) => box.querySelectorAll('button').find((b) => b.textContent.startsWith(text));
  return { box, button, patches };
}

test('모든 폴더는 페이지에서 확인하고, 허락하면 파일 찾기도 함께 켠다', async () => {
  const view = show();
  assert.match(view.box.textContent, /내 PC 폴더/);
  view.button('이 PC의 모든 폴더').click();
  assert.deepEqual(view.patches, []);
  view.button('취소').click();
  assert.equal(view.button('모든 폴더 허락하기'), undefined);
  view.button('이 PC의 모든 폴더').click();
  view.button('모든 폴더 허락하기').click();
  assert.deepEqual(view.patches, [{ folder: { scope: 'all' }, capabilities: { files: true } }]);
  view.button('정해 둔 폴더만').click();
  assert.deepEqual(view.patches.at(-1), { folder: { scope: 'list' }, capabilities: { files: true } });
});

test('한 목록에서 폴더를 보고 읽기와 아래 폴더 설정을 바꾼다. 새 폴더는 새 목록에 쓴다', async () => {
  const view = show();
  assert.match(view.box.textContent, /C:\\예전일.*C:\\새일/);
  const select = view.box.querySelector('select[aria-label="새일에서 할 수 있는 일"]');
  select.value = 'yes'; select.dispatch('change');
  assert.deepEqual(view.patches.at(-1), { folder: { places: ['C:\\새일|only'] } });
  view.button('폴더 더하기').click();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(view.patches.at(-1), { folder: { places: ['C:\\새일|only|read', 'C:\\일감'] } });
  assert.match(view.box.querySelector('details').textContent, /묻지 않고 고치기를 고를 수 있게/);
});

test('팀이 정한 폴더와 읽고 고치는 설정은 잠금 표시를 하고 바꾸지 못한다', () => {
  const view = show({ locked: { 'folder.scope': 'pick', 'folder.places': [], 'files.allowedDirs': [], 'folder.run': false, 'folder.trust': false } });
  assert.equal(view.button('이 PC의 모든 폴더').disabled, true);
  assert.equal(view.button('폴더 더하기').disabled, true);
  assert.ok(view.box.querySelectorAll('select').every((s) => s.disabled));
  assert.ok(view.box.querySelectorAll('button').filter((b) => b.textContent === '빼기').every((b) => b.disabled));
  assert.equal(view.box.querySelectorAll('input').filter((i) => i.disabled).length, 2);
  assert.match(view.box.textContent, /팀에서 정한 값이야/);
});
