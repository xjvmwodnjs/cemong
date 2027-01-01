'use strict';
// 설정 첫 화면: 사내 AI는 단추 하나로 잇고, 화면 대신 하기는 세 칸 중 하나만 고른다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'settings', name), 'utf8');
const settle = async () => { for (let i = 0; i < 4; i += 1) await new Promise((done) => { setImmediate(done); }); };
const GLM = 'corp/glm-5.3';
const PLACES = require('../app/renderer/shared/places');
const saved = require('../app/renderer/settings/settings-saved');
const OUT = 'openai/gpt-x';

function open(file, found, { connect = async () => ({ ok: true }), fit = { ok: true, measured: false }, settings = {}, policy = {}, save = async () => true, detail = false, check = { ok: true } } = {}) {
  const { ui } = createMiniDom();
  Object.assign(ui, { petText: (x) => x });
  const log = [];
  const part = (name) => () => ui.el('div', { className: name });
  const window = {
    CEmongUI: ui,
    CEmongSettingsFields: {
      getPath: (o, p, d) => p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o) ?? d,
      isLocked: (p, key) => key.split('.').reduce((v, k) => (v == null ? undefined : v[k]), p.locked) !== undefined,
      lockBadge: part('lock'), llmTestControl: part('talk-test'), textField: part('text'), radioCardsField: part('radio'), toggleField: part('toggle')
    },
    CEmongSettingsDiagnose: { renderResult() {} },
    CEmongSettingsWizard: { linkBox: (_ctx, ids) => ui.el('div', { className: 'links', text: ids.join() }), waits: (x) => x.wait === true }
  };
  for (const name of [].concat(file)) vm.runInNewContext(read(name), { window });
  const queue = Array.isArray(found) ? found : [found];
  const ctx = {
    screenCheck: async () => check, settings, policy, toast: (text) => log.push(['toast', text]),
    savePatch: async (patch) => { log.push(['save', JSON.parse(JSON.stringify(patch))]); return save(patch); },
    easy: { find: async () => (queue.length > 1 ? queue.shift() : queue[0]), connect: async (model) => { log.push(['connect', model]); return connect(model); }, login: async () => { log.push(['login']); return { ok: true }; } },
    fit: { status: async () => fit, measure: async () => { log.push(['measure']); return { ok: true }; } }, onFit() {},
    connections: { list: async () => ({ items: [] }) }, opencode: { pick: async () => ({ ok: true, path: 'C:\\oc\\opencode.exe' }) }, diagnose: async () => ({})
  };
  const at = (box) => ({
    box, log, text: () => box.textContent, buttons: () => box.querySelectorAll('button').map((b) => b.textContent),
    press: async (label) => { const b = box.querySelectorAll('button').find((x) => x.textContent.startsWith(label)); assert.ok(b, `"${label}" 단추가 없음: ${box.textContent}`); b.click(); await settle(); }
  });
  return { window, ctx, at, ai: async () => { const w = at(window.CEmongSettingsAi.buildEasyAi(ctx, detail)); await settle(); return w; } };
}

test('찾은 AI를 보여 주고, 단추 하나로 잇는다', async () => {
  const w = await open('settings-ai.js', { state: 'choose', model: GLM, outside: false, others: [{ model: OUT, outside: true }] }).ai();
  assert.match(w.text(), /찾았어! 이 AI로 연결할까\?/);
  assert.match(w.text(), /glm-5\.3/);
  assert.deepEqual(w.log, []); // 사람이 누르기 전에는 아무것도 바꾸지 않는다
  await w.press('응, 연결해 줘');
  assert.deepEqual(w.log, [['connect', GLM]]);
  assert.match(w.text(), /연결돼 있어/);
});

test('회사 밖일 수 있는 AI는 허락받은 것인지 먼저 묻는다', async () => {
  const w = await open('settings-ai.js', { state: 'choose', model: OUT, outside: true, others: [] }).ai();
  assert.match(w.text(), /회사가 허락한 것인지 먼저 확인/);
  assert.deepEqual(w.buttons(), ['허락받은 것이 맞아, 연결해 줘']);
});

