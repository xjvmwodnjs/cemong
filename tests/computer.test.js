'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { checkMode, validateAction, describeAction, isAlwaysBlocked, withPermission } = require('../app/main/computer/modes');
const { createComputer } = require('../app/main/computer');
const { createWindowsAdapter } = require('../app/main/computer/windowsAdapter');
const { createOpenDiveAdapter, toOpenDive, fromOpenDive } = require('../app/main/computer/openDiveAdapter');

const click = { type: 'click', x: 0, y: 1000 };

test('도움 수준을 고르면 권한도 함께 켜지고, 사용자가 따로 끈 것은 건드리지 않는다', () => {
  const now = (mode, computer = false) => ({ computer: { mode }, capabilities: { computer } });
  assert.deepEqual(withPermission({ computer: { mode: 'drive' } }, now('off')), { computer: { mode: 'drive' }, capabilities: { computer: true } });
  assert.deepEqual(withPermission({ computer: { mode: 'off' } }, now('drive', true)), { computer: { mode: 'off' } });
  assert.deepEqual(withPermission({ computer: { mode: 'drive' }, capabilities: { computer: false } }, now('off')).capabilities, { computer: false });
  for (const patch of [{ pet: { size: 1 } }, { computer: { adapter: 'windows' } }, { capabilities: { computer: false } }, { computer: { mode: 'drive' } }]) assert.equal(withPermission(patch, now('drive')), patch);
});

test('동작의 좌표, 필드, 키, 시간 범위를 검사한다', () => {
  assert.deepEqual(validateAction({ ...click, extra: true }).action, click);
  assert.deepEqual(validateAction({ type: 'key', keys: [' Control ', 'A'] }).action.keys, ['ctrl', 'a']);
  assert.equal(validateAction({ type: 'wait' }).action.ms, 500);
  assert.equal(validateAction({ type: 'launch', target: '업무 편집기' }).ok, true);
  assert.equal(validateAction({ type: 'launch', target: 'https://llm.example.internal/' }).ok, true);
  for (const invalid of [
    { type: 'constructor' }, { ...click, x: 1001 }, { ...click, y: Infinity },
    { type: 'drag', x: 1, y: 2 }, { type: 'wait', ms: -1 }, { type: 'wait', ms: 10001 },
    { type: 'scroll', dx: 0.5 }, { type: 'key', keys: new Array(1) },
    { type: 'key', keys: ['ctrl', 'control'] }, { ...click, expectWindow: '' },
    { type: 'launch', target: 'app.exe --flag' }, { type: 'launch', target: 'app & other' },
    { type: 'launch', target: 'file:///sample.exe' },
    { type: 'launch', target: 'https://user@llm.example.internal/' },
    { type: 'launch', target: 'https:///llm.example.internal/' },
  ]) assert.equal(validateAction(invalid).ok, false, JSON.stringify(invalid));
  assert.match(describeAction(click), /클릭/u);
});

test('셸, 스크립트, 시스템 단축키는 어떤 모드에서도 실행하지 않는다', () => {
  for (const target of ['cmd.exe', 'PowerShell ISE', 'Windows Terminal', 'wt', 'bash.exe', 'RegEdit', '예제.PS1', '예제.vbs']) {
    assert.equal(isAlwaysBlocked({ type: 'launch', target }), true, target);
  }
  for (const keys of [['DEL', 'alt', 'control'], ['r', 'left-win'], ['Super', 'x', 'shift']]) {
    assert.equal(isAlwaysBlocked({ type: 'key', keys }), true);
  }
  assert.equal(isAlwaysBlocked({ type: 'key', keys: ['ctrl', 'a'] }), false);
  assert.equal(checkMode('off', { type: 'done' }).allowed, false);
  assert.equal(checkMode('unexpected', click).allowed, false);
  assert.equal(checkMode('guide', { type: 'annotate' }).allowed, false);
  assert.equal(checkMode('dry-run', { type: 'wait' }).allowed, false);
  assert.equal(checkMode('background', click).allowed, false);
  assert.equal(checkMode('background', { type: 'focus' }).allowed, true);
  assert.equal(checkMode('drive', click).allowed, true);
});

