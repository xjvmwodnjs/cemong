'use strict';
// 문서의 상태 줄과 미리 보기 창: 모습마다 맞는 말과 단추, 저장하지 않은 것을 닫기 전에 묻기, 글자만 그리기
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');
const { createPapersController, lineOf } = require('../app/renderer/chat/chat-papers');

const wait = () => new Promise(setImmediate);
const doc = (more) => ({ on: true, id: 'd1', name: '보고.docx', kind: 'docx', step: '"결론" 쓰는 중', running: false, dirty: false, saved: false, ...more });

test('모습마다 할 수 있는 것만 단추로 보인다', () => {
  assert.equal(lineOf({ on: false }), null);
  assert.deepEqual(lineOf(doc({ running: true, dirty: true })).buttons.map((b) => b[0]), ['보기']);
  assert.deepEqual(lineOf(doc({ dirty: true })).buttons.map((b) => b[0]), ['보기', '저장', '닫기']);
  assert.deepEqual(lineOf(doc({ saved: true })).buttons.map((b) => b[0]), ['열기', '폴더에서 보기', '닫기']);
});

test('저장하지 않은 문서는 닫기 전에 묻고, 보안 문서는 저장하기 전에 한 번 더 묻는다', async () => {
  const { ui } = createMiniDom(); const slot = ui.el('div'); const did = []; const toasts = [];
  const papers = { state: async () => ({ ok: true, item: doc({ dirty: true }) }), close: async () => { did.push('close'); return { ok: true }; }, save: async (sure) => { did.push(['save', sure]); return sure ? { ok: true, file: 'C:\\문서\\보고.docx' } : { ok: false, sealed: true, error: '보안이 없는 파일이 돼.' }; } };
  const c = createPapersController({ api: { papers }, ui, slot, onToast: (m) => toasts.push(m) }); await wait();
  const press = async (name) => { const b = slot.querySelectorAll('button').find((x) => x.textContent === name); assert.ok(b, name); b.click(); await wait(); };
  await press('닫기'); assert.deepEqual(did, []); assert.match(slot.textContent, /저장하지 않고 닫을까/);
  await press('그대로 두기'); assert.match(slot.textContent, /아직 저장 안 했어/);
  await press('저장'); assert.match(slot.textContent, /보안이 없는 파일/); await press('저장');
  assert.deepEqual(did, [['save', undefined], ['save', true]]); assert.match(toasts[0], /보고\.docx/);
  c.draw(doc({ dirty: true, step: '다시' })); await press('닫기'); await press('닫기'); assert.equal(did.at(-1), 'close');
  c.draw({ on: false }); assert.equal(slot.textContent, '');
});

test('미리 보기는 제목, 목록, 표, 시트, 쪽을 글자로만 그린다', async () => {
  const { ui, document } = createMiniDom(); const ids = {};
  for (const id of ['paperName', 'paperStep', 'paperActions', 'paperDid', 'paperDidTitle', 'paperDidList', 'paperTabs', 'paperBody']) ids[id] = ui.el('div', { id });
  const window = { CEmongUI: ui }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/renderer/papers/papers.js'), 'utf8'), { window, document });
  let item = doc({ dirty: true, did: ['한 곳 바꿨어'], blocks: [{ type: 'h', level: 1, text: '<b>제목</b>' }, { type: 'li', level: 0, ordered: true, text: '하나' }, { type: 'li', level: 0, ordered: true, text: '둘' }, { type: 'table', rows: [['공정', '수율'], ['노광', '97.3%']] }] });
  const view = window.CEmongPaperView.createPaperView({ api: { view: async () => ({ ok: true, item }) }, doc: { getElementById: (id) => ids[id], title: '' } });
  await view.refresh();
  assert.match(ids.paperBody.textContent, /<b>제목<\/b>하나둘공정수율노광97\.3%/); assert.equal(ids.paperBody.querySelectorAll('b').length, 0);
  assert.deepEqual(ids.paperBody.querySelectorAll('[data-n]').map((n) => n.getAttribute('data-n')), ['1', '2']); assert.match(ids.paperStep.textContent, /아직 저장하지 않았어/); assert.equal(ids.paperDidTitle.textContent, '고친 것 1가지');
  item = doc({ id: 'd2', saved: true, blocks: [{ type: 'sheet', name: '가', rows: [['1', '2']] }, { type: 'sheet', name: '나', rows: [['셋']], cut: true }] }); await view.refresh();
  assert.match(ids.paperBody.textContent, /AB112/); ids.paperTabs.querySelectorAll('button')[1].click(); assert.match(ids.paperBody.textContent, /A1셋뒤가 더 있어/);
  assert.deepEqual(ids.paperActions.querySelectorAll('button').map((b) => b.textContent), ['문서 열기', '폴더에서 보기']);
  item = doc({ id: 'd3', blocks: [{ type: 'slide', n: 1, title: '첫 쪽', blocks: [{ type: 'p', text: '글' }] }] }); await view.refresh(); assert.match(ids.paperBody.textContent, /1쪽첫 쪽글/);
  assert.equal(window.CEmongPaperView.column(27), 'AB');
});