test('다른 AI는 달라고 할 때만 목록으로 나온다', async () => {
  const w = await open('settings-ai.js', { state: 'choose', model: GLM, others: [{ model: OUT, outside: true }] }).ai();
  const list = w.box.querySelector('.ai-others');
  assert.equal(list.classList.contains('hidden'), true);
  await w.press('다른 걸로 할래');
  assert.equal(list.classList.contains('hidden'), false);
  const select = w.box.querySelector('select');
  select.value = OUT;
  select.dispatch('change');
  await w.press('허락받은 것이 맞아');
  assert.deepEqual(w.log, [['connect', OUT]]);
});

test('막힌 까닭마다 다음에 누를 단추가 하나씩 있다', async () => {
  const missing = open('settings-ai.js', [{ state: 'missing', error: 'x' }, { state: 'ready', model: GLM, others: [] }]);
  const a = await missing.ai();
  assert.deepEqual(a.buttons(), ['다시 찾기', '설치했는데 못 찾아']);
  await a.press('설치했는데 못 찾아');
  assert.deepEqual(a.log, [['save', { opencode: { path: 'C:\\oc\\opencode.exe' } }]]);
  assert.match(a.text(), /연결돼 있어/);
  assert.deepEqual(a.buttons(), ['이 AI에 맞추기']); // 바꿀 다른 AI가 없으면 그 단추도 없다
  const b = await open('settings-ai.js', { state: 'login', error: '로그인이 필요한 것 같아.' }).ai();
  await b.press('로그인 창 열기');
  assert.deepEqual(b.log, [['login']]);
  assert.match(b.text(), /로그인 정보는 내가 보지 않아/);
  const c = await open('settings-ai.js', { state: 'choose', model: GLM, others: [] }, { connect: async () => ({ ok: false, error: '로그인이 풀렸어.', next: 'login' }) }).ai();
  await c.press('응, 연결해 줘');
  assert.match(c.text(), /로그인이 풀렸어/);
  assert.equal(c.buttons()[0], '로그인 창 열기');
});

test('모델에 맞춘 결과는 첫 화면에서는 알아야 할 때만, 자세한 설정에서는 언제나 보인다', async () => {
  const good = { ok: true, measured: true, weak: false, text: '도구를 잘 써.' };
  const ready = { state: 'ready', model: GLM, others: [] };
  assert.doesNotMatch((await open('settings-ai.js', ready, { fit: good }).ai()).text(), /도구를 잘 써/);
  assert.match((await open('settings-ai.js', ready, { fit: { ...good, weak: true, text: '간단한 방식으로 바꿨어.' } }).ai()).text(), /간단한 방식으로 바꿨어/);
  const w = await open('settings-ai.js', ready, { fit: good, detail: true }).ai();
  assert.match(w.text(), /도구를 잘 써/);
  await w.press('다시 재보기');
  assert.deepEqual(w.log, [['measure']]);
});

test('화면 대신 하기는 세 칸 중 하나이고, 볼 권한까지 함께 켠다', async () => {
  const s = open('settings-home.js', {}, { settings: { computer: { mode: 'off', direct: false }, capabilities: { computer: false } } });
  const w = s.at(s.window.CEmongSettingsHome.buildScreenChoice(s.ctx));
  const on = () => w.box.querySelectorAll('button').filter((b) => b.classList.contains('is-on')).map((b) => b.children[0].textContent);
  assert.deepEqual(on(), ['물어보고 하기']); // 아직 안 켰어도, 꼭 필요하면 그때 물어본다
  await w.press('말하면 바로 하기');
  assert.deepEqual(w.log, [['save', { capabilities: { computer: true }, computer: { mode: 'drive', direct: true } }]]);
  assert.deepEqual(on(), ['말하면 바로 하기']);
  assert.match(w.text(), /어느 쪽이든 보내기·결재·삭제 단추는 누르지 않고/);
  assert.match(w.text(), /준비됐어! 채팅에서/);
  await w.press('안 해');
  assert.doesNotMatch(w.text(), /준비됐어/); assert.deepEqual(w.log.at(-1), ['save', { computer: { mode: 'off', offer: false } }]);
  const at = (settings, policy) => { const x = open('settings-home.js', {}, { settings, policy }); return x.at(x.window.CEmongSettingsHome.buildScreenChoice(x.ctx)).box.querySelectorAll('button').filter((b) => b.classList.contains('is-on')).map((b) => b.children[0].textContent); };
  assert.deepEqual(at({ computer: { mode: 'off', offer: false } }), ['안 해']); assert.deepEqual(at({ computer: { mode: 'off' } }, { locked: { capabilities: { computer: false } } }), ['안 해']); // 회사가 막았으면 묻지도 않는다
});

