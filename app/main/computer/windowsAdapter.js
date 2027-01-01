'use strict';

const path = require('node:path');
const { spawn: spawnProcess } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const { validateAction, isAlwaysBlocked, isWebTarget, describeAction } = require('./modes');
const { createTaskHelper, LATE } = require('./taskHelper');
const { EXE, fileArgs, BLOCKED: unavailable } = require('../powershell');
const { isBrowser } = require('./guard');

const late = 'Windows 응답이 늦어 창이나 동작을 확인하지 못했어. 다시 시도해 줘.';
const stopped = 'PC 동작을 멈췄어. 다시 하려면 동작을 요청해 줘.';
const helper = path.join(__dirname, 'helper.ps1');
const ocrScript = path.join(__dirname, 'ocr.ps1');
const REST_MS = 5 * 60000; // 켜 둔 도우미를 이만큼 안 쓰면 끈다

// 운영체제 호출을 주입받아 입력을 실제로 보내지 않고 검증할 수 있게 한다.
// stay: 도우미를 켜 두고 다시 쓴다. 켤 때마다 1초쯤 걸리는 준비를 한 번만 한다.
// yieldFocus: 조작 직전에 CE몽 창을 비켜 주고, 끝나면 되돌리는 함수를 돌려준다.
function createWindowsAdapter({ spawn = spawnProcess, screen, openExternal, selfPid = process.pid, yieldFocus, stay = false } = {}) {
  const pending = new Set();
  let live = null;
  let resting = null;
  let refused = !stay; // 켜 둘 수 없는 PC에서는 예전처럼 한 번 쓰고 끝낸다

  const start = (script) => spawn(EXE, fileArgs(script), {
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });

  // 글자 인식 도우미는 승인을 기다리는 동안 미리 켜 둔다. 어느 창인지 듣기 전까지는 아무것도 찍지 않고, 쓰지 않으면 1분 뒤 끈다.
  let camera = null;
  function takeCamera() {
    const mine = camera;
    camera = null;
    clearTimeout(mine?.timer);
    return mine?.child || null;
  }
  function prepareImage() {
    if (camera) return;
    let child;
    try { child = start(ocrScript); } catch { return; }
    const drop = () => { if (camera?.child === child) takeCamera(); };
    child.on('error', drop);
    child.on('close', drop);
    child.stdin.on('error', drop);
    camera = { child, timer: setTimeout(() => { drop(); child.kill(); }, 60000) };
    camera.timer.unref?.();
  }

  // 한 프로세스에 한 줄만 전달하고 stderr와 원본 응답을 노출하지 않는다.
  function request(command, timeout = 5000, signal, script = helper) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error(stopped));
      let child;
      try {
        child = (script === ocrScript && takeCamera()) || start(script);
      } catch {
        return reject(new Error(unavailable));
      }
      let output = '';
      let settled = false;

      // 종료 경로마다 타이머와 취소 리스너를 회수한다.
      function finish(error, result, kill = false) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pending.delete(cancel);
        signal?.removeEventListener('abort', cancel);
        if (kill) child.kill();
        if (error) reject(new Error(error));
        else resolve(result);
      }

      // 진행 중인 도우미의 후속 실행을 막는다.
      function cancel() {
        finish(stopped, null, true);
      }

      const timer = setTimeout(() => {
        finish(late, null, true);
      }, timeout);
      pending.add(cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      child.on('error', () => finish(unavailable));
      child.stdin.on('error', () => finish(unavailable, null, true));
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.length > 1024 * 1024) finish('Windows 응답이 너무 커. 창을 줄인 뒤 다시 시도해 줘.', null, true);
      });
      child.on('close', (code) => {
        if (settled) return;
        if (code !== 0) return finish(unavailable);
        try {
          const line = output.trim();
          if (/[\r\n]/u.test(line)) throw new Error();
          const result = JSON.parse(line);
          if (typeof result?.ok !== 'boolean') throw new Error();
          finish(null, result);
        } catch {
          finish(unavailable);
        }
      });
      child.stdin.end(JSON.stringify(command) + '\n', 'utf8');
    });
  }

  // 도우미를 미리 켠다. 말을 걸려고 창을 열었을 때 부르면, 정작 쓸 때는 기다리지 않는다.
  function warm() {
    if (refused) return;
    if (!live?.alive()) live = createTaskHelper({ spawn, script: helper, type: 'stay' });
    clearTimeout(resting);
    resting = setTimeout(() => { live?.close(); live = null; }, REST_MS);
    resting.unref?.();
  }

  // 켜 둔 도우미로 한다. 다른 일을 하는 중이거나 켜지지 않으면 한 번 쓰고 끝나는 도우미로 한다.
  async function ask(command, timeout = 5000, signal) {
    if (signal?.aborted) throw new Error(stopped);
    if (refused || live?.busy()) return request(command, timeout, signal);
    warm();
    const mine = live;
    const controller = new AbortController();
    const cancel = () => { controller.abort(); if (!mine.started()) mine.close(); };
    pending.add(cancel);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const result = await mine.ask(command, timeout, controller.signal);
      if (typeof result?.ok !== 'boolean') throw new Error();
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw new Error(stopped);
      if (mine.started()) throw new Error(error.message === LATE ? late : unavailable); // 보낸 뒤에 끊겼으면 다시 하지 않는다. 두 번 누를 수 있다
      refused = true;
      return request(command, timeout, signal);
    } finally {
      pending.delete(cancel);
      signal?.removeEventListener('abort', cancel);
    }
  }

  // 설치 유무와 실행 정책을 실제 도우미 응답으로 확인한다.
  async function available() {
    try {
      const result = await (live?.alive() ? ask : request)({ type: 'probe' });
      if (result.ok) return { ok: true, reason: null };
    } catch {}
    return { ok: false, reason: unavailable };
  }

  // 실패를 빈 목록으로 오해하지 않게 한다.
  async function listWindows({ signal } = {}) {
    const result = await ask({ type: 'list', selfPid }, 5000, signal);
    if (!result.ok || !Array.isArray(result.windows)) {
      throw new Error('창 목록을 읽을 수 없어. Windows 세션을 확인해 줘.');
    }
    return result.windows;
  }

  // UI Automation 호출이 멈춰도 3초 안에 응답을 끊는다.
  async function readActiveWindow() {
    const result = await ask({ type: 'read', selfPid }, 6000);
    if (!result.ok || !result.window) {
      throw new Error('활성 창의 글자를 읽을 수 없어. 읽을 창을 앞에 열어 줘.');
    }
    return result.window;
  }

  // 창 번호는 도우미에 구조화된 데이터로만 전달한다.
  function readElements({ handle, title, expect, timeout = 2500, signal }) {
    if (!/^[1-9]\d{0,18}$/u.test(String(handle))) throw new Error('올바른 창 번호가 필요해.');
    return ask({ type: 'elements', selfPid, handle: String(handle), title, expect }, timeout, signal);
  }

  async function findElements({ handle, title, signal }) {
    const result = await readElements({ handle, title, signal });
    if (!result.ok || !Array.isArray(result.elements)) throw new Error('창의 요소를 읽을 수 없어. 승인한 창이 열려 있는지 확인해 줘.');
    return result.elements.slice(0, 150);
  }

  async function inspectActionTarget({ handle, title, point, signal }) {
    const result = await ask({ type: 'action_target', selfPid, handle: String(handle), title, point }, 2500, signal)
      .catch(() => null);
    signal?.throwIfAborted();
    if (result?.code === 'window_changed') {
      throw Object.assign(new Error('대상 창이 바뀌었어. 창을 다시 확인해 줘.'), { friendly: true });
    }
    return result?.ok ? result.item : null;
  }

  // CE몽 바로 뒤의 창에서 골라 둔 글. allow(창)가 안 된다고 하면 그 창의 글은 아예 읽지 않는다.
  async function readSelection({ allow = () => '', signal } = {}) {
    const front = await ask({ type: 'front', selfPid }, 4000, signal);
    if (!front.ok || !front.window) return { ok: false, code: 'no_window' };
    const { handle, title, app } = front.window;
    const no = allow({ title, app });
    if (no) return { ok: false, code: 'refused', error: no };
    const read = () => ask({ type: 'selection', selfPid, handle, title }, 3000, signal);
    let r = await read();
    if (r.ok && !r.text && isBrowser(app)) { await delay(350); r = await read(); } // 브라우저는 처음 물어볼 때 글의 짜임을 만들기 시작한다
    return r.ok && r.text ? { ok: true, text: String(r.text), title, app } : { ok: false, code: r.code || 'none' };
  }

  // 승인한 창 하나를 그 순간 한 번만 메모리에서 찍어 글자만 뽑는다. 그림은 어디에도 남기지 않는다.
  async function readWindowImage({ handle, title, signal } = {}) {
    if (!/^[1-9]\d{0,18}$/u.test(String(handle))) throw new Error('올바른 창 번호가 필요해.');
    if (typeof title !== 'string' || !title.trim()) throw new Error('창 제목이 필요해.');
    // 멈추기 신호는 request가 같은 방식(친근한 안내)으로 처리한다.
    const result = await request({ type: 'ocr', selfPid, handle: String(handle), title }, 15000, signal, ocrScript);
    if (!result.ok) {
      // 도우미가 알려준 까닭만 친근하게 고른다. 그림이 찍히지 않은 경우라 안심된다.
      const cause = {
        minimized: '창이 최소화되어 있어. 화면에 띄운 뒤 다시 시도해 줘.',
        window_changed: '승인한 창이 바뀌어서 읽기를 멈췄어. 창을 다시 확인해 줘.',
        no_ocr: '이 PC에 한국어 글자 인식이 없어. Windows 언어 설정에서 한국어 OCR을 넣어 줘.',
        no_window: '창이 더 이상 없어. 창을 다시 열어 줘.',
        blank: '이 창은 보안 설정 때문에 찍히지 않아. 필요한 글을 직접 복사해서 알려 줘.',
      }[result.code];
      throw new Error(cause ?? '화면 글자를 인식하지 못했어. 다시 시도해 줘.');
    }
    if (!Array.isArray(result.lines)) throw new Error('인식 결과를 읽지 못했어. 다시 시도해 줘.');
    return { ok: true, title, text: result.lines.filter((line) => typeof line === 'string' && line).join('\n') };
  }

  // 조회가 막히거나 불완전하면 글자가 없었다는 근거로 쓰지 않는다.
  async function observe(options) {
    try {
      return await readElements(options);
    } catch {
      options.signal.throwIfAborted();
      return null;
    }
  }

  async function verifyText({ handle, expect, signal, before, deadline }) {
    while (performance.now() < deadline) {
      const remaining = deadline - performance.now();
      const after = await observe({ handle, expect, signal, timeout: Math.min(2500, remaining) });
      if (performance.now() >= deadline) break;
      if (after?.ok && after.owner !== before.owner) break;
      if (after?.ok && after.owner === before.owner && after.matched === true) return true;
      const pause = Math.min(150, deadline - performance.now());
      if (pause > 0) await delay(pause, undefined, { signal });
    }
    return false;
  }

  // 주소는 브라우저에 맡기고 앱은 바로가기가 가리키는 로컬 실행 파일만 연다.
  async function launch(target, signal) {
    if (isWebTarget(target)) {
      if (typeof openExternal !== 'function') throw new Error('주소를 열 수 없어. 기본 브라우저 설정을 확인해 줘.');
      signal.throwIfAborted();
      await openExternal(target);
      return;
    }

    const { ok, exe, original } = await ask({ type: 'resolve', target }, 5000, signal);
    if (!ok || typeof exe !== 'string' || !/^[a-z]:\\[^:\r\n]+\.exe$/iu.test(exe) ||
        isAlwaysBlocked({ type: 'launch', target: path.win32.basename(exe) }) ||
        (original && isAlwaysBlocked({ type: 'launch', target: path.win32.basename(original) }))) {
      throw new Error('실행할 앱을 찾을 수 없어. 시작 메뉴의 앱 이름과 바로가기를 확인해 줘.');
    }
    signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      const child = spawn(exe, [], { shell: false, detached: true, stdio: 'ignore' });
      child.once('error', () => reject(new Error('앱을 열 수 없어. 시작 메뉴에서 직접 열어 줘.')));
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
  }

  // 읽기 가능한 결과 외에는 운영체제가 요청을 받았다는 사실만 돌려준다.
  async function run(action, signal, handle, checkTarget) {
    if (action.type === 'launch') {
      await launch(action.target, signal);
      return { ok: true, verified: false, summary: '열기 요청을 보냈어.' };
    }
    if (action.type === 'wait') {
      await delay(action.ms, undefined, { signal });
      return { ok: true, verified: true, summary: '지정한 시간만큼 기다렸어.' };
    }
    if (action.type === 'done' || action.type === 'annotate') {
      return { ok: true, verified: false, summary: describeAction(action) };
    }
    const pointer = ['move', 'click', 'double_click', 'right_click', 'drag', 'scroll'].includes(action.type);
    if (pointer && screen && !screen.getPrimaryDisplay()) {
      throw new Error('주 모니터를 찾을 수 없어. 모니터 연결을 확인해 줘.');
    }
    if (['click', 'double_click', 'right_click'].includes(action.type) && action.x === undefined) {
      throw new Error('클릭 위치를 찾을 수 없어. 화면 좌표를 지정해 줘.');
    }
    const restore = await yieldFocus?.();
    if (signal.aborted) { restore?.(); throw new Error(stopped); }
    const { expect, ...input } = action;
    const bound = handle ? { ...input, boundHandle: String(handle) } : input;
    let verifiedText = false;
    let result;
    try {
      const before = expect && handle
        ? await observe({ handle, title: action.expectWindow, expect, signal }) : null;
      if (before?.ok && before.owner > 0) bound.boundOwner = before.owner;
      const reason = await checkTarget?.(signal);
      if (reason) return { ok: false, verified: false, summary: reason };
      signal.throwIfAborted();
      result = await ask(bound, 5000, signal);
      if (result.ok && before?.ok && before.owner > 0 && before.complete === true && before.matched === false) {
        verifiedText = await verifyText({ handle, expect, signal, before, deadline: performance.now() + 3000 });
      }
    } finally {
      restore?.();
    }
    if (!result.ok) {
      const summary = result.code === 'window_changed'
        ? '활성 창이 바뀌어서 입력을 멈췄어. 대상 창을 앞에 열고 다시 승인해 줘.'
        : 'Windows가 동작을 처리하지 못했어. 대상 창과 입력값을 확인해 줘.';
      return { ok: false, verified: false, summary };
    }
    if (expect) return {
      ok: true, verified: verifiedText,
      summary: verifiedText ? '동작 뒤 같은 창에 확인할 글자가 나타났어.' : '동작 요청을 보냈어. 확인할 글자가 새로 나타났는지는 확인하지 못했어.',
    };
    return {
      ok: true, verified: action.type === 'focus' && result.verified === true,
      summary: action.type === 'focus' && result.verified === true
        ? '창이 전환된 걸 확인했어.' : '동작 요청을 보냈어.',
    };
  }

  // 직접 호출에도 검증과 차단 규칙을 적용한다.
  async function perform(raw, { handle = null, checkTarget } = {}) {
    const { ok, action, error } = validateAction(raw);
    if (!ok || isAlwaysBlocked(action)) {
      return { ok: false, verified: false, summary: error ?? '이 동작은 실행할 수 없어. 다른 동작을 골라 줘.' };
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    pending.add(cancel);
    try {
      const result = await run(action, controller.signal, handle, checkTarget);
      controller.signal.throwIfAborted();
      return result;
    } catch (err) {
      return { ok: false, verified: false, summary: controller.signal.aborted ? stopped :
        (err instanceof Error && (err.friendly || localErrors.has(err.message)) ? err.message : unavailable) };
    } finally {
      pending.delete(cancel);
    }
  }

  // 이미 OS에 제출된 입력을 되돌릴 수 없으므로 진행 중인 호출만 취소한다.
  async function stop() {
    for (const cancel of [...pending]) cancel();
  }

  // 사용자가 맨 앞에서 보고 있는 브라우저 페이지의 주소("지금 보는 페이지에서 해 줘"). 브라우저가 아니면 빈 글
  async function readAddress({ signal } = {}) {
    const front = await ask({ type: 'front', selfPid }, 4000, signal);
    if (!front.ok || !front.window || !isBrowser(front.window.app)) return '';
    const read = async () => (await ask({ type: 'address', selfPid, handle: front.window.handle }, 3000, signal)).url || '';
    const first = await read(); if (first) return first;
    await delay(350); return read(); // 처음 물어볼 때 글의 짜임을 만들기 시작한다
  }

  // CE몽이 켠 브라우저의 창을 작업표시줄에서 감추거나 꺼낸다(web/browser.js). 도우미가 막힌 PC에서는 화면 밖에 있기만 한다
  const tuck = (pid, hide) => (Number.isInteger(pid) && pid > 0 ? ask({ type: 'tuck', pid, hide: hide === true }, 6000) : Promise.resolve({ ok: false }));

  return { id: 'windows', available, warm, tuck, readAddress, listWindows, readActiveWindow, readSelection, prepareImage, readWindowImage, findElements, inspectActionTarget, perform, stop };
}

const localErrors = new Set([
  unavailable,
  late,
  'Windows 응답이 너무 커. 창을 줄인 뒤 다시 시도해 줘.',
  '주소를 열 수 없어. 기본 브라우저 설정을 확인해 줘.',
  '실행할 앱을 찾을 수 없어. 시작 메뉴의 앱 이름과 바로가기를 확인해 줘.',
  '앱을 열 수 없어. 시작 메뉴에서 직접 열어 줘.',
  '주 모니터를 찾을 수 없어. 모니터 연결을 확인해 줘.',
  '클릭 위치를 찾을 수 없어. 화면 좌표를 지정해 줘.',
]);

module.exports = { createWindowsAdapter };
