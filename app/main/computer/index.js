'use strict';

const { validateAction, checkMode, isAlwaysBlocked, canOpen } = require('./modes');
const { whyBlocked } = require('../powershell');
const stopped = { ok: false, verified: false, summary: 'PC 동작을 멈췄어. 다시 하려면 동작을 요청해 줘.' };

// 상위 승인 게이트가 호출할 단일 실행 경계를 만든다.
// tasks: 창 하나를 맡아 여러 단계를 이어 하는 쪽(task.js). 멈추기는 둘을 함께 멈춘다.
function createComputer({ getConfig, adapters, tasks = null }) {
  let active;
  let stopping;
  let isStopped = false;

  // 호출마다 설정을 읽어 사용자가 바꾼 모드를 즉시 반영한다.
  function selection() {
    const config = getConfig() ?? {};
    const { mode = 'off', adapter: id = 'windows' } = config.computer ?? {};
    return { mode: config.capabilities?.computer === false ? 'off' : mode, id, adapter: adapters[id] };
  }

  // 오류에 하위 프로세스나 창의 원문을 넣지 않는다.
  function failure(summary) {
    return { ok: false, verified: false, summary };
  }

  // 상태 확인은 설정과 실행 환경을 따로 표시한다.
  async function status() {
    const { mode, id, adapter } = selection();
    let availability;
    try { availability = await adapter?.available(); } catch {}
    return { mode, adapter: id, stopped: isStopped, ...(availability ?? { ok: false, reason: 'PC 어댑터를 확인할 수 없어. 설정을 확인해 줘.' }) };
  }

  // 켜자마자 이 PC에서 정말 되는지 본다. 안 되면 까닭과 할 일을 함께 준다.
  async function check() {
    const r = await status();
    if (r.ok) return { ok: true };
    const why = selection().id === 'windows' ? await whyBlocked() : { detail: r.reason, fix: '' };
    return { ok: false, error: why.detail, fix: why.fix };
  }

  // 창 읽기는 조작과 별개다. '지금 창 읽기'를 켰거나 조작 모드일 때만 허용한다.
  async function inspect(method, options) {
    const { mode, adapter } = selection();
    const allowed = getConfig()?.capabilities?.window === true || ['background', 'drive'].includes(mode);
    if (!allowed || !adapter) {
      throw new Error('창을 조회할 수 없어. PC 제어 모드와 어댑터를 확인해 줘.');
    }
    if (typeof adapter[method] !== 'function') throw new Error('이 어댑터에서는 창 정보를 읽을 수 없어.');
    return adapter[method](options);
  }

  // 계약의 창 목록 형태를 그대로 돌려준다.
  function listWindows(options) {
    return inspect('listWindows', options);
  }

  // 사용자가 요청한 시점에만 활성 창을 읽는다.
  function readActiveWindow() {
    return inspect('readActiveWindow');
  }

  function findElements(options) {
    return inspect('findElements', options);
  }

  function inspectActionTarget(options) {
    return inspect('inspectActionTarget', options);
  }

  // 창 도움을 켜 둔 사람에게만, 곧 쓸 도우미를 미리 켠다. 아직 아무 창도 보지 않는다.
  function warm(what = 'warm') {
    const { mode, adapter } = selection();
    if (getConfig()?.capabilities?.window === true || ['background', 'drive'].includes(mode)) adapter?.[what]?.();
  }

  // 화면 글자 인식은 Windows 어댑터만 지원한다. 다른 어댑터는 친근하게 안내한다.
  async function readWindowImage(options) {
    const { adapter } = selection();
    if (adapter && typeof adapter.readWindowImage !== 'function') {
      throw new Error('이 어댑터는 화면 글자 인식이 안 돼. 설정에서 Windows 어댑터를 골라 줘.');
    }
    return inspect('readWindowImage', options);
  }

  // 입력값, 상시 금지, 모드 순으로 검사한 뒤 한 번에 한 동작만 실행한다.
  // signal: 대화의 멈추기. handle: 승인할 때 본 창 번호.
  async function perform(raw, { signal, handle = null, requireBound = false, checkTarget } = {}) {
    if (signal?.aborted) return stopped;
    const { ok, action, error } = validateAction(raw);
    if (!ok) return failure(error);
    if (isAlwaysBlocked(action)) return failure('이 앱이나 단축키는 실행할 수 없어. 다른 동작을 골라 줘.');
    if (action.type === 'launch' && !canOpen(action.target, getConfig()?.computer?.urlHosts)) return failure('열어도 되는 주소 목록에 없어서 멈췄어.');
    const { mode, adapter } = selection();
    const decision = checkMode(mode, action);
    if (!decision.allowed) {
      return { ok: ['guide', 'dry-run'].includes(decision.reason), verified: false, summary: decision.note };
    }
    if (requireBound && !handle) return failure('승인한 창 번호가 없어. 대상 창을 다시 확인해 줘.');
    if (!adapter) return failure('PC 어댑터를 찾을 수 없어. 설정에서 어댑터를 확인해 줘.');
    if (stopping) return stopped;
    if (active) return failure('PC 동작이 진행 중이야. 끝난 뒤 다시 요청해 줘.');
    isStopped = false;
    const controller = new AbortController();
    active = { controller, adapter };
    const onAbort = () => { stop(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const cancelled = new Promise((resolve) => {
        controller.signal.addEventListener('abort', () => resolve(stopped), { once: true });
      });
      const result = await Promise.race([cancelled, adapter.perform(action, { handle, checkTarget })]);
      return controller.signal.aborted ? stopped : result;
    } catch (err) {
      if (!controller.signal.aborted && err.friendly) return failure(err.message);
      return controller.signal.aborted ? stopped : failure('PC 동작을 실행하지 못했어. 어댑터 상태를 확인해 줘.');
    } finally {
      signal?.removeEventListener('abort', onAbort);
      active = undefined;
    }
  }

  // 설정이 바뀌어도 시작한 어댑터에 중단을 전달한다.
  async function stop() {
    isStopped = true;
    tasks?.stop();
    if (stopping) return stopping;
    if (!active) return;
    const { controller, adapter } = active;
    stopping = Promise.resolve().then(() => adapter.stop()).catch(() => {}).finally(() => { stopping = undefined; });
    controller.abort();
    return stopping;
  }

  return { status, check, warm, prepareImage: () => warm('prepareImage'), listWindows, readActiveWindow, findElements, inspectActionTarget, readWindowImage, perform, stop, tasks };
}

module.exports = { createComputer };