test('켰는데 이 PC에서 도우미가 막혀 있으면 그 자리에서 까닭과 할 일을 알려 준다', async () => {
  const s = open('settings-home.js', {}, { settings: {}, check: { ok: false, error: '회사 정책이 막고 있어(AllSigned).', fix: '보안 담당에게 물어봐 줘.' } });
  const w = s.at(s.window.CEmongSettingsHome.buildScreenChoice(s.ctx));
  await w.press('물어보고 하기');
  assert.match(w.text(), /회사 정책이 막고 있어[\s\S]*보안 담당에게 물어봐 줘/);
  assert.doesNotMatch(w.text(), /준비됐어/);
});

test('저장하지 못했으면 고르기 전으로 돌아가고, 팀이 막은 칸은 누를 수 없다', async () => {
  const settings = { computer: { mode: 'drive', direct: false }, capabilities: { computer: true } };
  const s = open('settings-home.js', {}, { settings, save: async () => false });
  const w = s.at(s.window.CEmongSettingsHome.buildScreenChoice(s.ctx));
  await w.press('안 해');
  assert.deepEqual(w.box.querySelectorAll('button').map((b) => b.classList.contains('is-on')), [false, true, false]);
  const t = open('settings-home.js', {}, { settings, policy: { locked: { computer: { direct: false } } } });
  const locked = t.at(t.window.CEmongSettingsHome.buildScreenChoice(t.ctx));
  assert.deepEqual(locked.box.querySelectorAll('button').map((b) => b.disabled), [false, false, true]);
  assert.match(locked.text(), /팀이 정해 둔 것/);
  // 팀이 "대신 누르기"까지 허락했으면 묻고 할지 바로 할지는 각자 고르고, 끄는 것은 언제나 된다
  const u = open('settings-home.js', {}, { settings, policy: { locked: { computer: { mode: 'drive' } } } });
  const free = u.at(u.window.CEmongSettingsHome.buildScreenChoice(u.ctx));
  assert.deepEqual(free.box.querySelectorAll('button').map((b) => b.disabled), [false, false, false]);
  await free.press('말하면 바로 하기');
  await free.press('안 해');
  assert.deepEqual(free.log, [['save', { capabilities: { computer: true }, computer: { direct: true } }], ['save', { capabilities: { computer: false } }]]);
  // 팀이 보여주기만으로 정했으면 대신 누르는 두 칸이 막힌다
  const g = open('settings-home.js', {}, { settings: { computer: { mode: 'guide' }, capabilities: { computer: true } }, policy: { locked: { computer: { mode: 'guide' } } } });
  const guide = g.at(g.window.CEmongSettingsHome.buildScreenChoice(g.ctx));
  assert.deepEqual(guide.box.querySelectorAll('button').map((b) => b.disabled), [false, true, true]);
  assert.match(guide.text(), /말로 안내만/);
});