test('설정과 정책을 지키고 변경된 설정과 무관하게 시작한 어댑터에서 중단한다', async () => {
  let mode = 'off';
  let id = 'windows';
  const performed = [];
  const calls = [];
  const mock = {
    available: async () => ({ ok: true, reason: null }),
    listWindows: async () => [{ handle: '42', title: '업무', app: 'editor' }],
    readActiveWindow: async () => ({ title: '업무', app: 'editor', text: '예제' }),
    perform: (action) => {
      performed.push(action);
      if (action.type === 'wait') return new Promise(() => {});
      return { ok: true, verified: false, summary: '요청을 보냈어.' };
    },
    stop: async () => { calls.push('windows'); },
  };
  const pc = createComputer({
    getConfig: () => ({ computer: { mode, adapter: id } }),
    adapters: { windows: mock, opendive: createOpenDiveAdapter() },
  });

  assert.equal((await pc.status()).mode, 'off');
  await assert.rejects(pc.readActiveWindow());
  assert.equal((await pc.perform(click)).ok, false);
  mode = 'guide';
  assert.deepEqual(await pc.perform(click), { ok: true, verified: false, summary: describeAction(click) });
  mode = 'drive';
  assert.equal((await pc.perform({ type: 'launch', target: 'cmd' })).ok, false);
  assert.equal(performed.length, 0);
  assert.equal((await pc.listWindows())[0].handle, '42');
  assert.equal((await pc.readActiveWindow()).text, '예제');
  const pending = pc.perform({ type: 'wait', ms: 10000 });
  assert.equal((await pc.perform(click)).ok, false);
  id = 'opendive';
  await pc.stop();
  assert.equal((await pending).ok, false);
  assert.deepEqual(calls, ['windows']);
  assert.equal((await pc.status()).stopped, true);
  id = 'windows';
  assert.equal((await pc.perform(click)).ok, true);
  assert.equal((await pc.status()).stopped, false);
  assert.deepEqual(performed, [{ type: 'wait', ms: 10000 }, click]);
});

test('OpenDive 공통 동작을 변환하고 미연결 상태를 알려준다', async () => {
  const actions = [
    { ...click, type: 'move' }, { ...click, button: 'middle' }, { ...click, type: 'double_click' },
    { ...click, type: 'right_click' }, { type: 'drag', from_x: 0, from_y: 0, to_x: 1000, to_y: 1000 },
    { type: 'scroll', dx: 2, dy: -4 }, { type: 'type', text: '한글 😀' },
    { type: 'key', keys: ['ctrl', 'a'] }, { type: 'wait', ms: 10000 },
    { type: 'launch', target: '편집기' }, { type: 'annotate', box: [0, 0, 500, 500], color: '#ffffff', text: '여기' },
    { type: 'done', summary: '여기까지', finish_on_success: true },
  ];
  for (const action of actions) assert.deepEqual(fromOpenDive(toOpenDive(action)), action);
  assert.deepEqual(toOpenDive({ ...click, expectWindow: '업무' }), click);
  assert.throws(() => fromOpenDive({ ...click, x: 2000 }));
  assert.throws(() => toOpenDive({ type: 'focus', handle: '42' }));
  const adapter = createOpenDiveAdapter();
  assert.equal((await adapter.available()).ok, false);
  assert.equal((await adapter.perform(click)).verified, false);
  await assert.rejects(adapter.listWindows());
});

// 가짜 프로세스가 실제 Windows 입력 없이 JSON 라인과 종료를 흉내 낸다.
function mockSpawn(reply, requests) {
  return (exe, args, options) => {
    assert.match(exe, /powershell\.exe$/iu);
    assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-File']);
    assert.equal(options.shell, false);
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { child.emit('close', 1); return true; };
    child.stdin.setEncoding('utf8');
    child.stdin.once('data', (line) => {
      assert.match(line, /^[^\r\n]+\n$/u);
      const command = JSON.parse(line);
      requests.push(command);
      const response = reply(command);
      if (response) queueMicrotask(() => {
        child.stdout.end(JSON.stringify(response) + '\n', 'utf8');
        child.emit('close', 0);
      });
    });
    return child;
  };
}

