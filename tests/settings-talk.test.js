'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DEFAULTS, ENUMS, createConfig } = require('../app/main/config');
const { SETTINGS, NOT_BY_TALK } = require('../app/main/care/settings-map');
const { createRegistry } = require('../app/main/agent/registry');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createUndo } = require('../app/main/care/undo');
const [show, change] = require('../app/main/agent/tools/settings');
const places = require('../app/renderer/shared/places');
const { OPTIONS } = require('../app/renderer/settings/settings-approval');
const { createMiniDom } = require('./helpers/minidom');

function setup(t, start = {}, locked = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'settings.json');
  const policy = path.join(dir, 'policy.json');
  fs.writeFileSync(policy, JSON.stringify({ locked }));
  const config = createConfig({ file, policyFiles: [policy] });
  config.set(start);
  const locks = new Set(Object.entries(locked).flatMap(([group, fields]) => Object.keys(fields).map((field) => `${group}.${field}`)));
  const undo = createUndo({ riskOf: () => 'write' });
  undo.watch({ transaction: (fn) => fn() });
  const end = undo.begin();
  const ctx = {
    getConfig: config.get, isLocked: (key) => locks.has(key), applySettings: config.set, undo,
    settingsSaved: () => config.status().saveResult.ok, signal: new AbortController().signal,
    asked: '설정을 바꿔 줘'
  };
  const cards = [];
  const bus = { emit() {} };
  const gate = createGate({ bus, send: (card) => { if (card.type === 'approval') cards.push(card); }, mode: () => config.get().approval.mode });
  const registry = createRegistry({ getConfig: config.get, level: () => 'simple' });
  const turn = createTurn({ registry, gate, bus, send: undo.saw, ctx });
  const call = (args) => turn.call({ id: 'settings', name: 'settings_change', arguments: args });
  const apply = (args) => { ctx.approved = change.preview(args, ctx).bind; return change.run(args, ctx); };
  return { config, file, ctx, locks, cards, gate, registry, call, apply, undo, end };
}

test('기본 설정의 모든 칸에 말로 바꾸는 방법이나 제외 이유가 있다', () => {
  const keys = Object.entries(DEFAULTS).flatMap(([group, fields]) => Object.keys(fields).map((field) => `${group}.${field}`));
  assert.deepEqual([...Object.keys(SETTINGS), ...Object.keys(NOT_BY_TALK)].sort(), keys.sort());
  for (const entry of Object.values(SETTINGS)) {
    assert.ok(entry.name && entry.say.length && entry.values && places.of(entry.place), entry.key);
    assert.equal(typeof entry.widens, 'function');
    if (ENUMS[entry.key]) assert.deepEqual(Object.keys(entry.values).sort(), [...ENUMS[entry.key]].sort(), entry.key);
  }
  assert.deepEqual(Object.fromEntries(OPTIONS.map(({ value, label }) => [value, label])), SETTINGS['approval.mode'].values);
});

test('설정 도구는 항상 보이고 검색 결과에 현재 값과 잠김을 담는다', (t) => {
  const { ctx, registry } = setup(t, { packs: { enabled: [] } }, { web: { browser: 'edge' } });
  for (const tool of [show, change]) {
    assert.equal(registry.get(tool.name), tool);
    assert.ok(registry.specs().some((spec) => spec.function.name === tool.name));
  }
  assert.deepEqual(show.run({ query: '브라우저' }, ctx).data, [{
    key: 'web.browser', name: '브라우저', place: '웹 대신 보기', current: '엣지',
    choices: SETTINGS['web.browser'].values, locked: true, note: '팀에서 정해 둔 값'
  }]);
  assert.deepEqual(show.run({}, ctx).data['물어보는 정도'], ['물어보는 정도']);
  const none = show.run({ query: 'update.key' }, ctx); assert.match(none.summary, /못 찾았어/); assert.ok(Object.keys(none.data).length > 5); assert.doesNotMatch(JSON.stringify(none), /update\.key/);
});

