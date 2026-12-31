'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createBus } = require('../app/main/bus');
const { createFocus } = require('../app/main/care/focus');
const { createGrowth } = require('../app/main/care/growth');
const { createToday } = require('../app/main/care/today');
const { createLines } = require('../app/main/care/lines');
const { createCareServices, createChatService } = require('../app/main/care/services');
const { createPetState } = require('../app/main/petState');
const { createShortcuts } = require('../app/main/shortcuts');
const { createScheduler } = require('../app/main/proactive/scheduler');
const { createWindows } = require('../app/main/windows');
const { registerIpc } = require('../app/main/ipc');
const { mergeValid, DEFAULTS } = require('../app/main/config');

function localState() {
  const data = new Map();
  return { kv: {
    get: (k, fallback) => data.has(k) ? structuredClone(data.get(k)) : fallback,
    set: (k, v) => data.set(k, structuredClone(v))
  }, wipe: () => data.clear() };
}

function fakeTimers() {
  const jobs = new Map();
  let count = 0;
  return {
    jobs,
    setTimeout(fn, ms) { const id = ++count; jobs.set(id, { fn, ms }); return id; },
    clearTimeout(id) { jobs.delete(id); },
    fire() { const [id, { fn }] = jobs.entries().next().value; jobs.delete(id); fn(); }
  };
}

test('집중은 재실행 뒤 남은 시간을 이어가고 절전 뒤 한 번만 완료한다', () => {
  const store = localState();
  const timers = fakeTimers();
  const completed = [];
  let clock = Date.parse('2026-12-23T09:00:00Z');
  const options = { store, timers, now: () => new Date(clock), onComplete: (item) => completed.push(item) };
  const first = createFocus(options);
  for (const minutes of [0, 181, 2.5, '25', NaN]) assert.equal(first.start({ minutes }).ok, false);
  assert.equal(first.start({ minutes: 1, label: '가'.repeat(121) }).ok, false);
  const active = first.start({ minutes: 25, label: ' 읽기 ' }).item;
  assert.equal(active.label, '읽기');
  first.destroy();
  clock += 5 * 60000;
  const second = createFocus(options);
  assert.deepEqual(second.resume(), active);
  assert.equal([...timers.jobs.values()][0].ms, 20 * 60000);
  clock += 30 * 60000;
  second.resume();
  assert.equal(second.get().active, false);
  assert.deepEqual(completed, [active]);
  assert.equal(timers.jobs.size, 0);
  second.start({ minutes: 180 });
  assert.equal(second.stop().active, false);
  assert.equal(timers.jobs.size, 0);
  assert.deepEqual(completed, [active]);
});

test('성장은 하루 상한, 쓰다듬기 상한과 완료 ID를 재실행 뒤에도 지킨다', () => {
  const store = localState();
  const advanced = [];
  let date = new Date(2026, 11, 23, 23, 59);
  const options = { store, now: () => date, onChange: (item, stageUp) => { if (stageUp) advanced.push(item.stage); } };
  const care = createGrowth(options);
  assert.equal(care.get().points, 0, '들여다보기만 해서는 자라지 않는다');
  assert.equal(store.kv.get('care.growth', null), null);
  assert.equal(care.visit().points, 3);
  for (let i = 0; i < 9; i += 1) care.award('pat');
  assert.equal(care.get().points, 6);
  assert.equal(care.award('todo', 't1').points, 8);
  assert.equal(care.award('todo', 't1').points, 8);
  for (let i = 0; i < 12; i += 1) care.award('feed');
  assert.deepEqual(care.award('todo', 't2'), { stage: 1, stageLabel: '튼튼 새싹', points: 15, nextAt: 50, days: 1 });
  date = new Date(2026, 11, 24, 0, 1);
  const reopened = createGrowth(options);
  assert.equal(reopened.award('todo', 't2').points, 18);
  assert.equal(reopened.award('focus').points, 20);
  assert.deepEqual(advanced, [1]);
  store.wipe();
  assert.equal(reopened.get().points, 0);
  assert.equal(reopened.get().days, 0);
  assert.equal(reopened.visit().days, 1);
});

