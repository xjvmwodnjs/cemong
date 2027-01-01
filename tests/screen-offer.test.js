'use strict';
// 화면 대신 하기는 마지막 길이다. 켜지 않은 사람에게는 꼭 필요할 때만 "내가 대신 해 볼까?" 하고 묻고, 웹에서 되는 일은 창을 맡지 않고 뒤에서 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { field, button, fakeScreen, talk } = require('./helpers/screen');
const direct = require('../app/main/computer/direct');
const { createRegistry } = require('../app/main/agent/registry');

const PLAN = { goal: '이름 적기', plan: ['이름 칸에 적기'] };
// 아직 안 켠 사람. 카드에서 "응"을 누르면 켜진다
function fresh(more = {}) {
  const model = fakeScreen({ title: '장비 등록', app: 'eqtool', items: [field('이름')] }); model.settings = { mode: 'off', direct: false, ...more.settings };
  const t = talk(model, { asked: '장비 등록 창에 이름 적어 줘', ...more }); let turned = 0;
  t.ctx.computer.turnOn = () => { turned += 1; if (more.locked) return false; model.settings = { ...model.settings, mode: 'drive' }; return true; };
  return { ...t, model, turned: () => turned };
}

test('꺼져 있으면 허락받기 전에는 창을 보지도 않고, 카드에서 허락하면 켜고 그 창을 맡는다', async () => {
  const t = fresh(); const r = await t.call('screen_start', { window: '장비 등록', ...PLAN });
  assert.equal(r.ok, true, r.summary); assert.equal(t.turned(), 1); assert.equal(t.cards.length, 1); assert.match(t.cards[0].title, /화면을 보고 해야 하는 일이야. 내가 대신 해 볼까\?/); assert.match(t.cards[0].body, /할 일: 이름 적기[\s\S]*보내기, 결재, 삭제/);
  assert.equal((await t.call('screen_do', { steps: [{ do: 'type', target: '이름', text: 'E-7' }] })).ok, true); assert.equal(t.model.items[0].value, 'E-7'); t.tasks.stop();
  const no = fresh({ answer: 'deny' }); assert.equal((await no.call('screen_start', { window: '장비 등록', ...PLAN })).denied, true); assert.equal(no.turned(), 0); assert.deepEqual(no.model.calls, [], '거절하면 어떤 창이 떠 있는지도 보지 않는다');
});
test('꺼져 있고 창 이름이 없으면 기능만 켜고 다음 호출에서 창 이름으로 묻는다', async (t) => {
  const u = fresh({ screen: { handle: '7' } });
  t.after(() => u.tasks.stop());
  const r = await u.call('screen_start', PLAN);
  assert.equal(r.ok, true);
  assert.match(r.summary, /screen_start.*앞에 있는 창 이름으로/);
  assert.match(u.cards[0].title, /화면 대신 하기를 켤까/);
  assert.match(u.cards[0].body, /기능만 켤게/);
  assert.deepEqual(u.model.calls, []);
  assert.equal(u.turned(), 1);
  assert.equal(u.tasks.active(), false);
  assert.equal((await u.call('screen_start', PLAN)).ok, true);
  assert.equal(u.cards.length, 2);
  assert.match(u.cards[1].body, /창: 장비 등록/);
});
test('회사가 막았거나 자리에 없으면 켜지지 않는다', async () => {
  const t = fresh({ locked: true }); const r = await t.call('screen_start', { window: '장비 등록', ...PLAN }); assert.equal(r.ok, false); assert.match(r.summary, /회사 정책/); assert.deepEqual(t.model.calls, []);
  const alone = fresh({ unattended: true }); assert.equal((await alone.call('screen_start', { window: '장비 등록', ...PLAN })).ok, false); assert.equal(alone.cards.length, 0); assert.equal(alone.turned(), 0);
});
test('물어봐도 되는 때: 아직 안 정한 사람만. "안 해"를 고른 사람과 정책이 막은 곳에서는 도구가 보이지 않는다', () => {
  const off = { capabilities: { computer: false }, computer: { mode: 'off' } };
  assert.equal(direct.askable(off), true); assert.equal(direct.askable({ ...off, computer: { mode: 'off', offer: false } }), false); assert.equal(direct.askable({ ...off, computer: { mode: 'drive' } }), false);
  for (const locked of [{ computer: { mode: 'off' } }, { capabilities: { computer: false } }, { computer: { tasks: false } }]) assert.equal(direct.askable(off, locked), false, JSON.stringify(locked));
  assert.equal(direct.askable(off, { computer: { direct: false } }), true);
  const shown = (askable) => createRegistry({ getConfig: () => off, askable: () => askable }).specs().map((x) => x.function.name).filter((n) => n.startsWith('screen_'));
  assert.deepEqual(shown(false).filter((n) => ['screen_start', 'screen_do'].includes(n)), []); assert.deepEqual(shown(true).filter((n) => ['screen_start', 'screen_do'].includes(n)).sort(), ['screen_do', 'screen_start']);
});
test('안 하기로 한 설정은 computer가 켜져 있어도 숨기고 카드도 만들지 않는다', async () => {
  const u = fresh({ settings: { offer: false } });
  assert.equal(u.getConfig().capabilities.computer, true);
  for (const level of ['full', 'simple', 'text']) {
    const registry = createRegistry({ getConfig: u.getConfig, askable: () => direct.askable(u.getConfig()), level: () => level });
    assert.equal(registry.get('screen_start'), null);
    assert.equal(registry.get('screen_do'), null);
    assert.ok(!registry.specs().some((x) => ['screen_start', 'screen_do'].includes(x.function.name)));
  }
  assert.equal((await u.call('screen_start', PLAN)).ok, false);
  assert.equal(u.cards.length, 0);
  assert.equal(u.turned(), 0);
  assert.deepEqual(u.model.calls, []);
});
test('카드를 띄운 뒤 안 하기로 바뀌면 허락을 받아도 켜지 않는다', async () => {
  const u = fresh();
  const start = require('../app/main/agent/tools/screen')[0];
  u.ctx.approved = (await start.preview(PLAN, u.ctx)).bind;
  u.model.settings.offer = false;
  await assert.rejects(start.run(PLAN, u.ctx), /꺼져 있어/);
  assert.equal(u.turned(), 0);
});
test('브라우저 창이면 웹을 써 볼 기회를 두 번 준다. 사용자가 그 창에서 해 달라고 했으면 그 창에서 한다', async () => {
  const site = () => fakeScreen({ title: '업무 포털', app: 'chrome', site: 'https://portal.example.internal/', items: [field('검색어'), button('조회')] });
  const open = (asked, web = {}) => { const model = site(); model.settings = {}; const t = talk(model, { asked, computer: { direct: true } }); t.ctx.web = web; const was = t.getConfig; t.ctx.getConfig = () => { const c = was(); return { ...c, capabilities: { ...c.capabilities, web: true } }; }; return t; };
  const t = open('포털에서 라인 A 찾아 줘'); let r = await t.call('screen_start', { window: '업무 포털', ...PLAN }); assert.equal(r.ok, false); assert.match(r.summary, /web_open/); assert.equal(t.tasks.active(), false);
  r = await t.call('screen_start', { window: '업무 포털', ...PLAN }); assert.equal(r.ok, false); assert.match(r.summary, /web_open/); assert.equal(t.cards.length, 0);
  r = await t.call('screen_start', { window: '업무 포털', ...PLAN }); assert.equal(r.ok, true); t.tasks.stop();
  const tried = open('포털에서 라인 A 찾아 줘', { resolve: () => ({}), may: () => ({ no: '웹에서 열 수 없는 곳이야.' }) });
  assert.match((await tried.call('screen_start', { window: '업무 포털', ...PLAN })).summary, /web_open/);
  assert.equal((await tried.call('web_open', { to: '업무 포털' })).ok, false);
  assert.equal((await tried.call('screen_start', { window: '업무 포털', ...PLAN })).ok, true); tried.tasks.stop();
  for (const asked of ['이 창에서 라인 A 찾아 줘', '업무 포털 화면에서 라인 A 찾아 줘', '열어 둔 탭에 적어 줘']) { const u = open(asked); assert.equal((await u.call('screen_start', { window: '업무 포털', ...PLAN })).ok, true, asked); u.tasks.stop(); }
  const plain = open('포털에서 라인 A 찾아 줘', null); assert.equal((await plain.call('screen_start', { window: '업무 포털', ...PLAN })).ok, true, '웹 대신 보기가 없으면 창으로'); plain.tasks.stop();
});

test('꺼진 상태에서 브라우저 이름만 받으면 핸들이 없어도 사용자가 고른 창으로 보지 않는다', async () => {
  const u = fresh();
  u.ctx.web = {};
  const getConfig = u.ctx.getConfig;
  u.ctx.getConfig = () => { const c = getConfig(); return { ...c, capabilities: { ...c.capabilities, web: true } }; };
  const r = await u.call('screen_start', { window: '크롬', ...PLAN });
  assert.match(r.summary, /web_open/);
  assert.equal(u.cards.length, 0);
  assert.equal(u.turned(), 0);
});
