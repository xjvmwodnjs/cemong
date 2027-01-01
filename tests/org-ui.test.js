'use strict';
// 팀 창의 조직 탭과 "보이는 곳". 진짜 화면 파일을 가짜 조직(mock-org.js)에 이어 누르고 적어 본다. 서버의 규칙은 tests/org-server.test.js가 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

const TEAM = path.join(__dirname, '..', 'app', 'renderer', 'team');
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };

async function screen(how, { tab = true } = {}) {
  const { doc, ui } = createMiniDom();
  const [toasts, tabs, heard] = [[], [], []];
  Object.assign(ui, { createMascotController: () => ({ setState() {}, destroy() {} }), showToast: (slot, text, kind) => toasts.push([text, kind]) });
  for (const [tag, id] of [['div', 'org'], ['button', 'tab-org'], ['span', 'org-count'], ['div', 'org-band'], ['div', 'toastSlot']]) doc.body.appendChild(ui.el(tag, { id, className: id === 'tab-org' ? 'hidden' : '' }));
  const synced = [];
  const window = { CEmongUI: ui, CEmongZoom: { rect: () => ({ right: 200, bottom: 40, top: 20 }), view: () => ({ width: 1100, height: 760 }) }, location: { search: how ? `?org=${how}` : '' },
    cemong: { ledger: { sync: async () => synced.push(1) }, on: (name, fn) => heard.push(fn) } };
  const context = vm.createContext({ window, document: doc, URLSearchParams, crypto, setTimeout, clearTimeout, console });
  for (const f of ['../shared/seek.js', 'mock-org.js', 'ledger-ui.js', 'org.js']) vm.runInContext(fs.readFileSync(path.join(TEAM, f), 'utf8'), context, { filename: f });
  const L = window.CEmongLedger;
  L.goTab = async (name) => { tabs.push(name); if (name === 'org') await L.org.show(); };
  await L.org.load();
  if (tab) await L.org.show();
  const last = () => doc.querySelectorAll('.sheet-cover').at(-1);
  const all = (root = doc.body) => root.querySelectorAll('button');
  return {
    L, doc, window, toasts, tabs, api: window.cemong.org, box: doc.getElementById('org'), band: doc.getElementById('org-band'), tab: doc.getElementById('tab-org'),
    text: () => doc.getElementById('org').textContent, sheet: () => last()?.textContent || '', node: () => last(), hear: async (p) => { heard.forEach((fn) => fn(p)); await new Promise((r) => setTimeout(r, 230)); await settle(); },
    async press(label, { root, nth = 0 } = {}) { const b = all(root || last() || doc.body).filter((x) => x.textContent === label)[nth]; assert.ok(b, `"${label}" 단추가 없음: ${(root || last() || doc.body).textContent}`); b.click(); await settle(); },
    has: (label, root = doc.getElementById('org')) => all(root).some((x) => x.textContent === label),
    menu: () => doc.querySelectorAll('.pop-item').map((x) => x.textContent)
  };
}
const change = async (node, value) => { if (value !== undefined) node.value = value; node.dispatch('change'); await settle(); };

test('조직을 켜지 않은 팀에는 탭도 띠도 보이지 않고, 과제에도 보이는 곳이 붙지 않는다', async () => {
  const s = await screen('', { tab: false });
  assert.ok(s.tab.classList.contains('hidden'));
  assert.ok(s.band.classList.contains('hidden'));
  assert.equal(s.L.org.on(), false);
  assert.equal(s.L.org.place('p1', { id: 'pa', can: true }), null);
  assert.equal(s.L.org.field(), null);
  const o = await screen('off');
  assert.ok(!o.tab.classList.contains('hidden'), '중앙 담당자는 켜는 법을 본다');
  assert.match(o.text(), /python serve\.py org on/);
});