test('오늘은 현지 자정 기준으로 분류하고 가장 급한 제목을 아침 인사에 넣는다', () => {
  const date = new Date(2026, 11, 23, 8);
  const entries = [-1, 0, 7, 8, -3].map((d) => ({ title: String(d), due: new Date(2026, 11, 23 + d, 14).toISOString() }));
  entries.push({ title: '기한 없음', due: null });
  const getConfig = () => ({ ...DEFAULTS, persona: { speech: 'jondaemal' } });
  const lines = createLines({ getConfig, now: () => date, random: () => 0 });
  const today = createToday({ store: { todos: { list: () => entries } }, getConfig, now: () => date, lines,
    focus: { get: () => ({ active: false }) }, care: { get: () => ({ stage: 0 }) } });
  const item = today.get();
  assert.equal(item.openCount, 6);
  assert.deepEqual(item.overdue.map((t) => t.title), ['-3', '-1']);
  assert.deepEqual(item.today.map((t) => t.title), ['0']);
  assert.deepEqual(item.upcoming.map((t) => t.title), ['7']);
  assert.match(item.greeting, /"-3"부터 봐요/);
  assert.notEqual(today.get().greeting, item.greeting);
  for (const kind of ['todo', 'feed', 'pat', 'focus']) assert.notEqual(lines[kind](25), lines[kind](25));
  assert.match(lines.greeting({ date: new Date(2026, 11, 23, 22) }), /무리하지 마세요/);
});

test('집중과 쓰다듬기는 캐릭터 상태를 복구하고 방해 금지에도 집중 완료를 보낸다', () => {
  const bus = createBus();
  const timers = fakeTimers();
  const pet = createPetState({ bus, timers, onChange() {} });
  const notices = [];
  let reactions = true;
  let date = new Date(2026, 11, 23, 9);
  const getConfig = () => ({ ...DEFAULTS, pet: { ...DEFAULTS.pet, dnd: true, reactions } });
  const { focus, pat, care } = createCareServices({ bus, store: localState(), getConfig,
    now: () => date, random: () => 0, notify: (p) => { notices.push(p); bus.emit(p.event); } });
  bus.emit('dnd_on');
  focus.start({ minutes: 25 });
  assert.equal(pet.get(), 'focus');
  pat();
  assert.equal(pet.get(), 'pat');
  assert.equal([...timers.jobs.values()][0].ms, 2600);
  timers.fire();
  assert.equal(pet.get(), 'focus');
  date = new Date(2026, 11, 23, 10);
  focus.resume();
  assert.equal(pet.get(), 'cheer');
  assert.equal([...timers.jobs.values()][0].ms, 3000);
  assert.match(notices.at(-1).text, /^25분 끝!/);
  assert.equal(care.get().points, 6);
  timers.fire();
  assert.equal(pet.get(), 'sleep');
  const before = notices.length;
  reactions = false;
  pat();
  assert.equal(pet.get(), 'pat');
  assert.equal(notices.length, before);
  pet.destroy();
});

test('집중 중에는 메일과 아침 인사를 생략하고 할 일 알림은 보낸다', async () => {
  const store = localState();
  const date = new Date(2026, 11, 23, 8, 50);
  let reminder = { id: '1', title: '할 일' };
  store.todos = { dueForReminder: () => reminder ? [reminder] : [], update: () => { reminder = null; }, list: () => [] };
  const sent = [];
  let polled = 0;
  let focused = true;
  const scheduler = createScheduler({ getConfig: () => DEFAULTS, store, now: () => date, isFocused: () => focused,
    connectors: { pollAll: async () => { polled += 1; return { added: [{ title: '새 자료' }], errors: [] }; } }, say: (item) => sent.push(item) });
  await scheduler.tick();
  await scheduler.tick();
  assert.equal(polled, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].actions[0].id, 'todo_done:1');
  focused = false;
  await scheduler.tick();
  assert.equal(polled, 1);
  assert.equal(sent.length, 2);
});

