'use strict';

const path = require('node:path');
const page = path.join(__dirname, '../renderer/overlay/index.html');
const failed = { ok: false, verified: false };

// 좌표와 글자는 렌더러에 보내기 전에 확인한다.
function validGuide({ box, text, ms }) {
  return Array.isArray(box) && box.length === 4 &&
    Array.from(box).every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) &&
    box[0] <= box[2] && box[1] <= box[3] &&
    typeof text === 'string' && Boolean(text.trim()) && [...text].length <= 80 &&
    Number.isInteger(ms) && ms > 0 && ms <= 6000;
}

// 안내 창의 수명과 타이머를 한 곳에서 관리한다.
function createOverlay({ BrowserWindow, screen }) {
  let window;
  let loaded;
  let timer;
  let generation = 0;

  function hide() {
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

  async function show(options) {
    if (!options || !validGuide(options)) return failed;
    hide();
    const id = generation;
    const { box, text, ms } = options;
    try {
      const { bounds } = screen.getPrimaryDisplay();
      if (!window || window.isDestroyed()) {
        const current = new BrowserWindow({
          ...bounds, show: false, frame: false, transparent: true, alwaysOnTop: true,
          focusable: false, skipTaskbar: true, resizable: false, movable: false,
          minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
        });
        window = current;
        current.setIgnoreMouseEvents(true);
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
        `window.renderGuide(${JSON.stringify({ box: [...box], text })})`
      );
      if (id !== generation || current.isDestroyed()) return failed;
      if (shown !== true) return failed;
      current.showInactive();
      if (!current.isVisible()) { hide(); return failed; }
      timer = setTimeout(hide, ms);
      timer.unref();
      return { ok: true, verified: true };
    } catch {
      if (id === generation) destroy();
      return failed;
    }
  }

  return { show, hide, destroy };
}

module.exports = { createOverlay, validGuide };