test('settings_change는 알아서 하기에서도 넓히기 카드를 띄운다', async (t) => {
  const { call, ctx, cards, config, gate, undo, end, file } = setup(t, { approval: { mode: 'auto' } });
  const mode = change.preview({ key: 'approval.mode', value: 'auto' }, { ...ctx, getConfig: () => DEFAULTS });
  assert.equal(mode.must, true);
  assert.match(mode.body, /물어보는 정도: 바꾸는 일마다 묻기 → 알아서 하기/);
  const result = call({ key: 'app.keepDays', value: 7 });
  await new Promise(setImmediate);
  assert.equal(cards.length, 1);
  assert.match(cards[0].body, /기록 보관 기간\(일\): 0 → 7[\s\S]*지워/);
  assert.equal(config.get().app.keepDays, 0);
  gate.respond(cards[0].id, 'once');
  assert.equal((await result).verified, true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).app.keepDays, 7);
  const back = undo.run(end());
  assert.equal(back.ok, true);
  assert.equal(back.beyond, '');
  assert.equal(config.get().app.keepDays, 0);
});

test('좁히기는 바로 통과하고 팀 잠금과 범위 오류는 카드 없이 알려 준다', async (t) => {
  const { call, cards, config } = setup(t, { approval: { mode: 'smart' } }, { web: { logins: true } });
  assert.equal((await call({ key: 'approval.mode', value: 'ask' })).verified, true);
  assert.equal((await call({ key: 'app.textSize', value: 'large' })).verified, true);
  assert.equal(config.get().approval.mode, 'ask');
  assert.match((await call({ key: 'web.logins', value: false })).summary, /팀에서 정해 둔 값/);
  assert.match((await call({ key: 'pet.size', value: 999 })).summary, /90부터 240까지/);
  assert.match((await call({ key: 'approval.mode', value: 'maybe' })).summary, /바꾸는 일마다 묻기/);
  assert.equal(cards.length, 0);
});

test('남의 글을 읽은 뒤에는 가벼운 설정 변경도 물어본다', async (t) => {
  const { call, ctx, cards, gate, config } = setup(t, { approval: { mode: 'auto' } });
  ctx.tainted = true;
  const result = call({ key: 'app.theme', value: 'dark' });
  await new Promise(setImmediate);
  assert.equal(cards.length, 1);
  gate.respond(cards[0].id, 'deny');
  assert.equal((await result).ok, false);
  assert.equal(config.get().app.theme, 'light');
});

test('카드를 본 뒤 값이나 잠김이 바뀌면 저장을 멈춘다', (t) => {
  const { ctx, config, locks } = setup(t);
  const args = { key: 'approval.mode', value: 'auto' };
  ctx.approved = change.preview(args, ctx).bind;
  config.set({ approval: { mode: 'smart' } });
  assert.match(change.run(args, ctx).summary, /그사이에/);
  assert.equal(config.get().approval.mode, 'smart');
  ctx.approved = change.preview(args, ctx).bind;
  locks.add(args.key);
  assert.match(change.run(args, ctx).summary, /팀에서 정해 둔 값/);
});

test('목록은 한 항목씩 더하고 빼며 중간 변경 없이 되돌린다', (t) => {
  const { ctx, config, apply, undo, end } = setup(t);
  const key = 'files.allowedDirs';
  const add = { key, add: 'C:\\work' };
  assert.throws(() => change.preview({ key, value: ['C:\\work'] }, ctx), /한 항목씩/);
  assert.equal(change.preview(add, ctx).must, true);
  assert.equal(apply(add).verified, true);
  assert.deepEqual(config.get().files.allowedDirs, ['C:\\work']);
  assert.equal(apply(add).summary, '이미 그렇게 되어 있어.');
  const remove = { key, remove: add.add };
  assert.equal(change.preview(remove, ctx).light, true);
  assert.equal(apply(remove).verified, true);
  assert.deepEqual(config.get().files.allowedDirs, []);
  assert.equal(undo.run(end()).did.length, 2);
  assert.deepEqual(config.get().files.allowedDirs, []);
});