test('정책, 사용 중 확인, 바로 답하기, 일반 엔진 순서와 prepare 제한을 지킨다', async () => {
  let broken = false, mock = true, using = true, releases, prepares = 0;
  const calls = [];
  const direct = { busy: () => false, run: (p) => { calls.push(['direct', p]); return { ok: true }; } };
  const openCode = { busy: () => false, prepare: () => { prepares += 1; }, run: (p) => { calls.push(['openCode', p]); return { ok: true }; } };
  const instant = { match: (text) => { calls.push(['match', text]); return text === '오늘 며칠이야'; },
    run: ({ send }) => new Promise((r) => { releases = () => { send({ type: 'final', content: '23일이야', instant: true }); r({ ok: true }); }; }) };
  const options = { instant, direct, openCode, policyBroken: () => broken, policyError: '정책을 확인해 줘.',
    isMock: () => mock, useOpenCode: () => using };
  const chat = createChatService(options);
  const send = (event) => calls.push(['event', event]);
  await chat.prepare();
  const queued = chat.run({ text: '오늘 며칠이야', session: 'main', send });
  assert.equal(chat.busy(), true);
  assert.match((await chat.run({ text: '다른 질문' })).error, /앞의 일/);
  broken = true;
  assert.equal((await chat.run({ text: '다른 질문' })).error, options.policyError);
  await chat.prepare();
  assert.equal(prepares, 0);
  assert.deepEqual(calls, [['match', '오늘 며칠이야']]);
  releases();
  await queued;
  assert.equal(calls.at(-1)[1].instant, true);
  broken = false;
  const p = { text: '자료 요약', session: 'main', feedIds: ['f1', 'f2'], send };
  await chat.run(p);
  assert.deepEqual(calls.at(-1), ['direct', p]);
  mock = false;
  const realInstant = chat.run({ text: '오늘 며칠이야', session: 'main', send });
  releases();
  await realInstant;
  await chat.run(p);
  assert.deepEqual(calls.at(-1), ['openCode', p]);
  await Promise.all([chat.prepare(), chat.prepare()]);
  assert.equal(prepares, 1);
  await createChatService({ ...options, smoke: true }).prepare();
  using = false;
  await chat.prepare();
  assert.equal(prepares, 1);
});

test('단축키가 충돌해도 실행되고 설정 변경과 종료 시 자기 키를 해제한다', () => {
  const calls = [];
  const toggle = () => {};
  const shortcuts = createShortcuts({ toggle, globalShortcut: {
    register(key, cb) { assert.equal(cb, toggle); calls.push(['register', key]); return key !== 'Alt+Q'; },
    unregister: (key) => calls.push(['unregister', key])
  } });
  assert.deepEqual(shortcuts.apply({ enabled: true, quick: 'Alt+Q' }), { registered: false, accelerator: 'Alt+Q' });
  assert.deepEqual(mergeValid(DEFAULTS, { shortcut: { quick: 'Ctrl+E' } }).shortcut, DEFAULTS.shortcut);
  assert.equal(shortcuts.apply({ enabled: true, quick: 'Ctrl+E' }).registered, false);
  assert.equal(shortcuts.apply(DEFAULTS.shortcut).registered, true);
  assert.equal(shortcuts.apply({ enabled: true, quick: 'Control+Shift+Space' }).registered, true);
  shortcuts.close();
  assert.deepEqual(calls, [
    ['register', 'Alt+Q'], ['register', 'Control+Alt+M'], ['unregister', 'Control+Alt+M'],
    ['register', 'Control+Shift+Space'], ['unregister', 'Control+Shift+Space']
  ]);
});

test('빠른 창은 미리 만든 창을 다시 쓰고 바쁘거나 승인 대기이면 포커스를 잃어도 떠 있다', () => {
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send: (...args) => events.push(args) });
      this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
    }
    loadFile(file) { this.file = file; return Promise.resolve(); }
    isVisible() { return Boolean(this.visible); }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() { this.emit('focus'); }
    getBounds() { return this.bounds; }
    setPosition(x, y) { Object.assign(this.bounds, { x, y }); }
    getSize() { return [this.bounds.width, this.bounds.height]; }
    setSize(width, height) { Object.assign(this.bounds, { width, height: Math.max(height, this.bounds.height) }); } // 진짜 창처럼 늘기만 한다
    setBounds(b) { this.bounds = { ...b }; }
    setAlwaysOnTop(...a) { this.top = a; }
    destroy() { this.emit('closed'); }
  }
  let pinned = false, prepared = 0;
  const events = [];
  const windows = createWindows({ BrowserWindow: Window, getConfig: () => DEFAULTS, prepare: () => { prepared += 1; },
    keepQuick: () => pinned, screen: { getCursorScreenPoint: () => ({ x: 1200, y: 300 }),
      getDisplayNearestPoint: (p) => { assert.ok(p.x >= 1000); return { workArea: { x: 1000, y: 0, width: 800, height: 600 } }; } } });
  const win = windows.prewarmQuick();
  assert.deepEqual(win.top, [true, 'pop-up-menu'], '전체 화면 창이 있어도 뒤로 묻히지 않는 높이');
  assert.match(win.file, /quick[\\/]index\.html$/);
  assert.equal(win.options.skipTaskbar && win.options.alwaysOnTop && !win.options.frame, true);
  assert.equal(win.isVisible(), false);
  windows.toggleQuick('shortcut');
  win.webContents.emit('did-finish-load');
  assert.deepEqual(win.getBounds(), { x: 1180, y: 120, width: 440, height: 102 });
  assert.deepEqual(events, [['quick:open', { source: 'shortcut' }]]);
  assert.ok(prepared > 0);
  pinned = true;
  win.emit('blur');
  assert.equal(win.isVisible(), true);
  windows.resizeQuick(520);
  assert.deepEqual(win.getBounds(), { x: 1180, y: 80, width: 440, height: 520 }, '화면 아래로 넘치지 않게 올린다');
  windows.resizeQuick(130);
  assert.equal(win.getBounds().height, 130, '내용이 줄면 창도 줄어든다');
  pinned = false;
  win.emit('blur');
  assert.equal(win.isVisible(), false);
  assert.equal(windows.openQuick('pet'), win);
  win.emit('close', { preventDefault() {} });
  assert.equal(win.isVisible(), false);
  windows.destroy();
  assert.equal(windows.get('quick'), undefined);
});

