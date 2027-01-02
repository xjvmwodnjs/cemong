'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

const renderer = path.join(__dirname, '..', 'app', 'renderer');
const read = (file) => fs.readFileSync(path.join(renderer, file), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));
const defer = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

function screen(search = '', api) {
  const { doc, ui } = createMiniDom();
  const events = [], toasts = [];
  const on = (type, fn) => { if (type === 'data:changed') events.push(fn); };
  const window = { CEmongUI: ui, location: { search }, cemong: api ? { on, ...api } : undefined };
  Object.assign(ui, { showToast: (slot, text, kind) => toasts.push([text, kind]), createMascotController: () => ({}) });
  const context = vm.createContext({ window, document: doc, URLSearchParams, setTimeout, clearTimeout, crypto, console });
  const get = (id) => doc.getElementById(id);
  return { window, doc, toasts, get,
    load: (...files) => files.forEach((file) => vm.runInContext(read(file), context, { filename: file })),
    put(tag, id, parent = doc.body, attrs = {}) { return parent.appendChild(ui.el(tag, { id, ...attrs })); },
    async hear(kind) { events.forEach((fn) => fn({ kind })); await settle(); },
    sheet: () => doc.querySelectorAll('.sheet-cover').at(-1),
    async press(text, under = doc.body) {
      const btn = under.querySelectorAll('button').find((b) => b.textContent === text);
      assert.ok(btn, `단추 없음 ${text}`);
      btn.focus();
      btn.click();
      await settle();
    }
  };
}
async function entry(mode, api) {
  const s = screen(`?entry=${mode}`, api && { entry: api });
  for (const [tag, id] of [['div', 'entryState'], ['form', 'entryMain'], ['p', 'entryMessage'], ['button', 'entryCodeToggle'], ['button', 'entryLogout'], ['form', 'entryCodeForm']]) s.put(tag, id);
  s.get('entryCodeForm').hidden = true;
  s.put('input', 'entryCode', s.get('entryCodeForm'));
  s.put('button', 'entryCodeSend', s.get('entryCodeForm'));
  s.load('shared/mock-entry.js', 'entry/entry.js');
  await settle();
  return s;
}

const faces = [
  ['check', '확인하고 있어', undefined, '.entry-dots'],
  ['login', '회사 계정으로 들어와 줘', '회사 로그인', '회사에서 쓰는 계정'],
  ['new', '김담당, 처음 왔구나!', '들어가고 싶다고 알리기', '관리자 나관리, 오관리에게 알림이 가'],
  ['wait', '관리자가 확인하고 있어', '지금 다시 확인', '이 창은 닫아도 돼'],
  ['no', '아직은 들어올 수 없어', '다시 알리기', '관리자 나관리, 오관리에게 직접 물어봐'],
  ['offline', '회사 저장 서버에 닿지 않아', '다시 해 보기', '회사 네트워크'],
  ['old', '서버를 새 판으로 바꿔야 해', '다시 해 보기', '서버 담당자']
];
for (const [mode, title, action, detail] of faces) {
  test(`들어가기 창의 ${mode} 화면`, async () => {
    const s = await entry(mode);
    const box = s.get('entryState');
    assert.equal(box.querySelector('h1').textContent, title);
    assert.equal(s.get('entryMain').querySelector('button')?.textContent, action);
    if (detail.startsWith('.')) assert.ok(box.querySelector(detail));
    else assert.ok(box.textContent.includes(detail));
    if (mode === 'new') assert.equal(s.get('entryWord').getAttribute('maxlength'), '200');
    assert.equal(s.get('entryLogout').hidden, ['check', 'login'].includes(mode));
  });
}

test('회사 로그인 안내, 실패, 다시 누르기와 상태 변경', async () => {
  const login = defer();
  let step = 'login', calls = 0;
  const reads = [];
  const s = await entry('login', {
    view: async (fresh) => { reads.push(fresh); return { ok: true, step, sso: true }; },
    login: () => { calls += 1; return login.promise; }
  });
  const form = s.get('entryMain');
  s.get('entryCodeToggle').click();
  assert.match(s.get('entryMessage').textContent, /먼저 회사 로그인을/);
  assert.equal(s.get('entryCodeForm').hidden, true);
  form.dispatch('submit'); form.dispatch('submit');
  assert.equal(calls, 1);
  assert.equal(form.querySelector('button').disabled, true);
  assert.match(s.get('entryMessage').textContent, /브라우저에서 로그인을 마치면/);
  login.resolve({ ok: false, error: '회사의 로그인 화면을 열 수 없어.' });
  await settle();
  assert.equal(form.querySelector('button').disabled, false);
  assert.match(s.get('entryMessage').textContent, /열 수 없어/);
  step = 'wait';
  await s.hear('entry');
  form.dispatch('submit');
  await settle();
  assert.deepEqual(reads, [true, undefined, true]);
  assert.match(form.textContent, /지금 다시 확인/);
});

