'use strict';
// 처음 온 사람을 돕는 것: 화면 둘러보기, 첫걸음 카드, "설정에서 …해 줘" 옆의 단추, 본 안내 적어 두기, 글자 크기
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');
const { makeCozy } = require('./helpers/cozy');
const { createGuide, createTour, place } = require('../app/renderer/shared/tour');
const { createFirstController, TOUR } = require('../app/renderer/chat/chat-first');
const places = require('../app/renderer/shared/places');
const { registerIpc } = require('../app/main/ipc');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => { setImmediate(done); }); };
const RECT = { left: 10, top: 20, right: 60, bottom: 50, width: 50, height: 30 };

// 본 안내를 기억하는 가짜 앱
function fakeApp(seen = []) {
  const heard = {}; const marked = [];
  const api = {
    settings: { get: async () => ({ ok: true, item: { guide: { seen } } }) }, guide: { seen: async (id) => { marked.push(id); return { ok: true }; } },
    todos: [], feeds: [], todo: { list: async () => ({ ok: true, items: api.todos }) }, feed: { list: async () => ({ ok: true, items: api.feeds }) },
    on: (name, cb) => { (heard[name] = heard[name] || []).push(cb); }
  };
  return { api, marked, emit: async (name, p) => { for (const cb of heard[name] || []) cb(p); await settle(); } };
}

function tourOn(seen, steps, visible = () => true) {
  const { doc, ui } = createMiniDom(); const app = fakeApp(seen); const guide = createGuide(app.api);
  for (const id of ['one', 'two', 'three']) { const n = ui.el('button', { id, className: id }); n.getClientRects = () => (visible(id) ? [RECT] : []); doc.body.appendChild(n); }
  globalThis.addEventListener = globalThis.addEventListener || (() => {}); globalThis.removeEventListener = globalThis.removeEventListener || (() => {});
  const tour = createTour({ id: 'chat', ui, doc, guide, steps: () => steps, zoom: { rect: () => RECT, view: () => ({ width: 400, height: 600 }) } });
  const text = () => doc.body.querySelector('.tour')?.textContent || '';
  return { doc, ui, tour, app, guide, text, press: (label) => doc.body.querySelector('.tour').querySelectorAll('button').find((b) => b.textContent === label).click() };
}
const STEPS = ['one', 'two', 'three'].map((id) => ({ at: '.' + id, title: id + ' 제목', text: '설명' }));

test('둘러보기: 보이는 곳만 차례로 짚고, 앞뒤로 오가며, 끝나면 하던 자리로 돌아간다', async () => {
  const s = tourOn([], STEPS, (id) => id !== 'two');
  s.doc.body.querySelector('.three').focus();
  assert.equal(s.tour.start(), true); assert.equal(s.tour.start(), false);
  assert.match(s.text(), /one 제목.*1 \/ 2/); assert.deepEqual(s.app.marked, ['tour:chat']);
  s.press('다음'); assert.match(s.text(), /three 제목.*2 \/ 2/); assert.doesNotMatch(s.text(), /그만 볼래/);
  s.doc.press('ArrowLeft'); assert.match(s.text(), /one 제목/);
  s.doc.press('ArrowRight'); s.press('알겠어');
  assert.deepEqual([s.tour.isOpen(), s.doc.body.querySelector('.tour'), s.doc.activeElement.id], [false, null, 'three']);
});

test('둘러보기: Esc는 안내만 닫고 창까지 닫지 않는다. 짚을 곳이 하나도 없으면 열지 않는다', () => {
  const s = tourOn([], STEPS); s.tour.start();
  const e = s.doc.press('Escape');
  assert.equal(s.tour.isOpen(), false); if (e) assert.equal(e.stopped, true);
  assert.equal(tourOn([], STEPS, () => false).tour.start(), false);
});

test('둘러보기 띠: 처음 한 번만 묻고, 괜찮다고 하거나 본 사람에게는 다시 묻지 않는다', async () => {
  const s = tourOn([], STEPS); const slot = s.ui.el('div');
  assert.equal(await s.tour.offer(slot, '처음이지?'), true); assert.match(slot.textContent, /처음이지\?둘러보기괜찮아/);
  slot.querySelectorAll('button')[1].click(); await settle();
  assert.deepEqual([slot.textContent, s.app.marked, await s.tour.offer(slot, '처음이지?')], ['', ['tour:chat'], false]);
  const again = tourOn(['tour:chat'], STEPS); assert.equal(await again.tour.offer(slot, '처음이지?'), false);
  // 설정을 못 읽었으면 본 적이 있는지 모르니 나서지 않는다
  const lost = createGuide({ settings: { get: async () => { throw new Error('x'); } } }); assert.equal(await lost.ready, false);
});