test('IPC는 file://와 입력을 검사하고 빠른 창의 명시적 요청에서만 클립보드를 읽는다', async () => {
  const handlers = new Map();
  const sender = {};
  const win = { webContents: sender, isVisible: () => true };
  let reads = 0; let locked = true;
  const posted = [];
  registerIpc({
    ipcMain: { handle: (c, fn) => handlers.set(c, fn) },
    clipboard: { readText: async () => { reads += 1; return '가'.repeat(20001); } },
    windows: { pet: () => ({ webContents: 'pet' }), get: () => win, resizeQuick: (h) => h === 520 },
    actions: { quickOpen: (source) => posted.push(source) },
    agent: { launch: (p) => { posted.push(p); return { ok: true, done: Promise.resolve() }; } },
    focus: { start: () => ({ ok: true }) }, cozy: { clipboardLocked: () => locked }
  });
  const call = (c, p, from = sender) => handlers.get(c)({ sender: from, senderFrame: { url: 'file:///quick/index.html' } }, p);
  const blocked = await handlers.get('quick:clipboard')({ sender, senderFrame: { url: 'https://example.internal/' } });
  assert.equal(blocked.ok, false);
  assert.equal((await call('quick:clipboard', null, {})).ok, false);
  await call('quick:open', null, 'pet');
  assert.deepEqual(posted, ['pet']);
  assert.match((await call('quick:clipboard')).error, /잠가/, '회사가 잠갔으면 단추로도 읽지 않는다'); locked = false;
  assert.equal(reads, 0);
  const pasted = await call('quick:clipboard');
  assert.equal(pasted.text.length, 20000);
  assert.equal(pasted.truncated, true);
  assert.equal(reads, 1);
  for (const h of [95, 521, 200.5, '250']) assert.equal((await call('quick:resize', h)).ok, false);
  assert.equal((await call('quick:resize', 520)).ok, true);
  for (const p of [{ text: ' ' }, { text: 'x', feedIds: Array.from({ length: 11 }, (_, i) => String(i)) }, { text: 'x', feedIds: [2] },
    { text: 'x', session: 4 }, { text: 'x'.repeat(20001) }, { text: 'x', clip: 'x'.repeat(20001) }, { text: 'x', clip: 3 }]) assert.equal((await call('chat:send', p)).ok, false);
  assert.equal(posted.length, 1);
  assert.deepEqual(await call('chat:send', { text: '자료 봐줘', feedIds: ['f1'] }), { ok: true });
  assert.deepEqual(posted.at(-1).feedIds, ['f1']);
  assert.equal((await call('settings:set', { shortcut: { quick: 'Ctrl+E' } })).ok, false);
});

test('할 일 칸에서 직접 넣으면 끄덕임 사건을 내고, 빈 할 일은 거절한다', async () => {
  const handlers = new Map();
  const todos = { add: (t) => ({ id: 't1', ...t }) };
  const bus = createBus(); const fired = [];
  bus.on('*', (_p, type) => fired.push(type));
  registerIpc({ ipcMain: { handle: (c, fn) => handlers.set(c, fn) }, store: { todos }, bus });
  const call = (p) => handlers.get('todo:add')({ senderFrame: { url: 'file:///chat/index.html' } }, p);
  const added = await call({ title: ' 장보기 ' });
  assert.equal(added.ok, true);
  assert.equal(added.item.title, '장보기');
  assert.ok(fired.includes('todo_added'), '직접 넣었을 때 끄덕임 사건을 낸다');
  fired.length = 0;
  assert.equal((await call({ title: ' ' })).ok, false);
  assert.ok(!fired.includes('todo_added'), '안 넣었을 때는 끄덕이지 않는다');
});
