'use strict';
// 복사한 글, 지금 보는 창, 파일을 읽거나 복사하는 도구가 승인한 만큼만 움직이는지 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createRegistry } = require('../app/main/agent/registry');
const { createBus } = require('../app/main/bus');
const { DEFAULTS } = require('../app/main/config');

// 도구 하나를 실제 승인 절차로 부른다. 돌려주는 cards는 사용자가 본 승인 카드다.
async function use(name, args, { decide = 'once', dirs = [], ...ctx }) {
  const config = structuredClone(DEFAULTS);
  Object.assign(config.capabilities, { clipboard: true, window: true, files: true });
  config.files.allowedDirs = dirs;
  const bus = createBus();
  const cards = [];
  let gate;
  const send = (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(() => gate.respond(e.id, decide)); } };
  gate = createGate({ bus, send });
  const full = { bus, getConfig: () => config, signal: new AbortController().signal, ...ctx };
  const turn = createTurn({ registry: createRegistry({ getConfig: () => config }), gate, bus, send, ctx: full });
  const result = await turn.call({ id: '1', name, arguments: JSON.stringify(args) });
  return { result, cards, ctx: full };
}
// 진짜 Electron처럼 나중에 답한다. 바로 답하는 모의로 시험했다가 진짜 앱에서만 고장 난 적이 있다.
const board = (text = '') => ({ reads: 0, async readText() { this.reads += 1; return text; }, async writeText(next) { text = next; } });

test('복사한 글 읽기는 물어본 뒤에만 읽고, 거절하면 클립보드를 건드리지 않는다', async () => {
  const clipboard = board('회의는 3시');
  const yes = await use('clipboard_read', {}, { clipboard });
  assert.equal(yes.cards.length, 1);
  assert.ok(yes.result.ok && JSON.stringify(yes.result.data).includes('회의는 3시'));
  assert.ok(yes.ctx.tainted, '남의 글을 읽은 상태로 표시한다');
  const denied = board('비밀');
  const no = await use('clipboard_read', {}, { clipboard: denied, decide: 'deny' });
  assert.equal(denied.reads, 0);
  assert.ok(!JSON.stringify(no.result).includes('비밀'));
  assert.equal((await use('clipboard_read', {}, { clipboard: board('') })).result.ok, false, '빈 클립보드는 성공이라고 하지 않는다');
});

test('초안 복사는 카드에 보여준 글을 그대로 넣고, 들어간 것을 확인한 뒤에만 성공이라 한다', async () => {
  const clipboard = board('원래 있던 글');
  const text = '안녕하세요.\n확인 후 회신드리겠습니다.';
  const yes = await use('draft_copy', { text }, { clipboard });
  assert.equal(yes.cards[0].body, text);
  assert.ok(yes.result.ok);
  assert.equal(await clipboard.readText(), text);
  const kept = board('원래 있던 글');
  await use('draft_copy', { text }, { clipboard: kept, decide: 'deny' });
  assert.equal(await kept.readText(), '원래 있던 글');
  const stuck = { readText: async () => '다른 글', async writeText() {} };
  assert.equal((await use('draft_copy', { text }, { clipboard: stuck })).result.ok, false);
});

test('지금 창 읽기는 승인한 뒤 맨 앞 창만 읽고, 못 읽으면 이유를 말한다', async () => {
  let reads = 0;
  const computer = { readActiveWindow: async () => { reads += 1; return { title: '보고서', text: '3장 요약' }; } };
  await use('window_read', {}, { computer, decide: 'deny' });
  assert.equal(reads, 0);
  const yes = await use('window_read', {}, { computer });
  assert.equal(reads, 1);
  assert.ok(yes.result.ok && JSON.stringify(yes.result.data).includes('3장 요약') && yes.ctx.tainted);
  const blocked = await use('window_read', {}, { computer: { readActiveWindow: async () => ({ reason: '보안 창이라 읽지 못했어.' }) } });
  assert.equal(blocked.result.ok, false);
  assert.match(blocked.result.summary, /보안 창/);
});

test('파일 읽기는 카드에 실제 위치를 보여주고, 허용한 폴더 밖은 묻지도 읽지도 않는다', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-read-')));
  try {
    const inside = path.join(root, 'in');
    const outside = path.join(root, 'out');
    for (const dir of [inside, outside]) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'a.txt'), '내용'); }
    fs.symlinkSync(outside, path.join(inside, 'link'), 'junction');
    const added = [];
    const feeder = { addFile: async (file) => { added.push(file); return { ok: true, feed: { id: 'f1', title: 'a.txt' } }; } };
    const yes = await use('files_read', { path: path.join(inside, '.', 'a.txt') }, { feeder, dirs: [inside] });
    assert.equal(yes.cards[0].body, path.join(inside, 'a.txt'));
    assert.equal(yes.result.data.id, 'f1');
    for (const file of [path.join(outside, 'a.txt'), path.join(inside, 'link', 'a.txt'), path.join(inside, '..', 'out', 'a.txt')]) {
      const no = await use('files_read', { path: file }, { feeder, dirs: [inside] });
      assert.equal(no.cards.length, 0, file);
      assert.equal(no.result.ok, false, file);
    }
    await use('files_read', { path: path.join(inside, 'a.txt') }, { feeder, dirs: [inside], decide: 'deny' });
    assert.deepEqual(added, [path.join(inside, 'a.txt')]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