test('둘러보기 말풍선은 아래, 위, 안쪽 순서로 놓이고 창 밖으로 나가지 않는다', () => {
  const view = { width: 400, height: 600 }; const size = { width: 300, height: 120 };
  assert.deepEqual(place({ left: 0, top: 10, bottom: 40, width: 40 }, size, view), { left: 12, top: 52 });
  assert.deepEqual(place({ left: 360, top: 560, bottom: 590, width: 40 }, size, view), { left: 88, top: 428 });
  assert.equal(place({ left: 0, top: 20, bottom: 580, width: 400 }, size, view).top, 468);
});

test('둘러보기가 짚는 곳은 화면에 정말 있다', () => {
  const html = { 'app/renderer/chat/index.html': TOUR.map((s) => s.at) };
  html['app/renderer/team/index.html'] = [...read('app/renderer/team/team-guide.js').matchAll(/at: '([^']+)'/g)].map((m) => m[1]).filter((at) => !at.includes(' '));
  for (const [file, list] of Object.entries(html)) {
    assert.ok(list.length >= 5);
    for (const at of list) assert.ok(at[0] === '#' ? read(file).includes(`id="${at.slice(1)}"`) : new RegExp(`class="[^"]*\\b${at.slice(1)}\\b`).test(read(file)), file + ' ' + at);
  }
});

function first(seen, more = {}) {
  const { ui } = createMiniDom(); const app = fakeApp(seen); Object.assign(app.api, more);
  const log = []; const slot = ui.el('div', { className: 'hidden' });
  const ctrl = createFirstController({ ui, api: app.api, guide: createGuide(app.api), slot, onSay: (t) => log.push(['say', t]), onFill: (t) => log.push(['fill', t]), onPick: () => log.push(['pick']), onSample: () => log.push(['sample']), onTour: () => log.push(['tour']), onToast: (t) => log.push(['toast', t]), onShown: (on) => log.push(on) });
  return { ctrl, app, slot, log, rows: () => slot.querySelectorAll('.first-row').map((r) => r.classList.contains('is-done')), press: async (t) => { slot.querySelectorAll('button').find((b) => b.textContent === t).click(); await settle(); } };
}

test('첫걸음: 처음 안내를 지나온 사람에게만 보이고, 쓰던 사람에게는 나오지 않는다', async () => {
  const old = first([]); await old.ctrl.ready; assert.equal(old.slot.classList.contains('hidden'), true);
  const s = first(['first:on']); await s.ctrl.ready; assert.equal(s.slot.classList.contains('hidden'), false);
  assert.deepEqual(s.rows(), [false, false, false]);
  await s.press('물어보기'); await s.press('적어 보기'); await s.press('연습 메일로'); await s.press('내 파일로'); await s.press('화면 둘러보기');
  assert.deepEqual(s.log.filter(Array.isArray).map((x) => x[0]), ['say', 'fill', 'sample', 'pick', 'tour']);
  await s.press('이제 그만 볼래'); assert.deepEqual([s.slot.classList.contains('hidden'), s.app.marked], [true, ['first:off']]);
});

test('첫걸음: 정말 해 본 것만 표시하고, 셋 다 하면 축하하고 사라진다. 지운 뒤에도 해 본 것은 해 본 것이다', async () => {
  const s = first(['first:on']); await s.ctrl.ready;
  await s.app.emit('chat:event', { type: 'error' }); assert.deepEqual(s.rows(), [false, false, false]);
  await s.app.emit('chat:event', { type: 'final' }); assert.deepEqual(s.rows(), [true, false, false]);
  s.app.api.todos = [{ id: 't' }]; await s.app.emit('data:changed', { kind: 'todo' }); assert.deepEqual(s.rows(), [true, true, false]);
  s.app.api.todos = []; await s.app.emit('data:changed', { kind: 'todo' }); assert.deepEqual(s.rows(), [true, true, false]);
  s.app.api.feeds = [{ id: 'f' }]; await s.app.emit('data:changed', { kind: 'feed' });
  assert.deepEqual([s.slot.classList.contains('hidden'), s.app.marked, s.log.at(-1)[0] || s.log.at(-1)], [true, ['first:talk', 'first:todo', 'first:feed', 'first:off'], s.log.at(-1)[0] || s.log.at(-1)]);
  assert.ok(s.log.some((x) => x[0] === 'toast' && /첫걸음 끝/.test(x[1])));
});