test('자리가 없으면 띠에서 바로 신청하고, 누가 확인하는지와 무엇이 보이는지를 미리 읽는다', async () => {
  const s = await screen('none', { tab: false });
  assert.match(s.band.textContent, /아직 내 자리가 없어서 내가 만든 과제만 보여/);
  assert.equal(s.L.org.field().value(), undefined);
  await s.press('자리 신청하기', { root: s.band });
  assert.deepEqual(s.tabs, ['org']);
  assert.match(s.sheet(), /우리 파트의 과제와, 그룹이나 팀 전체에 연 과제가 보여/);
  assert.match(s.sheet(), /그 파트의 파트장, 위의 조직장, 중앙 담당자 가운데 한 분이 확인해/);
  assert.match(s.sheet(), /로그인 이름이 함께 보여/);
  const radios = s.node().querySelectorAll('input').filter((x) => x.getAttribute('type') === 'radio');
  assert.deepEqual(s.node().querySelectorAll('.og-role').map((x) => x.textContent), ['과제담당자', '파트장', '그룹장', '팀장', '스태프']);
  await change(radios[2]); // 그룹장
  assert.match(s.sheet(), /1그룹과 그 아래 파트의 모든 과제가 보여/);
  assert.match(s.sheet(), /조직장과 스태프 자리는 중앙 담당자가 확인해/);
  await change(s.node().querySelector('select'), 'g2');
  assert.match(s.sheet(), /2그룹과 그 아래 파트의 모든 과제가 보여/);
  const sent = [];
  const ask = s.api.ask;
  s.api.ask = async (p) => { sent.push({ ...p }); return ask(p); };
  await s.press('신청하기');
  assert.deepEqual(sent, [{ unit: 'g2', role: 'lead', word: '', also: false }]);
  assert.equal(s.node(), undefined, '신청하면 창이 닫힌다');
  assert.match(s.band.textContent, /2그룹 그룹장 자리를 확인받는 중이야/);
  assert.match(s.text(), /2그룹 그룹장 · 확인 기다리는 중/);
  await s.press('신청 거두기', { root: s.box });
  assert.match(s.band.textContent, /아직 내 자리가 없어서/);
});

test('신청이 안 되면 창이 그대로 있어 적은 것을 잃지 않는다', async () => {
  const s = await screen('none');
  s.api.ask = async () => ({ ok: false, error: '이미 그 자리를 신청해 뒀어.' });
  await s.press('자리 신청하기', { root: s.box });
  await s.press('신청하기');
  assert.deepEqual(s.toasts.at(-1), ['이미 그 자리를 신청해 뒀어.', 'error']);
  assert.match(s.sheet(), /자리 신청하기/);
});

test('조직장: 신청을 확인하고 거절하고, 자리를 거둘 때는 한 번 묻는다', async () => {
  const s = await screen('lead');
  assert.equal(s.doc.getElementById('org-count').textContent, '1');
  assert.match(s.text(), /답할 신청 1건.*식각 담당.*hong\.gd.*1그룹 A파트 담당자/);
  assert.ok(!s.has('조직도 고치기'), '조직도는 중앙 담당자만 고친다');
  const lit = s.box.querySelectorAll('.is-lit').map((x) => x.querySelector('b').textContent);
  assert.deepEqual(lit, ['공정팀', '1그룹', 'A파트', 'B파트'], '보이는 곳에만 표시가 붙는다');
  await s.press('확인', { root: s.box });
  assert.deepEqual(s.toasts.at(-1), ['확인했어! 이제 1그룹 A파트 담당자 자리야.', undefined]);
  assert.equal(s.doc.getElementById('org-count').textContent, '');
  assert.doesNotMatch(s.text(), /답할 신청/);
  assert.match(s.text(), /식각 담당1그룹 A파트 담당자/);
  const removed = [];
  const remove = s.api.remove;
  s.api.remove = async (id) => { removed.push(id); return remove(id); };
  await s.press('자리 거두기', { root: s.box });
  assert.match(s.sheet(), /자리를 거둘까\?/);
  await s.press('아니');
  assert.deepEqual(removed, []);
  await s.press('자리 거두기', { root: s.box });
  await s.press('거둘래');
  assert.equal(removed.length, 1);
});