test('폴더는 주소와 범위를 함께 적고, 같은 폴더를 다시 적으면 바뀌며, 넓어질 때만 꼭 묻는다', (t) => {
  const { ctx, config, apply } = setup(t);
  const key = 'folder.places';
  const places = () => config.get().folder.places;
  assert.throws(() => change.preview({ key, add: 'work|read' }, ctx), /폴더 주소/);
  assert.throws(() => change.preview({ key, add: 'C:\\work|write' }, ctx), /폴더 주소/);
  const card = change.preview({ key, add: 'C:\\work|read' }, ctx);
  assert.equal(card.must, true);
  assert.match(card.body, /C:\\work \(아래 폴더까지, 읽기만\)/);
  assert.match(apply({ key, add: 'C:\\work|read' }).data.note, /folder\.scope/);
  assert.equal(change.preview({ key, add: 'c:\\WORK|only|read' }, ctx).light, true, '좁히는 것은 가볍게 묻는다');
  assert.equal(change.preview({ key, add: 'C:\\work' }, ctx).must, true, '읽기만에서 고치기까지');
  assert.equal(change.preview({ key, remove: 'C:\\work' }, ctx).must, true, '읽기만 줄을 빼면 그 폴더가 다시 열릴 수 있다');
  apply({ key, add: 'c:\\WORK' });
  assert.deepEqual(places(), ['c:\\WORK']);
  assert.equal(change.preview({ key, remove: 'C:\\work' }, ctx).light, true);
  const wide = { key: 'folder.scope', value: 'all' };
  assert.match(change.preview(wide, ctx).body, /그때그때 골라 줄게 → 이 PC의 모든 폴더[\s\S]*파일 찾고 읽고 저장하기도 함께 켜/);
  assert.equal(apply(wide).verified, true);
  assert.deepEqual([config.get().folder.scope, config.get().capabilities.files], ['all', true]);
});

test('화면 권한을 함께 바꿀 때 두 값을 카드와 되돌리기에 묶는다', (t) => {
  const { ctx, config, apply, undo, end } = setup(t);
  const args = { key: 'computer.mode', value: 'drive' };
  assert.match(change.preview(args, ctx).body, /화면 대신 하기도 함께 켜/);
  assert.equal(apply(args).verified, true);
  assert.equal(config.get().capabilities.computer, true);
  assert.equal(undo.run(end()).ok, true);
  assert.equal(config.get().computer.mode, 'off');
  assert.equal(config.get().capabilities.computer, false);
});

test('되돌리기는 새 값을 덮어쓰지 않고 저장 실패는 확인했다고 말하지 않는다', (t) => {
  const { ctx, config, apply, undo, end } = setup(t);
  assert.equal(apply({ key: 'app.theme', value: 'dark' }).verified, true);
  config.set({ app: { theme: 'system' } });
  assert.equal(undo.run(end()).skipped.length, 1);
  ctx.settingsSaved = () => false;
  assert.equal(apply({ key: 'app.theme', value: 'dark' }).verified, false);
});

test('물어보는 정도 카드는 고른 값을 저장하고 팀 고정값이면 선택을 잠근다', () => {
  const { ui } = createMiniDom();
  const window = { CEmongUI: ui, CEmongPlaces: places };
  for (const file of ['settings-fields.js', 'settings-sections.js', 'settings-approval.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/renderer/settings', file), 'utf8'), { window });
  }
  const patches = [];
  const container = ui.el('div');
  const draw = (locked) => window.CEmongSettingsSections.renderSection(container, {
    ui, settings: { approval: { mode: 'smart' } }, policy: { locked }, savePatch: (patch) => patches.push(JSON.parse(JSON.stringify(patch)))
  }, 'approval');
  draw({});
  const radios = container.querySelectorAll('input');
  assert.deepEqual(radios.map((r) => [r.value, r.checked]), [['ask', false], ['smart', true], ['auto', false]]);
  assert.match(container.textContent, /보내기·결재·삭제 단추는 언제나 직접 눌러/);
  assert.match(container.textContent, /중요한 것만 물어봐/);
  radios[0].dispatch('change');
  assert.deepEqual(patches, [{ approval: { mode: 'ask' } }]);
  draw({ approval: { mode: 'smart' } });
  assert.ok(container.querySelectorAll('input').every((r) => r.disabled));
  assert.match(container.textContent, /팀에서 정한 값/);
});

test('함께 바뀌지 않은 설정이 나중에 달라져도 바꾼 설정은 되돌릴 수 있다', (t) => {
  const { config, apply, undo, end } = setup(t, { folder: { scope: 'pick' }, capabilities: { files: true } });
  assert.equal(apply({ key: 'folder.scope', value: 'list' }).ok, true); const id = end();
  config.set({ capabilities: { files: false } });
  const r = undo.run(id); assert.equal(config.get().folder.scope, 'pick', JSON.stringify(r)); assert.equal(config.get().capabilities.files, false);
});