test('한마디 제출, 관리자 코드, 다른 계정', async () => {
  const s = await entry('new');
  const api = s.window.cemong.entry;
  const ask = api.ask;
  let sent;
  api.ask = (word) => { sent = word; return ask(word); };
  s.get('entryWord').value = ' 2그룹에서 같이 일해요 ';
  s.get('entryMain').dispatch('submit');
  await settle();
  assert.equal(sent, '2그룹에서 같이 일해요');
  assert.match(s.get('entryState').textContent, /관리자가 확인하고 있어/);
  s.get('entryLogout').click();
  await settle();
  assert.match(s.get('entryState').textContent, /회사 계정으로/);
  const n = await entry('no');
  n.get('entryCodeToggle').click();
  assert.equal(n.doc.activeElement, n.get('entryCode'));
  n.get('entryCode').value = '틀린 코드';
  n.get('entryCodeForm').dispatch('submit');
  await settle();
  assert.match(n.get('entryMessage').textContent, /맞는 코드가 아니야/);
  n.get('entryCode').value = 'CE-TEST';
  n.get('entryCodeForm').dispatch('submit');
  await settle();
  assert.match(n.get('entryState').textContent, /들어왔어/);
});

async function team(search) {
  const s = screen(search, { ledger: {}, app: {} });
  s.window.CEmongTeamMock = true;
  for (const [tag, id] of [['div', 'manage'], ['div', 'org'], ['button', 'tab-org'], ['span', 'org-count'], ['div', 'org-band'], ['button', 'tab-manage']]) s.put(tag, id);
  s.put('span', 'manage-count', s.get('tab-manage'));
  s.load('shared/mock-entry.js', 'team/mock-org.js', 'team/ledger-ui.js', 'team/org.js', 'team/org-join.js', 'team/manage-entry.js', 'team/manage.js');
  const L = s.window.CEmongLedger;
  L.goTab = async () => {};
  await L.org.load();
  await settle();
  return { ...s, L, api: s.window.cemong.entry };
}

test('관리 명단의 요청 답하기, 찾기, 추가, 확인 후 빼기', async () => {
  const s = await team('?entry=boss&org=boss');
  const box = s.get('manage');
  assert.equal(s.get('manage-count').textContent, '2');
  await s.L.manage.show();
  const card = box.querySelector('section');
  assert.match(card.textContent, /CE몽을 쓸 수 있는 사람.*기다리는 요청 2건.*회사 정보 기준.*2그룹에서 같이 일해요/);
  assert.equal(card.querySelectorAll('.mg-entry-row').length, 17);
  assert.match(card.textContent, /내 이름은 뺄 수 없어.*관리자는 뺄 수 없어.*기존 사이트의 명단/);
  const rank = /책임|선임/;
  assert.doesNotMatch(card.textContent, rank);
  await s.press('직급 보기', box);
  assert.match(box.querySelector('section').textContent, rank);
  s.L.manage.hide();
  assert.doesNotMatch(box.textContent, rank);
  await s.L.manage.show();
  assert.doesNotMatch(box.textContent, rank);
  for (const rest of box.querySelectorAll('section').filter((node) => node !== card && !card.contains(node))) assert.doesNotMatch(rest.textContent, rank);
  await s.press('거절', box);
  assert.equal(s.get('manage-count').textContent, '1');
  await s.press('허용', box);
  assert.equal(s.get('manage-count').textContent, '');
  assert.doesNotMatch(box.textContent, /기다리는 요청/);
  await s.press('더 보기', box);
  assert.equal(box.querySelectorAll('.mg-entry-row').length, 21);
  const find = box.querySelector('input');
  find.value = 'member3@people.example.internal';
  find.dispatch('input');
  assert.equal(box.querySelectorAll('.mg-entry-row').length, 1);
  await s.press('빼기', box);
  assert.match(s.sheet().textContent, /김담당3.*명단에서 뺄까/);
  await s.press('빼기', s.sheet());
  assert.match(box.textContent, /찾는 사람이 없어/);
  await s.press('사람 더하기', box);
  s.sheet().querySelector('textarea').value = 'new@people.example.internal, member1@people.example.internal\n잘못된 값';
  await s.press('더하기', s.sheet());
  assert.match(s.sheet().textContent, /1명을 더했어.*이미 명단에 있는 사람은 1명.*잘못된 값/);
  assert.equal((await s.api.list()).items.some((p) => p.id === 'new@people.example.internal' && p.state === 'in'), true);
});

