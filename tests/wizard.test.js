'use strict';
// 첫 실행 안내가 팀이 정해 둔 연결에 맞춰 단계를 바꾸는지 본다. 설정 파일을 받은 팀원이 처음 보는 화면이다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'settings', 'settings-wizard.js'), 'utf8');
const settle = () => new Promise((done) => { setImmediate(done); });
const LLM = { id: 'llm', purpose: 'llm', source: 'team', enabled: true, secrets: [{ set: false }] };
const MAIL = { id: 'mail', source: 'team', enabled: true, secrets: [{ set: false }] };

async function open(kind, items, more = {}) {
  const { ui } = createMiniDom();
  const part = (name) => () => ui.el('div', { className: name });
  Object.assign(ui, { petText: (x) => x, createMascotController: () => ({ destroy() {} }) });
  const saved = []; const marked = []; const ended = [];
  const window = {
    CEmongUI: ui,
    CEmongSettingsFields: { getPath: (o, p, d) => p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o) ?? d, textField: part('text'), radioCardsField: part('radio'), toggleField: part('toggle'), llmTestControl: part('talk-test'), CAPABILITY_ITEMS: [{ key: 'mail' }] },
    CEmongSettingsAi: { buildEasyAi: part('opencode') },
    CEmongSettingsHome: { buildScreenChoice: part('screen') },
    CEmongSettingsCast: { release() {}, buildCastPicker: part('cast') },
    CEmongSettingsTeam: { promise: part('promise') },
    CEmongSettingsConnections: { setRefresh() {}, connItem: (ctx, item) => ui.el('div', { className: 'link', dataset: { id: item.id } }) }
  };
  vm.runInNewContext(CODE, { window });
  const box = ui.el('div');
  window.CEmongSettingsWizard.renderWizard(box, { settings: { engine: { kind }, shortcut: { enabled: true, quick: 'Alt+Q' }, ...more }, guide: { mark: async (id) => marked.push(id) }, connections: { list: async () => ({ items }) }, savePatch: async (p) => saved.push(p), toast() {} }, (next) => ended.push(next));
  await settle();
  const press = async (text) => { box.querySelectorAll('button').find((b) => b.textContent === text).click(); await settle(); };
  return { box, saved, marked, ended, press, next: () => press('다음으로'), steps: () => box.querySelectorAll('.step-pill').map((x) => x.textContent), links: () => box.querySelectorAll('.link').map((x) => x.dataset.id) };
}

test('사내 LLM API로 대화하기로 했으면 그 연결의 칸을, 아니면 OpenCode 칸을 보여 준다', async () => {
  const api = await open('api', [LLM]);
  await api.next(); await api.next();
  assert.deepEqual(api.links(), ['llm']);
  assert.equal(api.box.querySelectorAll('.opencode').length, 0);
  assert.equal(api.box.querySelectorAll('.talk-test').length, 1);
  const own = await open('opencode', [LLM]);
  await own.next(); await own.next();
  assert.deepEqual(own.links(), []);
  assert.equal(own.box.querySelectorAll('.opencode').length, 1);
});

test('처음에는 꼭 필요한 세 가지만 묻고, 회사 시스템 로그인은 시작 준비 카드에 맡긴다', async () => {
  const login = { id: 'issue', source: 'team', enabled: true, login: { signedIn: false } };
  const w = await open('opencode', [MAIL, login]);
  assert.deepEqual(w.steps(), ['1. 친구 고르기', '2. 이름과 말투', '3. AI 연결']);
  assert.equal(w.box.querySelectorAll('.cast').length, 1);
  await w.next(); assert.deepEqual([w.box.querySelectorAll('.text').length, w.box.querySelectorAll('.radio').length], [1, 1]);
  await w.press('이전'); assert.equal(w.box.querySelectorAll('.cast').length, 1);
});

test('다 마치면 나를 부르는 법을 보여 주고, 그때 이미 마친 것으로 적는다. 첫 대화 단추는 대화창으로 간다', async () => {
  const w = await open('opencode', []);
  await w.next(); await w.next(); await w.press('{이름}{이랑/랑} 시작하기');
  assert.deepEqual(w.marked, ['first:on']); // 대화창의 첫걸음 카드가 이때부터 나온다
  assert.equal(JSON.stringify(w.saved), '[{"app":{"firstRunDone":true}}]');
  assert.deepEqual(w.box.querySelectorAll('.way-label').map((x) => x.textContent), ['바탕화면의 나를 눌러', 'Alt + Q', '파일은 내 위에 놓아 줘']);
  assert.deepEqual(w.ended, []);
  await w.press('{이름}{이랑/랑} 첫 대화 하기'); assert.deepEqual(w.ended, ['chat']);
  const off = await open('opencode', [], { shortcut: { enabled: false } });
  await off.next(); await off.next(); await off.press('{이름}{이랑/랑} 시작하기');
  assert.equal(off.box.querySelectorAll('.way-label').length, 2); // 단축키를 안 쓰면 알려 주지 않는다
});

test('건너뛰어도 첫걸음 카드는 나온다', async () => {
  const w = await open('opencode', []);
  await w.press('안내 건너뛰기');
  assert.deepEqual([w.marked, w.ended, w.saved.length], [['first:on'], [undefined], 1]);
});