test('Windows 어댑터의 조회·Unicode·창 변경·검증 응답을 가짜 도우미로 확인한다', async () => {
  const requests = [];
  const window = { title: '업무', app: 'editor', text: '한글 😀' };
  const adapter = createWindowsAdapter({
    spawn: mockSpawn((cmd) => {
      if (cmd.type === 'list') return { ok: true, windows: [{ handle: '42', title: window.title, app: window.app }] };
      if (cmd.type === 'read') return { ok: true, window };
      if (cmd.expectWindow) return { ok: false, code: 'window_changed' };
      return { ok: true, verified: true };
    }, requests),
  });
  assert.equal((await adapter.available()).ok, true);
  assert.equal((await adapter.listWindows())[0].handle, '42');
  assert.deepEqual(await adapter.readActiveWindow(), window);
  assert.match((await adapter.perform({ ...click, expectWindow: '업무' })).summary, /활성 창/u);
  assert.equal((await adapter.perform({ type: 'type', text: window.text })).verified, false);
  assert.equal((await adapter.perform({ type: 'focus', handle: '42' })).verified, true);
  assert.equal(requests[3].expectWindow, '업무');
  assert.equal(requests[4].text, window.text);
  assert.deepEqual(requests[3], { ...click, expectWindow: '업무' });
});

test('Windows 도우미 차단과 중단을 표면에 알린다', async () => {
  const missing = createWindowsAdapter({ spawn: () => { throw new Error('ENOENT'); } });
  assert.equal((await missing.available()).ok, false);
  const adapter = createWindowsAdapter({ spawn: mockSpawn(() => null, []) });
  const input = adapter.perform(click);
  const wait = adapter.perform({ type: 'wait', ms: 10000 });
  await nextTurn();
  await adapter.stop();
  assert.equal((await input).ok, false);
  assert.equal((await wait).ok, false);
  assert.equal((await adapter.perform({ type: 'wait', ms: 0 })).verified, true);
});

test('같은 창에 새로 나타난 글만 검증에 쓴다', async () => {
  for (const scenario of ['existing', 'new', 'differentOwner', 'incomplete']) {
    const requests = [];
    const elements = [{ name: '저장 완료', type: 'Button', enabled: true, x: 15, y: 15, box: [10, 10, 20, 20] }];
    let sent = false;
    const adapter = createWindowsAdapter({
      spawn: mockSpawn((cmd) => {
        if (cmd.type === 'elements') {
          return {
            ok: true, elements, owner: sent && scenario === 'differentOwner' ? 102 : 101,
            matched: scenario === 'existing' || sent, complete: scenario !== 'incomplete',
          };
        }
        sent = true;
        return { ok: true };
      }, requests),
    });
    assert.deepEqual(await adapter.findElements({ handle: '42' }), elements);
    const result = await adapter.perform({ ...click, expectWindow: '업무', expect: '저장 완료' }, { handle: '42' });
    assert.equal(result.ok, true);
    assert.equal(result.verified, scenario === 'new');
    assert.equal(requests[2].boundHandle, '42');
    assert.equal(requests[2].boundOwner, 101);
    assert.equal(requests[2].expect, undefined);
    assert.equal(requests[1].handle, '42');
    if (['new', 'differentOwner'].includes(scenario)) assert.equal(requests[3].handle, '42');
    else assert.equal(requests.length, 3);
  }
});

test('바로가기의 실제 실행 파일과 원래 파일명을 차단한다', async () => {
  const requests = [];
  const adapter = createWindowsAdapter({
    spawn: mockSpawn(() => ({ ok: true, exe: 'C:\\Sample\\Example.exe', original: 'PowerShell.EXE' }), requests),
  });
  assert.equal((await adapter.perform({ type: 'launch', target: '예제' })).ok, false);
  assert.deepEqual(requests, [{ type: 'resolve', target: '예제' }]);
});