// 첫 화면은 자리마다 한 줄이다. 자리는 shared/places.js 하나에만 적는다.
function home(settings = {}, links = [], extra = {}) {
  const s = open(['settings-ai.js', 'settings-learned.js', 'settings-ready.js', 'settings-folder.js', 'settings-home.js'], { state: 'choose', model: GLM, others: [] }, { settings });
  s.window.CEmongPlaces = PLACES;
  s.window.CEmongSettingsFields.CAPABILITY_ITEMS = [{ key: 'todo' }, { key: 'files' }];
  const seen = new Set();
  Object.assign(s.ctx, { guide: { has: (id) => seen.has(id), mark: async (id) => { seen.add(id); } }, toastUndo: (text, id) => s.ctx.toast(text + ' ↶' + id), packs: { active: ['CE'] }, features: { list: async () => ({ items: [{ enabled: true }, { enabled: false }] }) } }, extra);
  s.ctx.connections.list = async () => ({ items: links });
  const went = [];
  const w = s.at(s.window.CEmongSettingsHome.buildHome(s.ctx, (id, word) => went.push(word ? [id, word] : id)));
  const row = (id) => w.box.querySelectorAll('.place-row').find((x) => x.dataset.place === id);
  const now = (id) => row(id).querySelector('.place-now');
  const input = w.box.querySelector('input');
  return { ...w, went, row, now, s, input, type: (text) => { input.value = text; input.dispatch('input'); }, enter: async (more) => { input.dispatch('keydown', { key: 'Enter', ...more }); await settle(); } };
}

test('첫 화면: 모든 자리가 지금 상태와 함께 한 줄씩 나오고, 할 일이 있는 줄만 도드라진다', async () => {
  const w = home({ opencode: { model: GLM }, persona: { speech: 'jondaemal' }, app: { theme: 'dark' }, capabilities: { todo: true, files: true }, chat: { keepPast: false } },
    [{ id: 'mail', enabled: true, wait: true }, { id: 'wiki', enabled: true }, { id: 'llm', purpose: 'llm', enabled: true, wait: true }, { id: 'old', enabled: false, wait: true }]);
  await settle();
  assert.deepEqual(w.box.querySelectorAll('.place-row').map((x) => x.dataset.place), PLACES.ALL.map((p) => p.id));
  const text = Object.fromEntries(PLACES.ALL.map((p) => [p.id, w.now(p.id).textContent]));
  assert.equal(text.profile, '존댓말');
  assert.equal(text.look, '어둡게 · 보통 글자');
  assert.equal(text.llm, 'glm-5.3');
  assert.equal(text.connections, '1곳 로그인 필요'); // 이어 쓰는 회사 시스템만 센다
  assert.equal(text.capabilities, '2가지 허용');
  assert.equal(text.features, '1개 켜짐');
  assert.equal(text.packs, 'CE');
  assert.equal(text.data, '지난 대화 안 남김');
  assert.equal(text.diagnose, ''); // 상태가 없으면 설명만 보인다
  for (const p of PLACES.ALL) assert.equal(w.row(p.id).querySelector('.place-desc').textContent, p.desc);
  assert.deepEqual(PLACES.ALL.filter((p) => w.now(p.id).classList.contains('is-need')).map((p) => p.id), ['connections']);
  assert.equal(w.box.querySelector('.ai-easy'), null); // AI가 이어져 있으면 큰 카드는 없다
  w.row('pet').click();
  assert.deepEqual(w.went, ['pet']);
});

test('첫 화면에서 내 PC 폴더의 현재 설정을 볼 수 있다', async () => {
  const w = home({ opencode: { model: GLM }, folder: { scope: 'all' }, capabilities: { folder: true, files: true } });
  await settle();
  assert.equal(w.now('folder').textContent, '이 PC의 모든 폴더');
});

test('첫 화면: AI가 아직 없으면 그것부터 보여 주고, 상태를 못 읽은 줄도 눌러서 열 수 있다', async () => {
  let changed = null;
  const w = home({}, [], { onChange: (cb) => { changed = cb; }, features: { list: async () => { throw new Error('x'); } } });
  await settle();
  assert.match(w.box.querySelector('.home-card').textContent, /먼저 AI부터 이어 줘/);
  assert.equal(w.now('llm').textContent, '아직 안 이어짐');
  assert.equal(w.now('features').textContent, '');
  assert.equal(w.row('features').querySelector('.place-desc').textContent, PLACES.of('features').desc);
  w.s.ctx.settings.opencode = { model: GLM };
  changed(); // 이어지고 나면 줄의 글도 바뀐다
  await settle();
  assert.equal(w.now('llm').textContent, 'glm-5.3');
});