test('모두 허용은 한 번 묻고 기다리는 요청만 처리한다', async () => {
  const s = await team('?entry=boss');
  await s.L.manage.show();
  await s.press('모두 허용');
  assert.equal((await s.api.view()).waiting, 2);
  await s.press('모두 허용', s.sheet());
  assert.equal((await s.api.view()).waiting, 0);
  assert.equal(s.sheet(), undefined);
});

test('명단을 쓰지 않거나 관리자가 아니면 명단을 요청하지 않는다', async () => {
  const s = await team('?entry=boss&org=boss');
  let reads = 0;
  s.api.list = async () => { reads += 1; return { ok: true, items: [] }; };
  for (const [on, boss] of [[false, true], [true, false]]) {
    s.api.view = async () => ({ ok: true, on, boss, waiting: 2 });
    await s.L.manage.show();
    assert.doesNotMatch(s.get('manage').textContent, /CE몽을 쓸 수 있는 사람|책임|선임/);
    assert.equal(s.get('manage-count').textContent, '');
  }
  assert.equal(reads, 0);
});

test('가입 요청에 회사 부서와 추천 조직이 나오고 다른 조직을 고를 수 있다', async () => {
  const s = await team('?entry=new&org=none');
  await s.L.orgKit.joinForm();
  const select = s.sheet().querySelector('select');
  assert.equal(select.value, 'g2');
  assert.match(s.sheet().textContent, /회사 정보에는 2그룹으로 나와. 다르면 바꿔 줘./);
  select.value = 'pa';
  select.dispatch('change');
  assert.match(s.sheet().textContent, /과제담당자/);
  s.doc.press('Escape');
  s.api.suggest = async () => ({ ok: true, at: { unit: '', dept: '기획부' } });
  await s.L.orgKit.joinForm();
  assert.equal(s.sheet().querySelector('select').value, 'pa');
  assert.match(s.sheet().textContent, /회사 정보에는 기획부로 나와/);
  s.doc.press('Escape');
  s.api.suggest = async () => { throw new Error('다시 연결하는 중'); };
  await s.L.orgKit.joinForm();
  assert.equal(s.sheet().querySelector('select').value, 'pa');
  assert.doesNotMatch(s.sheet().textContent, /회사 정보에는/);
});

test('팀 단추는 동료 창을 열고 대화의 선택을 유지한다', async () => {
  let status = { waiting: 2, fresh: 3 };
  const opened = [];
  const s = screen('', { peers: { status: async () => status, open: async (at) => { opened.push({ ...at }); return { ok: true }; } } });
  const buttons = ['chat', 'todos', 'feeds'].map((name) => s.put('button', `tab-${name}`, s.doc.body, { className: 'tab-btn', dataset: { tab: name } }));
  const panels = Object.fromEntries(['chat', 'todos', 'feeds'].map((name) => [name, s.put('section', name)]));
  const team = s.put('button', 'btnChatTeam');
  const badge = s.put('span', 'badgeChatTeam', team);
  assert.match(read('chat/index.html'), /<button id="btnChatTeam" type="button" aria-label=/);
  s.load('chat/chat-view.js', 'chat/chat-team.js');
  s.window.CEmongChatView.createTabs({ buttons, panels, onShown() {} }).show('chat');
  await settle();
  assert.equal(badge.textContent, '5');
  status = { off: true };
  await s.hear('peers');
  assert.ok(badge.classList.contains('hidden'));
  team.click();
  await settle();
  assert.deepEqual(opened, [{}]);
  assert.equal(buttons[0].getAttribute('aria-selected'), 'true');
  assert.equal(panels.chat.hidden, false);
  assert.equal(panels.todos.hidden, true);
  buttons[0].dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(s.doc.activeElement, buttons[2]);
});
