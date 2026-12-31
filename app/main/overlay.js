'use strict';

const path = require('node:path');
const page = path.join(__dirname, '../renderer/overlay/index.html');
const failed = { ok: false, verified: false };

// 좌표와 글자는 렌더러에 보내기 전에 확인한다. hold면 hide를 부를 때까지 둔다(맡은 창의 테두리).
function validGuide({ box, text, ms, hold }) {
  return Array.isArray(box) && box.length === 4 &&
    Array.from(box).every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) &&
    box[0] <= box[2] && box[1] <= box[3] &&
    typeof text === 'string' && Boolean(text.trim()) && [...text].length <= 80 &&
    (hold === true || (Number.isInteger(ms) && ms > 0 && ms <= 6000));
}

// 안내 창의 수명과 타이머를 한 곳에서 관리한다.
function createOverlay({ BrowserWindow, screen }) {
  let window;
  let loaded;
  let timer;
  let generation = 0;
  let holding = false;

  function hide() {
    holding = false;
    generation += 1;
    clearTimeout(timer);
    if (window && !window.isDestroyed()) window.hide();
  }

  function destroy() {
    hide();
    const current = window;
    window = undefined;
    loaded = undefined;
    if (current && !current.isDestroyed()) current.destroy();
  }

  // rect는 화면의 진짜 점 좌표 [왼쪽, 위, 오른쪽, 아래]. 그 창이 있는 모니터를 찾아 그 안의 0~1000으로 바꾼다.
  function place({ rect, ...options }) {
    if (!rect) return { ...options, bounds: screen.getPrimaryDisplay().bounds };
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) return options;
    const [x, y, right, bottom] = rect.map(Math.round);
    const at = screen.screenToDipRect(null, { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) });
    const { bounds } = screen.getDisplayMatching(at);
    const part = (v, from, size) => Math.max(0, Math.min(1000, ((v - from) / size) * 1000));
    return { ...options, bounds, box: [part(at.x, bounds.x, bounds.width), part(at.y, bounds.y, bounds.height), part(at.x + at.width, bounds.x, bounds.width), part(at.y + at.height, bounds.y, bounds.height)] };
  }

  async function show(options) {
    const guide = options ? place(options) : null;
    if (!guide || !validGuide(guide)) return failed;
    const { box, text, ms, hold, bounds } = guide;
    if (hold && holding && window && !window.isDestroyed()) generation += 1; else hide(); // 테두리의 글만 바뀔 때는 껐다 켜지 않는다. 깜빡인다
    const id = generation;
    try {
      if (!window || window.isDestroyed()) {
        const current = new BrowserWindow({
          ...bounds, show: false, frame: false, transparent: true, alwaysOnTop: true,
          focusable: false, skipTaskbar: true, resizable: false, movable: false,
          minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
        });
        window = current;
        current.setIgnoreMouseEvents(true);
        current.setAlwaysOnTop?.(true, 'pop-up-menu'); // 전체 화면 창이 있어도 뒤로 밀리지 않는 단계(windows.js의 raise)
        const contents = current.webContents;
        for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
          contents.on(event, (e) => e.preventDefault());
        }
        contents.setWindowOpenHandler(() => ({ action: 'deny' }));
        loaded = current.loadFile(page);
      }
      const current = window;
      await loaded;
      if (id !== generation || current.isDestroyed()) return failed;
      current.setBounds(bounds);
      const shown = await current.webContents.executeJavaScript(
        `window.renderGuide(${JSON.stringify({ box: [...box], text, ...(hold ? { frame: true } : {}) })})`
      );
      if (id !== generation || current.isDestroyed()) return failed;
      if (shown !== true) return failed;
      current.showInactive();
      if (!current.isVisible()) { hide(); return failed; }
      holding = hold === true;
      if (!hold) { timer = setTimeout(hide, ms); timer.unref(); }
      return { ok: true, verified: true };
    } catch {
      if (id === generation) destroy();
      return failed;
    }
  }

  return { show, hide, destroy };
}

module.exports = { createOverlay, validGuide };
