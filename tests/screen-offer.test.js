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
test('브라우저 창이면 한 번은 뒤에서 하라고 돌려보낸다. 사용자가 그 창에서 해 달라고 했으면 그 창에서 한다', async () => {
  const site = () => fakeScreen({ title: '업무 포털', app: 'chrome', site: 'https://portal.example.internal/', items: [field('검색어'), button('조회')] });
  const open = (asked, web = {}) => { const model = site(); model.settings = {}; const t = talk(model, { asked, computer: { direct: true } }); t.ctx.web = web; const was = t.getConfig; t.ctx.getConfig = () => { const c = was(); return { ...c, capabilities: { ...c.capabilities, web: true } }; }; return t; };
  const t = open('포털에서 라인 A 찾아 줘'); let r = await t.call('screen_start', { window: '업무 포털', ...PLAN }); assert.equal(r.ok, false); assert.match(r.summary, /web_open/); assert.equal(t.tasks.active(), false);
  r = await t.call('screen_start', { window: '업무 포털', ...PLAN }); assert.equal(r.ok, true, '뒤에서 해 보고도 안 됐으면 맡는다'); t.tasks.stop();
  for (const asked of ['이 창에서 라인 A 찾아 줘', '업무 포털 화면에서 라인 A 찾아 줘', '열어 둔 탭에 적어 줘']) { const u = open(asked); assert.equal((await u.call('screen_start', { window: '업무 포털', ...PLAN })).ok, true, asked); u.tasks.stop(); }
  const plain = open('포털에서 라인 A 찾아 줘', null); assert.equal((await plain.call('screen_start', { window: '업무 포털', ...PLAN })).ok, true, '웹 대신 보기가 없으면 창으로'); plain.tasks.stop();
});
