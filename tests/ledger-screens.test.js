'use strict';
// 과제 장부를 쓰는 화면들: 빠른 창의 "#과제 한 줄"과 설정의 "팀 보관함". 진짜 장부에 이어 붙이고 화면만 흉내 낸다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMiniDom } = require('./helpers/minidom');
const { makeTeam, makeApp } = require('./helpers/ledger');
const { registerLedgerIpc } = require('../app/main/ledger/ipc');
const { createQuickLine } = require('../app/renderer/quick/quick-line');
const { aliasProblem } = require('../app/main/team/alias');

// preload가 하는 일(이름을 요청으로 바꾸기)을 그대로 흉내 낸 api
function apiFor(app, shown = []) {
  const handlers = new Map();
  registerLedgerIpc((name, fn) => handlers.set(name, fn), { ledger: app.app, bus: app.bus, show: (at) => shown.push(at) });
  const call = (name, p = {}) => Promise.resolve(handlers.get(name)(p, {}));
  return { status: () => call('ledger:status'), sync: () => call('ledger:sync'), info: () => call('ledger:info'), setInfo: (p) => call('ledger:setInfo', p), projects: (f) => call('ledger:projects', f), complete: (p) => call('ledger:complete', p), parse: (l) => call('ledger:parse', l), addLine: (l) => call('ledger:addLine', l),
    erase: (id) => call('ledger:erase', id), show: (at) => call('ledger:reveal', at), mine: () => call('ledger:mine'), eraseMine: () => call('ledger:eraseMine') };
}
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (what, run) => { for (let i = 0; i < 100; i += 1) { if (run()) return; await wait(20); } assert.fail(what); };

async function quick(t) {
  const team = makeTeam(t);
  const a = makeApp(t, { teamDir: team.dir });
  const ledger = a.app.get();
  await ledger.addProject({ name: '고객A 신규 샘플', customer: '고객A' });
  await ledger.addProject({ name: '고객A 평가 자료', customer: '고객A' });
  const { ui } = createMiniDom();
  const box = ui.el('section');
  const input = { value: '', focus() {} };
  const shown = [];
  const acts = [];
  const line = createQuickLine({ ui, input, box, api: { ledger: apiFor(a, shown), app: { openSettings: (n) => shown.push(n) } }, act: (n) => acts.push(n), waitMs: 0 });
  const type = async (value) => { input.value = value; line.update(); await wait(30); };
  const button = (text) => box.querySelectorAll('button').find((b) => b.textContent.includes(text));
  return { a, ledger, line, box, input, type, button, shown, acts, records: () => ledger.search({}).items };
}

test('빠른 창: #을 치면 과제를 고르고, 저장될 글을 본 뒤 엔터를 한 번 더 눌러야 넣는다', async (t) => {
  const q = await quick(t);
  await q.type('#고객A');
  assert.equal(q.box.querySelectorAll('.ql-pick').length, 2);
  const at = () => q.box.querySelectorAll('.ql-pick').findIndex((n) => n.classList.contains('is-on'));
  assert.equal(at(), 0);
  assert.equal(q.line.key({ key: 'ArrowDown', preventDefault() {} }), true);
  assert.equal(at(), 1);
  q.line.key({ key: 'ArrowDown', preventDefault() {} });
  assert.equal(at(), 0, '끝에서 처음으로 돌아온다');
  const first = q.box.querySelectorAll('.ql-pick')[0].querySelectorAll('strong')[0].textContent;
  await q.line.enter();
  assert.equal(q.input.value, `#${first} `);
  await wait(30);
  assert.match(q.box.textContent, /남길 말을 적어 줘/);

  await q.type('#고객A 신규 샘플 김민수 책임이 장비 점검으로 12/30까지 밀릴 우려가 있대 010-1234-5678');
  assert.equal(q.box.querySelectorAll('.ql-mask').length, 2, '이름과 전화번호가 가려진 모습을 보여 준다');
  assert.match(q.box.textContent, /위험/);
  assert.match(q.box.textContent, /12\/30까지/);
  assert.equal(q.records().length, 0, '보여 주기만 하고 넣지 않았다');
  await q.line.enter();
  assert.equal(q.records().length, 0, '첫 엔터는 확인만 한다');
  assert.ok(q.button('한 번 더'));
  await q.line.enter();
  const [r] = q.records();
  assert.equal(r.kind, 'risk');
  assert.doesNotMatch(r.title + r.text, /김민수|010-/);
  assert.equal(q.input.value, '');
  assert.deepEqual(q.acts, ['munch']);
  q.button('볼래').click();
  await wait(10);
  assert.deepEqual(q.shown, [{ record: r.id }]);
  q.button('되돌리기').click();
  await until('취소하면 거둔다', () => q.records().length === 0);
});

