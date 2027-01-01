'use strict';
// 물어보는 정도(ask·smart·auto)를 바꿔도 지켜야 할 것: 늘 묻는 일, 남의 글을 읽은 뒤, 사람이 없는 때.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGate } = require('../app/main/agent/gate');
const { freely, readOutside, readMarks } = require('../app/main/agent/approve');
const { createBus } = require('../app/main/bus');

function gateFor(mode) {
  const cards = []; let gate;
  gate = createGate({ bus: createBus(), mode: () => mode, send: (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(() => gate.respond(e.id, 'once')); } } });
  return { cards, ask: async (tool, ctx = {}, view = {}) => { const before = cards.length; const c = { asked: '해 줘', session: 's', ...ctx }; await gate.ask({ name: 't', capability: 'folder', preview: () => ({ title: 't', body: '', ...view }), ...tool }, {}, c); return { asked: cards.length > before, free: c.free, approved: c.approved }; } };
}
const TOOLS = { edit: { risk: 'write' }, read: { risk: 'sensitive' }, run: { risk: 'control' }, share: { risk: 'external', capability: 'team' } };

test('고른 만큼만 카드를 건너뛴다', async () => {
  const want = { ask: [true, true, true, true], smart: [false, false, true, true], auto: [false, false, false, false] };
  for (const [mode, asked] of Object.entries(want)) {
    const g = gateFor(mode); const got = [];
    for (const t of Object.values(TOOLS)) got.push((await g.ask(t)).asked);
    assert.deepEqual(got, asked, mode);
  }
});

test('카드 없이 해도 preview가 묶은 대상은 그대로 넘기고, 묻지 않았다고 표시한다', async () => {
  const r = await gateFor('auto').ask(TOOLS.run, {}, { bind: { command: 'git status' } });
  assert.equal(r.free, true);
  assert.deepEqual(r.approved, { command: 'git status' });
  assert.equal((await gateFor('ask').ask(TOOLS.run)).free, false);
});

test('늘 묻는 일은 알아서 하기에서도 묻는다', async () => {
  for (const t of Object.values(TOOLS)) assert.equal((await gateFor('auto').ask(t, {}, { must: true })).asked, true);
});

test('사람이 시키지 않았거나 보고 있지 않으면 묻는 정도를 낮춰도 통하지 않는다', async () => {
  for (const mode of ['smart', 'auto']) {
    assert.equal((await gateFor(mode).ask(TOOLS.edit, { asked: '' })).asked, true);
    const gate = createGate({ bus: createBus(), mode: () => mode, send: () => assert.fail('카드를 띄우면 안 된다') });
    assert.equal(await gate.ask({ name: 't', ...TOOLS.edit, preview: () => ({ title: '' }) }, {}, { asked: 'x', unattended: true }), false);
  }
});

test('남의 글을 읽은 뒤에는 밖으로 나가는 일과 명령을 묻고, 읽은 그 자리의 일만 이어서 한다', async () => {
  const after = (...from) => { const ctx = {}; from.forEach((f) => readOutside(ctx, f)); return ctx; };
  const g = gateFor('auto');
  assert.equal((await g.ask(TOOLS.run, after('folder'))).asked, false);          // 폴더를 읽고 그 폴더에서 명령
  assert.equal((await g.ask(TOOLS.run, after('folder', '?'))).asked, true);      // 메일도 읽었다
  assert.equal((await g.ask(TOOLS.share, after('folder'))).asked, true);
  const press = { risk: 'control', capability: 'web' };
  assert.equal((await g.ask(press, after('web:a.test'), { home: 'web:a.test' })).asked, false);
  assert.equal((await g.ask(press, after('web:b.test'), { home: 'web:a.test' })).asked, true); // 다른 사이트의 글이 시킨 일일 수 있다
  assert.equal((await g.ask(press, after('web:a.test'), { home: '' })).asked, true);
  assert.equal((await g.ask(press, after('?'), { home: '?' })).asked, true);     // 모르는 곳끼리는 같은 곳이 아니다
  assert.equal((await g.ask(TOOLS.edit, after('?'))).asked, false);              // 이 PC 안에서 되돌릴 수 있는 일
  assert.equal((await g.ask(TOOLS.edit, { ...after('?'), careful: () => true })).asked, true); // 남의 글을 따라간 적이 있는 모델
  assert.equal((await g.ask({ ...TOOLS.share, source: 'x:1' }, after('folder'))).asked, true);
});

test('출처를 모르는 옛 대화 기록은 모르는 곳으로 친다', () => {
  assert.deepEqual(readMarks({ tainted: true }), { tainted: true, from: ['?'] });
  const ctx = { tainted: true }; readOutside(ctx, 'folder');
  assert.deepEqual([...ctx.readFrom], ['?', 'folder']);
  assert.deepEqual(readMarks({}), {});
  assert.equal(freely('auto', { risk: 'control', capability: 'folder' }, {}, { asked: 'x', tainted: true }), false);
  assert.equal(freely('nope', { risk: 'write' }, {}, { asked: 'x' }), false);
});