test('첫 화면에서 찾기: 적는 대로 맞는 자리만 남고, 엔터로 첫 자리에 간다', async () => {
  const w = home({ opencode: { model: GLM } });
  w.type('단축키');
  assert.equal(w.box.querySelector('.place-groups').classList.contains('hidden'), true);
  assert.deepEqual(w.box.querySelector('.place-found').querySelectorAll('.place-row').map((x) => x.dataset.place), ['look']);
  await w.enter({ isComposing: true }); // 한글을 다 적기 전의 엔터는 넘긴다
  assert.deepEqual(w.went, []);
  await w.enter();
  assert.deepEqual(w.went, [['look', '단축키']]);
  w.type('없는말');
  assert.match(w.box.querySelector('.place-found').textContent, /맞는 설정이 없어/);
  w.type('');
  assert.equal(w.box.querySelector('.place-groups').classList.contains('hidden'), false);
});

test('첫 화면에서 찾기: 바꿀 것을 적으면 그 자리에서 바로 바꾸고, 엔터가 해석보다 빨라도 지금 적은 것을 한다', async () => {
  const did = [];
  const known = { '글자 크게': { label: '글씨를 크게', done: false }, '어둡게': { label: '화면을 어둡게', done: true }, '화면 대신': { label: '허락한 것', manual: true, place: 'capabilities', word: '화면' }, '느린 말': { label: '조용히', done: false } };
  const tune = { peek: async (text) => { await settle(); return known[text] || null; }, apply: async (text) => { did.push(text); return text === '느린 말' ? { ok: false, error: '못 바꿨어', place: 'pet' } : { ok: true, text: '바꿨어', undo: 'u1' }; } };
  const w = home({ opencode: { model: GLM } }, [], { tune });
  w.type('글자 크게');
  w.input.dispatch('keydown', { key: 'Enter' }); // 아직 알아보는 중
  for (let i = 0; i < 4; i += 1) await settle();
  assert.deepEqual([did, w.went, w.log.at(-1), w.input.value], [['글자 크게'], [], ['toast', '바꿨어 ↶u1'], '']);
  w.type('어둡게'); await settle(); await settle();
  const row = () => w.box.querySelector('.is-tune');
  assert.equal(row().disabled, true); assert.match(row().textContent, /이미 그래/);
  w.type('화면 대신'); await settle(); await settle();
  assert.match(row().textContent, /직접 켜러 가기/); row().click(); await settle();
  assert.deepEqual([did.length, w.went.at(-1)], [1, ['capabilities', '화면']]); // 권한은 말로 켜지 않는다
  w.type('느린 말'); await settle(); await settle(); row().click(); await settle();
  assert.deepEqual([w.log.at(-1), w.went.at(-1)], [['toast', '못 바꿨어'], 'pet']); // 못 바꾸면 직접 바꿀 자리로
});

test('시작 준비: 다음 할 일 하나만 보이고, 하거나 "나중에"라고 하면 다음으로 넘어가다가 사라진다', async () => {
  let changed = null;
  const w = home({ opencode: { model: GLM }, capabilities: {} }, [{ id: 'mail', enabled: true, wait: true }], { onChange: (cb) => { const was = changed; changed = () => { if (was) was(); cb(); }; } });
  await settle();
  const card = () => w.box.querySelector('.ready');
  const title = () => card().querySelector('.home-title').textContent;
  assert.match(card().textContent, /시작 준비 1\/4/);
  assert.match(title(), /뭐라고 부르면 될까/);
  w.s.ctx.settings.user = { nickname: '고객A' }; changed(); await settle();
  assert.match(title(), /로그인해 둘까/);
  await w.press('로그인하러 가기'); assert.deepEqual(w.went, ['connections']);
  card().querySelectorAll('button').find((b) => b.textContent === '나중에').click(); await settle(); assert.match(title(), /팀과 함께/);
  card().querySelectorAll('button').find((b) => b.textContent === '나중에').click(); await settle();
  assert.equal(card().classList.contains('hidden'), true);
  // 이어 쓰는 회사 시스템이 없으면 로그인 준비는 세지 않는다
  const { plan } = w.s.window.CEmongSettingsReady;
  assert.equal(plan({}, { all: 0, wait: 0 }, () => false).total, 3);
  assert.match(plan({ opencode: { model: 'a' }, user: { name: '가' }, team: { dir: 'X' } }, { all: 0, wait: 0, login: false }, () => false).next.label, /로그인을 기억해 둘까/); // 잠가 둘 수 있는 PC에서만 권한다
});