test('첫걸음 카드는 빈 대화에서는 가운데에, 하나 해 본 뒤에는 그 아래에, 이야기가 이어지면 "오늘 보기"로 옮겨 사라지지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, ui } = createMiniDom(); const app = fakeApp(['first:on']);
  const [empty, home, slot, list, drawer] = ['div', 'div', 'div', 'div', 'div'].map((tag) => ui.el(tag));
  empty.appendChild(home); empty.appendChild(slot); for (const n of [drawer, empty, list]) doc.body.appendChild(n);
  const ctrl = createFirstController({ api: app.api, ui, guide: createGuide(app.api), slot, home, list, drawer, onSay() {}, onFill() {}, onPick() {}, onTour() {}, onToast() {} });
  await ctrl.ready;
  const at = () => (slot.parentNode === empty ? '가운데' : slot.parentNode === drawer ? '오늘 보기' : '답 아래');
  ctrl.place(); assert.equal(at(), '가운데');
  list.appendChild(ui.el('p')); ctrl.place(); assert.equal(at(), '오늘 보기', '답을 기다리는 동안은 비켜 있다');
  list.appendChild(ui.el('p')); await app.emit('chat:event', { type: 'final' }); t.mock.timers.tick(300);
  assert.deepEqual([at(), slot.querySelectorAll('.is-done').length], ['답 아래', 1]);
  list.appendChild(ui.el('p')); ctrl.place(); assert.equal(at(), '오늘 보기');
  ui.clear(list); ctrl.place(); assert.equal(at(), '가운데', '새 대화를 열면 돌아온다');
});

test('사용법을 물으면 대화창에서 둘러보기를 열고, 보고 있는 다른 창 이야기는 AI에게 넘긴다', async () => {
  const { tell, instant, opened } = makeCozy();
  for (const text of ['사용법 알려 줘', '너 어떻게 써?', '처음인데 뭐부터 해?', '화면 둘러보기', '쓰는 법 좀 가르쳐 줘']) { assert.match((await tell(text)).content, /하나씩 짚어 줄게/, text); assert.deepEqual(opened.at(-1).slice(0, 1), ['chat'], text); }
  for (const text of ['이 화면 설명해 줘', '이 장비 사용법 알려 줘', '엑셀 어떻게 써?', '이 표 어떻게 쓰는 거야?']) assert.equal(instant.match(text), null, text);
});

test('"설정에서 …해 줘"라는 글에서 어느 자리 이야기인지 알아낸다', () => {
  const at = (text) => places.forProblem(text)?.id ?? null;
  assert.equal(at('설정 → 사내 연결에서 확인해 줘.'), 'connections');
  assert.equal(at('설정에서 이 연결의 키를 넣어줘.'), 'connections');
  assert.equal(at('설정의 "사내 AI"에서 모델을 골라줘.'), 'llm');
  assert.equal(at('설정에서 API 키를 다시 넣어줘.'), 'llm');
  assert.equal(at('설정에서 팀 폴더를 골라 줘.'), 'team');
  assert.equal(at('설정에서 폴더 맡기기가 꺼져 있어.'), 'capabilities');
  assert.equal(at('캐릭터를 숨겼어. 설정에서 다시 켤 수 있어.'), 'pet');
  assert.equal(at('설정에서 확인해 줘.'), ''); // 어느 자리인지 모르면 설정만 연다
  for (const text of ['인터넷이 끊겼어.', '설정을 저장하지 못했어.', '설정에서 "캐릭터" 자리를 열었어.', 'Windows 설정 → 시간 및 언어 → 언어에서 한국어를 넣어 줘.']) assert.equal(at(text), null, text);
});

// 진짜 ui.js를 작은 화면에 올려 본다
function realUi() {
  const { doc } = createMiniDom(); const opened = [];
  const window = { document: Object.assign(doc, { createElementNS: (_n, tag) => doc.createElement(tag) }), cemong: { app: { openSettings: (id) => opened.push(id) } }, CEmongPlaces: places };
  vm.runInNewContext(read('app/renderer/shared/ui.js'), { window, document: window.document, Node: Object, setTimeout: () => 0, clearTimeout() {} });
  return { ui: window.CEmongUI, doc, opened };
}
test('오류 알림에 설정 이야기가 있으면 그 자리로 가는 단추가 저절로 붙고, 이미 단추가 있으면 그대로 둔다', () => {
  const { ui, doc, opened } = realUi(); const slot = doc.createElement('div');
  ui.showToast(slot, '설정에서 팀 폴더를 골라 줘.', 'error');
  const b = slot.querySelector('.toast-btn'); assert.equal(b.textContent, '"팀 보관함" 설정 열기'); b.click(); assert.deepEqual(opened, ['team']);
  ui.showToast(slot, '설정에서 팀 폴더를 골라 줘.', 'error', { label: '다시', onClick() {} }); assert.equal(slot.querySelector('.toast-btn').textContent, '다시');
  ui.showToast(slot, '연결이 끊겼어.', 'error'); assert.equal(slot.querySelector('.toast-btn'), null);
  ui.showToast(slot, '설정에서 언제든 바꿀 수 있어.'); assert.equal(slot.querySelector('.toast-btn'), null); // 오류가 아니면 조르지 않는다
  assert.equal(ui.fixButton('답이 늦어.'), null);
});

