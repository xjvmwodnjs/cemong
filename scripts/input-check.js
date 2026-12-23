'use strict';
// 실제 마우스와 키보드 입력이 되는지 시험용 창에서만 확인한다. 승인한 창에 묶여 있어 다른 창에는 입력되지 않는다.
const { app, BrowserWindow, screen } = require('electron');
const { createWindowsAdapter } = require('../app/main/computer/windowsAdapter');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TITLE = 'CE몽 입력 시험';
const TEXT = '안녕 CE몽 123';
const page = `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><textarea style="position:fixed;inset:0;width:100vw;height:100vh;font-size:24px"></textarea>`;

async function main() {
  const win = new BrowserWindow({ width: 520, height: 320, webPreferences: { sandbox: true } });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
  win.show();
  win.focus();
  await wait(1000);
  const pc = createWindowsAdapter({ screen, selfPid: 0 }); // 시험 창도 목록에 나오게 자기 제외를 끈다
  const me = (await pc.listWindows()).find((w) => w.title === TITLE);
  if (!me) return ['창 찾기'];
  const full = screen.getPrimaryDisplay().bounds;
  const b = win.getContentBounds();
  const at = (px, py) => ({ x: ((px - full.x) / full.width) * 1000, y: ((py - full.y) / full.height) * 1000 });
  const value = () => win.webContents.executeJavaScript('document.querySelector("textarea").value');
  const act = async (action) => { const r = await pc.perform({ ...action, expectWindow: TITLE }, { handle: me.handle }); await wait(300); return r.ok; };
  const failed = [];
  const check = (name, ok) => { console.log(`${ok ? '됨  ' : '안 됨'} ${name}`); if (!ok) failed.push(name); };
  check('창 안 클릭', await act({ type: 'click', ...at(b.x + b.width / 2, b.y + b.height / 2) }));
  check('한글 입력', (await act({ type: 'type', text: TEXT })) && (await value()) === TEXT);
  check('창 밖 클릭은 거절', !(await act({ type: 'click', ...at(b.x - 60 > full.x ? b.x - 60 : b.x + b.width + 60, b.y + b.height / 2) })));
  check('단축키', (await act({ type: 'key', keys: ['ctrl', 'a'] })) && (await act({ type: 'key', keys: ['delete'] })) && (await value()) === '');
  return failed;
}
app.whenReady().then(main).catch((e) => [String(e.message)]).then((failed) => {
  console.log(failed.length ? `실패: ${failed.join(', ')} (화면이 잠겨 있으면 되지 않아)` : '모두 됐어!');
  app.exit(failed.length ? 1 : 0);
});
