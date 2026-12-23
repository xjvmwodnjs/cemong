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

module.exports = { ACCELERATORS, createShortcuts };