test('본 안내는 메인이 하나씩 더하고, 이상한 이름은 받지 않는다', async () => {
  const handlers = new Map(); let config = { guide: { seen: ['tour:team'] } };
  registerIpc({ ipcMain: { handle: (c, fn) => handlers.set(c, fn) }, windows: { pet: () => null, get: () => null }, agent: {}, focus: {}, cozy: {}, clipboard: {},
    config: { get: () => config, defaults: () => ({ app: { textSize: 'normal' } }) }, actions: { applySettings: (patch) => { config = { ...config, ...patch }; return config; } } });
  const call = (c, p) => handlers.get(c)({ sender: {}, senderFrame: { url: 'file:///chat/index.html' } }, p);
  await call('guide:seen', 'first:on'); await call('guide:seen', 'first:on');
  assert.deepEqual(config.guide.seen, ['tour:team', 'first:on']);
  for (const bad of ['', null, '__proto__', 'a:<b>', 'x'.repeat(50)]) assert.equal((await call('guide:seen', bad)).ok, false, String(bad));
  assert.deepEqual(config.guide.seen, ['tour:team', 'first:on']);
  assert.equal((await call('settings:defaults')).item.app.textSize, 'normal');
});

// 글귀에 적힌 자리 이름이 정말 있는 이름인지. 이름을 바꾸고 안내를 안 고치면 사람이 없는 곳을 찾아 헤맨다.
test('앱과 안내서가 말하는 설정 자리 이름은 모두 지금 있는 이름이다', () => {
  const files = (dir, end) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), end) : e.name.endsWith(end) ? [path.join(dir, e.name)] : []));
  const known = [...places.ALL.map((p) => p.label), '진단', '시간 및 언어', '개인 설정', '앱'];
  const fields = fs.readdirSync(path.join(ROOT, 'app/renderer/settings')).map((f) => read('app/renderer/settings/' + f)).join('\n'); // 자리 안의 칸 이름을 말할 수도 있다
  const wrong = [];
  for (const file of [...files('app', '.js'), ...files('docs', '.md'), 'README.md']) {
    const text = read(file);
    for (const m of text.matchAll(/설정(?: 화면)?\s*(?:→|>)\s*\**"?([가-힣A-Za-z][가-힣A-Za-z ]{1,16})/g)) if (!known.some((k) => m[1].startsWith(k) || (m[1].trim().length > 3 && k.startsWith(m[1].trim())))) wrong.push(`${file}: ${m[0]}`);
    for (const m of text.matchAll(/설정의 \**"([^"]{2,16})"/g)) if (!known.some((k) => m[1].startsWith(k)) && !fields.includes(m[1].trim())) wrong.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(wrong, []);
});

// 처음 온 사람이 보는 글에는 전산 말을 쓰지 않는다. 담당자만 보는 칸(AI 고급, 연결 파일)은 예외다.
test('화면 글에 처음 보는 사람이 모를 전산 말이 없다', () => {
  const HARD = /클립보드|토큰|JSON|MCP|\bAPI\b|SSO|OAuth|스키마|파싱|런타임|마스코트|프롬프트|토글|렌더링|캐시|엔드포인트|백엔드|디버그|데이터베이스|커스텀|디폴트|인스턴스|세션|동기화|컨텍스트|파라미터|활성화|트리거|초기화|타임아웃/;
  const ADMIN = ['settings-ai.js', 'settings-opencode.js', 'settings-connections.js', 'settings-fields.js', 'settings-sections.js', 'settings-home.js', 'settings.js', 'project-forms.js', 'places.js'];
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir + '/' + e.name) : [dir + '/' + e.name]));
  const found = [];
  for (const file of walk('app/renderer').filter((f) => /\.(js|html)$/.test(f) && !/\/mock|\/gallery\//.test(f) && !ADMIN.includes(path.basename(f)))) {
    const text = read(file).replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const said = file.endsWith('.html') ? [...text.matchAll(/>([^<]+)<|(?:title|placeholder|aria-label)="([^"]*)"/g)].map((m) => m[1] || m[2] || '')
      : text.split('\n').flatMap((line) => line.replace(/(^|\s)\/\/.*$/, '').match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || []);
    for (const one of said) if (/[가-힣]/.test(one) && HARD.test(one)) found.push(`${file}: ${one.trim().slice(0, 80)}`);
  }
  assert.deepEqual(found, []);
});