test('빠른 창: 미리보기 뒤에 글을 고치면 다시 보여 주기 전에는 넣지 않는다', async (t) => {
  const q = await quick(t);
  await q.type('#고객A 평가 자료 결정: 세로형으로 보내기로 함');
  await q.line.enter();
  q.input.value = '#고객A 평가 자료 결정: 가로형으로 보내기로 함'; // 고친 것이 아직 화면에 안 나온 때
  q.line.update();
  await q.line.enter();
  assert.equal(q.records().length, 0);
  await wait(30);
  assert.match(q.box.textContent, /가로형/);
  await q.line.enter();
  await q.line.enter();
  assert.deepEqual(q.records().map((r) => [r.kind, r.title]), [['decision', '가로형으로 보내기로 함']]);
});

test('빠른 창: 사적인 글, 모르는 과제, 저장소가 없을 때를 말로 알려 준다', async (t) => {
  const q = await quick(t);
  await q.type('#고객A 평가 자료 이번 달 급여 명세서 정리');
  assert.ok(q.box.querySelectorAll('.is-error').length, q.box.textContent);
  await q.line.enter(); await q.line.enter();
  assert.equal(q.records().length, 0);
  await q.type('#없는과제 내용');
  assert.equal(q.box.querySelectorAll('.ql-pick').length, 2, '고를 수 있게 모두 보여 준다');
  assert.equal(q.line.update(), true);
  await wait(30);
  q.input.value = '#없는과제 내용 살리기';
  await q.line.look();
  q.box.querySelectorAll('.ql-pick')[0].click();
  assert.match(q.input.value, /^#고객A \S+ \S+ 내용 살리기$/, '적던 내용은 그대로 두고 과제만 바꾼다');
  await q.type('평소 질문');
  assert.equal(q.line.open(), false);
  q.a.config.team.dir = '';
  await q.type('#고객A');
  assert.match(q.box.textContent, /팀 폴더가 아직 연결 안 됐어/);
  q.button('설정 열기').click();
  assert.deepEqual(q.shown, ['team']); // 설정 첫 화면이 아니라 바로 그 자리로
});

// 설정 화면의 스크립트는 window에 붙는다. 진짜 장부에 이은 가짜 window로 부른다.
async function settings(t, { policy = { locked: {} } } = {}) {
  const team = makeTeam(t);
  const a = makeApp(t, { teamDir: team.dir });
  const dom = createMiniDom();
  const listeners = [];
  const root = { cemong: { ledger: apiFor(a), on: (_c, cb) => listeners.push(cb) }, CEmongUI: dom.ui };
  global.window = root; // settings-fields.js도 window가 있으면 거기에 붙는다
  t.after(() => { delete global.window; });
  for (const file of ['settings-fields', 'settings-team']) { const key = require.resolve(`../app/renderer/settings/${file}`); delete require.cache[key]; require(key); }
  const toasts = [];
  const ctx = {
    settings: a.config, policy, toast: (m) => toasts.push(m), openScreen: () => {}, pickFolder: async () => '', copyText: async () => ({ ok: true }),
    savePatch: async (patch) => {
      if (patch.team && 'alias' in patch.team) { const why = aliasProblem(a.config, patch.team.alias); if (why) { toasts.push(why); return false; } }
      for (const [k, v] of Object.entries(patch)) a.config[k] = { ...a.config[k], ...v };
      return true;
    }
  };
  const makeCard = (id, title, desc, ...children) => dom.ui.el('section', { id }, dom.ui.el('h2', { text: title }), dom.ui.el('p', { text: desc }), ...children);
  return { a, team, root, ctx, toasts, listeners, makeCard, ui: dom.ui };
}
const byId = (node, id) => node.findAll((n) => n.id === id)[0];
const withText = (node, text) => node.querySelectorAll('button').find((b) => b.textContent.includes(text));

test('설정 팀 보관함: 별명은 사람 이름이면 거절하고, 처음 정한 사람이 관리자가 된다', async (t) => {
  const s = await settings(t);
  await s.a.app.get().addProject({ name: '고객A 신규 샘플' });
  const card = s.root.CEmongSettingsTeam.buildTeam(s.ctx, s.makeCard);
  await until('상태가 나온다', () => /연결돼 있어/.test(card.textContent));
  assert.match(card.textContent, /절대 담지 않는 것/);
  assert.match(card.textContent, /지금 보이는 이름 · 설계 담당/);
  const alias = byId(card, 'field-team-alias');
  alias.focus = () => {};
  alias.value = '김민수 책임';
  alias.dispatch('change');
  await wait(20);
  assert.match(s.toasts.at(-1), /사람 이름/);
  assert.equal(s.a.config.team.alias, '설계 담당');
  alias.value = '측정 담당';
  alias.dispatch('change');
  await until('새 별명이 보인다', () => /지금 보이는 이름 · 측정 담당/.test(card.textContent));

  await until('팀 전체 설정이 나온다', () => byId(card, 'field-ledger-name'));
  byId(card, 'field-ledger-name').value = '공정 1팀';
  byId(card, 'field-ledger-months').value = '36';
  withText(card, '정하고 관리자 되기').click();
  await until('저장된다', () => /공정 1팀에 연결돼 있어/.test(card.textContent));
  assert.doesNotMatch(card.textContent, /보낼 것|지우는 중/);
  assert.deepEqual(s.a.app.get().info(), { schema: 1, name: '공정 1팀', managers: ['ua'], keepMonths: 36 });
  assert.match(card.textContent, /너는 이 보관함의 관리자야/);

  // 다른 팀원에게는 보기만 된다
  const other = makeApp(t, { teamDir: s.team.dir, id: 'ub', alias: '검사 담당' });
  await other.app.sync();
  s.root.cemong.ledger = apiFor(other);
  const view = s.root.CEmongSettingsTeam.buildTeam({ ...s.ctx, settings: other.config }, s.makeCard);
  await until('다른 사람 화면', () => byId(view, 'field-ledger-name'));
  assert.equal(byId(view, 'field-ledger-name').disabled, true);
  assert.equal(withText(view, '팀 설정 저장'), undefined);
});

test('설정 팀 보관함: 묻지 않고 담을 과제를 더하고 빼며, 팀이 잠근 값은 바꿀 수 없다', async (t) => {
  const s = await settings(t, { policy: { locked: { 'ledger.store': 'folder', 'team.alias': '' } } });
  const { id } = await s.a.app.get().addProject({ name: '고객A 신규 샘플' });
  const card = s.root.CEmongSettingsTeam.buildTeam(s.ctx, s.makeCard);
  await until('과제 고르기가 나온다', () => card.querySelectorAll('select').length);
  const [select] = card.querySelectorAll('select');
  select.value = id;
  select.dispatch('change');
  await until('더해진다', () => withText(card, '빼기'));
  assert.deepEqual(s.a.config.ledger.auto, [id]);
  withText(card, '빼기').click();
  await until('빠진다', () => !withText(card, '빼기'));
  assert.deepEqual(s.a.config.ledger.auto, []);
  assert.equal(byId(card, 'field-team-alias').disabled, true);
  assert.ok(card.findAll((n) => n.getAttribute('name') === 'radio-ledger-store').every((n) => n.disabled));
});

test('내 데이터: 보존 기간은 숫자로 저장하고, 남긴 기록 거두기는 두 번 물은 뒤 팀 파일에서도 지운다', async (t) => {
  const s = await settings(t);
  const ledger = s.a.app.get();
  const { id } = await ledger.addProject({ name: '고객A 신규 샘플' });
  await ledger.addRecord({ project: id, kind: 'progress', title: '시료 투입 시작' });
  const keep = s.root.CEmongSettingsTeam.keepDaysRow(s.ctx);
  const [select] = keep.querySelectorAll('select');
  select.value = '180';
  select.dispatch('change');
  await wait();
  assert.equal(s.a.config.app.keepDays, 180);
  const row = s.root.CEmongSettingsTeam.eraseMineRow(s.ctx);
  await until('개수가 보인다', () => withText(row, '기록 1개 모두 거두기'));
  withText(row, '모두 거두기').click();
  await until('한 번 더 묻는다', () => withText(row, '응, 모두 거둘래'));
  assert.match(s.team.raw(), /시료 투입 시작/);
  withText(row, '응, 모두 거둘래').click();
  await until('거둔다', () => row.classList.contains('hidden'));
  assert.doesNotMatch(s.team.raw(), /시료 투입 시작/);
  assert.match(s.toasts.at(-1), /모두 거뒀어/);

  // 다 보내고 다 지운 뒤에는 "지우는 중"이 화면에 남지 않는다. 앱은 바뀔 때마다 data 소식을 낸다.
  const card = s.root.CEmongSettingsTeam.buildTeam(s.ctx, s.makeCard);
  s.a.bus.on('data', (p) => s.listeners.forEach((cb) => cb(p)));
  const { id: second } = await ledger.addRecord({ project: id, kind: 'progress', title: '두 번째 투입' });
  await ledger.eraseRecord(second);
  await wait(400);
  await until('상태가 새로 나온다', () => /연결돼 있어/.test(card.textContent) && !/보낼 것|지우는 중/.test(card.textContent));
});
