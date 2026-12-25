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

async function open(kind, items) {
  const { ui } = createMiniDom();
  const part = (name) => () => ui.el('div', { className: name });
  Object.assign(ui, { petText: (x) => x, createMascotController: () => ({ destroy() {} }) });
  const saved = [];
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
  window.CEmongSettingsWizard.renderWizard(box, { settings: { engine: { kind } }, connections: { list: async () => ({ items }) }, savePatch: async (p) => saved.push(p), toast() {} }, () => {});
  await settle();
  const press = async (text) => { box.querySelectorAll('button').find((b) => b.textContent === text).click(); await settle(); };
  return { box, saved, press, next: () => press('다음으로'), steps: () => box.querySelectorAll('.step-pill').map((x) => x.textContent), links: () => box.querySelectorAll('.link').map((x) => x.dataset.id) };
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

test('로그인이나 키가 필요한 팀 연결이 있을 때만 "회사 시스템" 단계가 생긴다', async () => {
  const done = { ...MAIL, id: 'done', secrets: [{ set: true }] };
  const login = { id: 'issue', source: 'team', enabled: true, login: { signedIn: false } };
  const off = { ...MAIL, id: 'off', enabled: false };
  const mine = { ...MAIL, id: 'mine', source: 'user' };
  assert.equal((await open('opencode', [done, off, mine])).steps().length, 4);
  const w = await open('opencode', [done, MAIL, login, off, mine]);
  assert.deepEqual(w.steps().slice(3), ['4. 회사 시스템', '5. 도와줄 범위']);
  await w.next(); await w.next(); await w.next();
  assert.deepEqual(w.links(), ['mail', 'issue']);
  await w.next();
  await w.press('{이름}{이랑/랑} 시작하기');
  assert.equal(JSON.stringify(w.saved), '[{"app":{"firstRunDone":true}}]');
});