test('중앙 담당자: 막 켰으면 조직도부터 만들고, 엔터로 옆 조직을 이어 적고, 빈 이름은 저장되지 않는다', async () => {
  const s = await screen('bare');
  assert.match(s.text(), /먼저 그룹과 파트를 만들어 줘/);
  assert.ok(!s.has('자리 신청하기'), '그룹이 없으면 신청할 곳도 없다');
  await s.press('조직도 만들기', { root: s.box });
  const inputs = () => s.node().querySelectorAll('.og-edit input');
  const write = (i, text) => { const n = inputs()[i]; n.value = text; n.dispatch('input'); return n; };
  await s.press('그룹 더하기');
  write(1, '1그룹').dispatch('keydown', { key: 'Enter' });
  assert.equal(inputs().length, 3, '엔터를 누르면 그룹이 하나 더 생긴다');
  await s.press('파트 더하기');
  assert.deepEqual(inputs().map((n) => n.getAttribute('aria-label')), ['팀 이름', '그룹 이름', '파트 이름', '그룹 이름']);
  write(2, 'A파트');
  await s.press('저장');
  assert.match(s.toasts.at(-1)[0], /이름이 비었거나/);
  assert.ok(s.node(), '고칠 수 있게 창이 그대로 있다');
  const trash = s.node().querySelectorAll('.btn-icon').filter((b) => /지우기/.test(b.getAttribute('title') || ''));
  assert.equal(trash.length, 2, '아래에 파트가 있는 그룹에는 지우기가 없다');
  trash[1].click();
  await settle();
  await s.press('저장');
  assert.equal(s.node(), undefined);
  assert.match(s.text(), /공정팀.*1그룹.*A파트/);
  assert.ok(s.has('조직도 고치기'));
});

test('보이는 곳: 넓힐 때만 한 번 묻고, 좁힐 때는 바로 바뀐다. 바꿀 수 없으면 글자로만 보인다', async () => {
  const s = await screen('member', { tab: false });
  const moves = [];
  s.api.move = async (id, to) => { moves.push([id, to]); return { ok: true }; };
  const button = s.L.org.place('p1', { id: 'pa', can: true }, () => moves.push('다시 그림'));
  assert.equal(button.textContent, '보이는 곳 1그룹 A파트만');
  s.doc.body.appendChild(button);
  button.click();
  await settle();
  assert.deepEqual(s.menu(), ['1그룹 A파트만 (지금)', '1그룹 전체', '공정팀 전체']);
  s.doc.querySelectorAll('.pop-item')[1].click();
  await settle();
  assert.match(s.sheet(), /1그룹 전체에 보여 줄까\?.*이미 본 것은 거둘 수 없어/);
  await s.press('아니');
  assert.deepEqual(moves, []);
  button.click();
  s.doc.querySelectorAll('.pop-item')[1].click();
  await settle();
  await s.press('보여 줄래');
  assert.deepEqual(moves, [['p1', 'g1'], '다시 그림']);
  assert.equal(s.toasts.at(-1)[0], '이제 1그룹 전체에 보여.');
  const wide = s.L.org.place('p1', { id: 'team', can: true }, () => {});
  s.doc.body.appendChild(wide);
  wide.click();
  s.doc.querySelectorAll('.pop-item')[0].click();
  await settle();
  assert.deepEqual(moves.at(-1), ['p1', 'pa']);
  assert.equal(s.node(), undefined, '좁힐 때는 묻지 않는다');
  assert.equal(s.toasts.at(-1)[0], '이제 1그룹 A파트에만 보여.');
  const fixed = s.L.org.place('p2', { id: 'g1', can: false });
  assert.equal(fixed.tagName, 'SPAN');
  assert.match(fixed.textContent, /1그룹 전체/);
});

test('새 과제의 "누가 볼까?"는 내 자리에서 시작하고, 이슈에는 서버에 물어 보이는 곳을 붙인다', async () => {
  const s = await screen('member', { tab: false });
  const f = s.L.org.field();
  assert.equal(f.value(), 'pa');
  assert.match(f.node.textContent, /1그룹 A파트만.*1그룹 전체.*공정팀 전체/);
  const box = s.doc.createElement('div');
  await s.L.org.issue({ id: 'i1', authorId: 'u1' }, box);
  assert.match(box.textContent, /보이는 곳 1그룹 A파트만/);
});

test('자리가 거둬지면 띠가 다시 나오고, 조직이 꺼지면 보던 탭에서 과제로 돌아간다', async () => {
  const s = await screen('member');
  assert.ok(s.band.classList.contains('hidden'));
  const view = s.api.view;
  s.api.view = async () => ({ ...(await view()), seats: [], choices: [] });
  await s.hear({ kind: 'todo' });
  assert.ok(s.band.classList.contains('hidden'), '과제 장부가 아닌 소식에는 다시 묻지 않는다');
  await s.hear({ kind: 'ledger' });
  assert.match(s.band.textContent, /아직 내 자리가 없어서/);
  s.api.view = async () => ({ ok: true, on: false, boss: false });
  await s.hear({ kind: 'ledger' });
  assert.ok(s.tab.classList.contains('hidden'));
  assert.equal(s.tabs.at(-1), 'projects');
});
