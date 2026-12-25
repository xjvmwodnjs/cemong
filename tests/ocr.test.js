'use strict';
// 화면 글자 인식(screen_read)이 승인한 창 하나만, 그 순간 한 번만 찍는지 가짜 도우미로 본다.
const test = require('node:test');
const { fileArgs } = require('../app/main/powershell');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { createComputer } = require('../app/main/computer');
const { createWindowsAdapter } = require('../app/main/computer/windowsAdapter');
const { createOpenDiveAdapter } = require('../app/main/computer/openDiveAdapter');
const desktop = require('../app/main/agent/tools/desktop');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createRegistry } = require('../app/main/agent/registry');
const { createBus } = require('../app/main/bus');
const { DEFAULTS } = require('../app/main/config');

// 가짜 프로세스: 요청받은 스크립트와 명령을 기록하고 한 줄 JSON으로 답한다.
function mockSpawn(reply, requests) {
  return (exe, args, options) => {
    assert.match(exe, /powershell\.exe$/iu);
    assert.deepEqual(args.slice(0, -1), fileArgs('x').slice(0, -1));
    assert.equal(options.shell, false);
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { child.emit('close', 1); return true; };
    child.stdin.setEncoding('utf8');
    child.stdin.once('data', (line) => {
      const command = JSON.parse(line);
      requests.push({ script: path.basename(args.at(-1)), command });
      const response = reply(command, args.at(-1));
      if (response) queueMicrotask(() => {
        child.stdout.end(JSON.stringify(response) + '\n', 'utf8');
        child.emit('close', 0);
      });
    });
    return child;
  };
}

test('Windows 어댑터는 승인한 창을 ocr.ps1로 한 번만 찍어 글자만 돌려준다', async () => {
  const requests = [];
  const lines = ['고객A 시험 결과 3건', 'NO.42'];
  const adapter = createWindowsAdapter({
    spawn: mockSpawn((command) => (command.type === 'ocr' ? { ok: true, title: '보고서', lines } : { ok: true }), requests),
  });
  const result = await adapter.readWindowImage({ handle: '42', title: '보고서' });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].script, 'ocr.ps1');
  assert.deepEqual(requests[0].command, { type: 'ocr', selfPid: process.pid, handle: '42', title: '보고서' });
  assert.deepEqual(result, { ok: true, title: '보고서', text: '고객A 시험 결과 3건\nNO.42' });
  // 다른 조회는 여전히 helper.ps1을 쓴다.
  await adapter.available();
  assert.equal(requests[1].script, 'helper.ps1');
});

test('최소화·제목 바뀜·인식 없음을 친근한 말로만 알리고 잘못된 창 번호로는 도우미를 안 부른다', async () => {
  for (const [code, message] of [
    ['minimized', /최소화/u],
    ['window_changed', /바뀌어서/u],
    ['no_ocr', /한국어 글자 인식이 없/u],
    ['blank', /보안 설정 때문에/u],
    ['helper_error', /인식하지 못했/u],
  ]) {
    const requests = [];
    const adapter = createWindowsAdapter({ spawn: mockSpawn(() => ({ ok: false, code }), requests) });
    await assert.rejects(adapter.readWindowImage({ handle: '42', title: '보고서' }), message, code);
    assert.equal(requests.length, 1, code);
  }
  const requests = [];
  const adapter = createWindowsAdapter({ spawn: mockSpawn(() => ({ ok: true, lines: [] }), requests) });
  await assert.rejects(adapter.readWindowImage({ handle: '4x2', title: '보고서' }), /창 번호/u);
  await assert.rejects(adapter.readWindowImage({ handle: '42', title: '' }), /창 제목/u);
  await assert.rejects(adapter.readWindowImage({ handle: '42' }), /창 제목/u);
  assert.equal(requests.length, 0);
});

test('대화를 멈추거나 이미 멈춘 상태면 찍기를 끊는다', async () => {
  const requests = [];
  const adapter = createWindowsAdapter({
    // 답이 없는 도우미: 멈추기 전까지는 기다린다.
    spawn: (exe, args) => {
      assert.match(exe, /powershell\.exe$/iu);
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.kill = () => { child.emit('close', 1); return true; };
      return child;
    },
  });
  const controller = new AbortController();
  const pending = adapter.readWindowImage({ handle: '42', title: '보고서', signal: controller.signal });
  await nextTurn();
  controller.abort();
  await assert.rejects(pending, /멈췄어/u);
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(adapter.readWindowImage({ handle: '42', title: '보고서', signal: stopped.signal }), /멈췄어/u);
  assert.equal(requests.length, 0);
});

test('computer는 Windows 어댑터에만 화면 글자 인식을 맡긴다', async () => {
  const config = structuredClone(DEFAULTS);
  config.capabilities.window = true;
  const called = [];
  const mock = {
    available: async () => ({ ok: true, reason: null }),
    listWindows: async () => [{ handle: '42', title: '업무', app: 'viewer' }],
    readWindowImage: async (options) => { called.push(options); return { ok: true, title: '업무', text: '읽은 글', lines: [] }; },
    findElements: async () => [],
    readActiveWindow: async () => ({ title: '업무', text: '글' }),
    perform: async () => ({ ok: true, verified: false, summary: '요청' }),
    stop: async () => {},
  };
  const pc = createComputer({ getConfig: () => config, adapters: { windows: mock, opendive: createOpenDiveAdapter() } });
  assert.equal((await pc.readWindowImage({ handle: '42', title: '업무' })).text, '읽은 글');
  assert.deepEqual(called, [{ handle: '42', title: '업무' }]);
  config.computer.adapter = 'opendive';
  await assert.rejects(pc.readWindowImage({ handle: '42', title: '업무' }), /Windows 어댑터를 골라/u);
  config.computer.adapter = 'windows';
  config.capabilities.window = false;
  await assert.rejects(pc.readWindowImage({ handle: '42', title: '업무' }), /창을 조회할 수 없/u);
});