test('바꾼 뒤의 "되돌리기": 이어서 고친 칸은 처음 값으로 한 번에, 봤다는 표시는 되돌릴 일이 아니다', async () => {
  const { ui } = createMiniDom(); const back = [];
  const badge = ui.el('span'); const button = ui.el('button', { className: 'hidden' });
  const s = saved.createSaved({ badge, button, restore: async (patch) => { back.push(patch); } });
  assert.equal(s.note({ user: { name: '가' } }, { guide: { seen: ['a'] } }), false);
  assert.equal(s.note({ user: { name: '가' } }, { user: { name: '가' } }), false);
  s.show('saved', '바꿨어'); assert.equal(button.classList.contains('hidden'), true); // 되돌릴 것이 없으면 단추도 없다
  assert.equal(s.note({ user: { name: '가' }, app: { theme: 'light' } }, { user: { name: '가나' } }), true);
  assert.equal(s.note({ user: { name: '가나' }, app: { theme: 'light' } }, { user: { name: '가나다' }, app: { theme: 'dark' } }), true);
  s.show('saved', '바꿨어'); assert.equal(button.classList.contains('hidden'), false);
  button.click(); await settle();
  assert.deepEqual(back, [{ user: { name: '가' }, app: { theme: 'light' } }]);
  assert.equal(button.classList.contains('hidden'), true);
  // 도움 수준을 되돌려도 그사이 거둔 허락이 다시 켜지지 않는다
  const before = { computer: { mode: 'drive' }, capabilities: { computer: false, files: true } };
  assert.equal(s.note(before, { computer: { mode: 'background' } }), true);
  s.show('saved', '바꿨어'); button.click(); await settle();
  assert.deepEqual(back[1], { computer: { mode: 'drive' }, capabilities: { computer: false } });
  assert.deepEqual(require('../app/main/computer/modes').withPermission(back[1], { computer: { mode: 'background' } }).capabilities, { computer: false });
  s.hide();
});

