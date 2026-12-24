'use strict';

const ACCELERATORS = Object.freeze(['Control+Alt+M', 'Control+Alt+Space', 'Control+Shift+Space', 'Alt+Q']);

function createShortcuts({ globalShortcut, toggle }) {
  let status = { registered: false, accelerator: null };
  function close() {
    if (status.registered) globalShortcut.unregister(status.accelerator);
    status = { ...status, registered: false };
  }
  function apply({ enabled, quick }) {
    close();
    status = { registered: false, accelerator: ACCELERATORS.includes(quick) ? quick : null };
    if (!enabled || !status.accelerator) return status;
    try { status.registered = globalShortcut.register(status.accelerator, toggle); } catch { /* 키를 쓸 수 없어도 메뉴는 쓴다. */ }
    return status;
  }
  return { apply, close, get: () => ({ ...status }) };
}

// 맡은 창을 돕는 동안에만 Esc를 "멈춰"로 쓴다. 돌려주는 함수를 부르면 Esc가 원래대로 돌아간다. 못 쓰면 null.
const holdEscape = (globalShortcut) => (stop) => {
  let on = false;
  try { on = globalShortcut.register('Escape', stop); } catch { /* 다른 프로그램이 쓰고 있으면 대화창의 멈추기로 멈춘다 */ }
  return !on ? null : () => { if (on) globalShortcut.unregister('Escape'); on = false; };
};

module.exports = { holdEscape, ACCELERATORS, createShortcuts };