// 도구 하나를 실제 승인 절차로 부른다(거절도 본다).
async function useScreenRead(title, { decide = 'once', computer, windows } = {}) {
  const config = structuredClone(DEFAULTS);
  config.capabilities.window = true;
  const bus = createBus();
  const cards = [];
  let gate;
  const send = (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(() => gate.respond(e.id, decide)); } };
  gate = createGate({ bus, send });
  const ctx = { bus, getConfig: () => config, signal: new AbortController().signal, computer, windows };
  const turn = createTurn({ registry: createRegistry({ getConfig: () => config }), gate, bus, send, ctx });
  const result = await turn.call({ id: '1', name: 'screen_read', arguments: JSON.stringify({ title }) });
  return { result, cards, ctx };
}

const shotCounter = () => {
  let shots = 0;
  const computer = (windows) => ({
    listWindows: async () => (typeof windows === 'function' ? windows() : windows),
    readWindowImage: async ({ handle, title }) => {
      shots += 1;
      return { ok: true, title, text: '고객A 시험 결과 3건\nORDER 2026-12-24 NO.42', lines: [] };
    },
  });
  return { count: () => shots, computer };
};

test('screen_read는 승인한 창만 찍고 거절하면 아예 찍지 않는다', async () => {
  const target = { handle: '42', title: '원격 업무 화면', app: 'mstsc' };
  const shots = shotCounter();
  const yes = await useScreenRead('원격 업무 화면', { computer: shots.computer([target]) });
  assert.equal(yes.cards.length, 1);
  assert.equal(yes.cards[0].body.split('\n')[0], '창: 원격 업무 화면');
  assert.match(yes.cards[0].body, /그림은 저장하지 않아/u);
  assert.ok(yes.result.ok && yes.ctx.tainted);
  assert.match(yes.result.data, /^<자료 제목="원격 업무 화면">\n[\s\S]*\n<\/자료>$/u);
  assert.ok(yes.result.data.includes('고객A 시험 결과 3건'));
  assert.equal(shots.count(), 1);
  // 승인을 거절하면 도우미를 부르지 않는다.
  const denied = await useScreenRead('원격 업무 화면', { computer: shots.computer([target]), decide: 'deny' });
  assert.equal(denied.cards.length, 1);
  assert.equal(denied.result.ok, false);
  assert.equal(shots.count(), 1);
});

test('screen_read는 승인한 창이 바뀌면 멈추고 결과 글은 12,000자에서 자른다', async () => {
  const target = { handle: '42', title: '스캔 문서', app: 'viewer' };
  let shots = 0;
  let moved = false;
  const computer = {
    listWindows: async () => [moved ? { ...target, handle: '43' } : target],
    readWindowImage: async ({ title }) => {
      shots += 1;
      return { ok: true, title, text: '가'.repeat(30000), lines: [] };
    },
  };
  const read = desktop.find((entry) => entry.name === 'screen_read');
  const signal = new AbortController().signal;
  // 승인 전 미리보기에서 본 창 번호를 묶어 둔다.
  const preview = await read.preview({ title: '스캔 문서' }, { computer, signal });
  assert.equal(preview.bind.handle, '42');
  // 승인을 기다리는 사이 창이 바뀌면 찍지 않고 멈춘다.
  moved = true;
  const stopped = await read.run({ title: '스캔 문서' }, { computer, approved: preview.bind, signal });
  assert.equal(stopped.ok, false);
  assert.match(stopped.summary, /바뀌어서/u);
  assert.equal(shots, 0);
  // 제대로 승인된 호출은 글자를 12,000자에서 자른다.
  moved = false;
  const approved = await useScreenRead('스캔 문서', { computer });
  assert.equal(approved.result.data.split('\n')[1].length, 12000);
  assert.ok(approved.result.data.length < 12100);
  assert.equal(shots, 1);
});

test('screen_read는 같은 제목의 창, CE몽 창, 비밀번호 창을 승인 없이 거절한다', async () => {
  const shots = shotCounter();
  const duplicated = shots.computer([{ handle: '1', title: '메모', app: 'a' }, { handle: '2', title: '메모', app: 'b' }]);
  const duplicatedResult = await useScreenRead('메모', { computer: duplicated });
  assert.equal(duplicatedResult.cards.length, 0);
  assert.match(duplicatedResult.result.summary, /여러 개/u);

  for (const title of ['CE몽', 'KeePass 2.51', 'Bitwarden - 비밀번호 관리', '1Password 8']) {
    const blocked = shots.computer([{ handle: '9', title, app: 'vault' }]);
    const result = await useScreenRead(title, { computer: blocked });
    assert.equal(result.cards.length, 0, title);
    assert.equal(result.result.ok, false, title);
    assert.match(result.result.summary, /읽지 않아/u, title);
  }
  const byApp = await useScreenRead('내 보관함', { computer: shots.computer([{ handle: '9', title: '내 보관함', app: 'KeePass' }]) });
  assert.equal(byApp.result.ok, false, '제목에 없어도 앱 이름으로 가린다');
  assert.equal(shots.count(), 0);

  // 승인 없이 run을 직접 부르면 찍지 않고 실패로 돌려준다.
  const read = desktop.find((entry) => entry.name === 'screen_read');
  const naked = await read.run({ title: '메모' }, { computer: shots.computer([{ handle: '1', title: '메모' }]) });
  assert.equal(naked.ok, false);
  assert.equal(shots.count(), 0);
});