test('설정 자리마다 그리는 곳이 있고, 이름이 겹치지 않는다', () => {
  const code = read('settings-sections.js');
  const built = [...code.slice(code.indexOf('const builders = {')).matchAll(/^ {6}(\w+): \[/gm)].map((m) => m[1]);
  assert.deepEqual([...built].sort(), PLACES.ALL.map((p) => p.id).sort());
  assert.equal(new Set(PLACES.ALL.map((p) => p.label)).size, PLACES.ALL.length);
  for (const p of PLACES.ALL) assert.ok(p.desc && p.words, p.id);
});

test('설정 화면: 이번 실행에만 적용된 값과 저장 실패 까닭을 보여 준다', async () => {
  const { ui } = createMiniDom();
  const elements = new Map();
  const document = { addEventListener() {}, getElementById(id) {
    if (!elements.has(id)) elements.set(id, ui.el('div'));
    return elements.get(id);
  } };
  const toasts = [];
  Object.assign(ui, {
    showToast: (_slot, text) => toasts.push(text),
    createMascotController: () => ({ updateLayout() {} })
  });
  let ctx;
  let saveResult = { ok: false, reason: '디스크에 빈자리가 없어.' };
  const window = {
    CEmongUI: ui,
    CEmongSettingsFields: { getPath: (o, p, d) => p.split('.').reduce((v, k) => v?.[k], o) ?? d },
    CEmongSettingsSections: { renderSection(_node, context) { ctx = context; } },
    CEmongSettingsSaved: saved,
    cemong: { settings: {
      get: async () => ({ item: { app: { firstRunDone: true } } }),
      set: async (patch) => ({ ok: true, item: { app: { firstRunDone: true }, ...patch }, saveResult }),
      setApiKey: async () => ({ ok: true })
    } }
  };
  vm.runInNewContext(read('settings.js'), { window, document, clearTimeout() {}, setTimeout() {} });
  await settle();
  const badge = document.getElementById('saveStateBadge');
  assert.equal(await ctx.savePatch({ pet: { lowPower: true } }, true), true);
  assert.equal(ctx.settings.pet.lowPower, true);
  assert.equal(badge.textContent, '이번에만 적용됨');
  assert.match(toasts.at(-1), /껐다 켜면 돌아와.*디스크/);
  await ctx.saveApiKey('시험용');
  assert.equal(badge.textContent, '이번에만 적용됨');
  saveResult = { ok: true };
  await ctx.savePatch({ pet: { lowPower: false } }, true);
  assert.equal(badge.textContent, '바꿨어');
  const undo = document.getElementById('btnUndoSave');
  assert.equal(undo.classList.contains('hidden'), false);
  undo.click(); await settle();
  assert.equal(ctx.settings.pet.lowPower, true); // 바꾸기 전 값으로
  assert.equal(badge.textContent, '되돌렸어');
  saveResult = null;
});

test('새 버전 카드는 지금 무슨 일이 있는지 한 줄로 말하고, 할 수 있는 단추만 보인다', async () => {
  const { checkUpdate } = require('../app/main/update/health');
  const base = { ok: true, installed: true, hasKey: true, on: true, auto: true, version: '1.0.0', release: 202701051430, phase: 'latest', percent: 0, next: null, problem: '', checkedAt: 1 };
  const next = { version: '1.1.0', notes: '말풍선이 예뻐짐' };
  const cases = [
    [{}, /1\.0\.0 \(1월 5일에 만듦\)\. 가장 새 버전/, ['지금 확인'], 'ok'], [{ installed: false }, /설치해서 쓰는/, [], 'skip'], [{ hasKey: false }, /아직 자동 업데이트를 쓰지 않아/, [], 'skip'], [{ auto: false }, /꺼 뒀어/, [], 'skip'],
    [{ phase: 'get', percent: 42, next }, /1\.1\.0 받는 중이야\. 42%/, [], 'ok'], [{ phase: 'ready', next }, /준비 끝/, ['지금 갈아입기', '지금 확인'], 'ok'], [{ phase: 'share', next }, /차례가 오면/, ['지금 확인'], 'ok'], [{ phase: 'hold', next }, /멈춰 뒀어/, ['지금 확인'], 'ok'],
    [{ phase: 'gaveUp', next }, /담당에게/, ['지금 확인'], 'warn'], [{ problem: '서버에 닿지 않아.' }, /서버에 닿지 않아/, ['지금 확인'], 'warn'], [{ phase: 'ready', next, problem: '지난번 일' }, /준비 끝/, ['지금 갈아입기', '지금 확인'], 'warn']
  ];
  for (const [more, says, buttons, health] of cases) {
    const o = open('settings-update.js'); const s = { ...base, ...more }; let pressed = 0;
    o.window.cemong = { update: { status: async () => s, check: async () => s, now: async () => { pressed += 1; return { ok: false, error: '조금 뒤에' }; } } };
    const card = o.at(o.window.CEmongSettingsUpdate.buildUpdate(o.ctx, (_id, title, _desc, ...rest) => { const box = o.window.CEmongUI.el('div', { className: 'card', text: '' }); rest.forEach((x) => box.appendChild(x)); return box; })); await settle();
    assert.match(card.text(), says);
    const shown = card.box.querySelectorAll('button').filter((b) => !b.classList.contains('hidden')).map((b) => b.textContent);
    assert.deepEqual(shown, buttons, JSON.stringify(more));
    assert.equal(checkUpdate(s).status, health, JSON.stringify(more));
    if (buttons.includes('지금 갈아입기')) { await card.press('지금 갈아입기'); assert.deepEqual([pressed, card.log.at(-1)], [1, ['toast', '조금 뒤에']]); }
  }
});
