'use strict';
// 실제 마우스와 키보드 입력이 되는지 시험용 창에서만 확인한다. 승인한 창에 묶여 있어 다른 창에는 입력되지 않는다.
// 앞은 한 동작씩 하는 길(computer_action), 뒤는 창 하나를 맡아 하는 길(screen_do)이다.
const { app, BrowserWindow, globalShortcut, screen } = require('electron');
const { createWindowsAdapter } = require('../app/main/computer/windowsAdapter');
const { createScreenTasks } = require('../app/main/computer/task');
const { createTaskHelper } = require('../app/main/computer/taskHelper');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TITLE = 'CE몽 입력 시험';
const TEXT = '안녕 CE몽 123';
const page = `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><textarea style="position:fixed;inset:0;width:100vw;height:100vh;font-size:24px"></textarea>`;

const TASK = 'CE몽 맡은 창 시험';
const taskPage = `<!doctype html><meta charset="utf-8"><title>${TASK}</title><style>button,textarea{position:fixed;left:20px;width:200px;height:40px;font-size:16px}</style>
<textarea aria-label="메모" style="top:20px;height:80px"></textarea><button style="top:120px" onclick="note('눌림')">여기</button>
<button style="top:180px" onclick="note('가려진 단추가 눌림')">가려진 단추</button><button style="top:180px;z-index:2" onclick="note('덮개가 눌림')">덮개</button>
<p id="out" style="position:fixed;left:240px;top:120px">아직 없음</p><script>function note(t){document.getElementById('out').textContent=t}</script>`;

// 맡은 창에서 접근성 명령을 일부러 안 통하는 척해 마우스와 키보드 길로 보낸다.
async function taskCheck(check) {
  app.setAccessibilitySupportEnabled(true);
  const win = new BrowserWindow({ width: 520, height: 320, webPreferences: { sandbox: true } });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(taskPage)}`);
  win.show(); win.focus();
  await wait(1000);
  let byHand = true;
  const tasks = createScreenTasks({
    getConfig: () => ({ capabilities: { computer: true }, computer: { mode: 'drive', urlHosts: [] } }), selfPid: 0,
    createHelper: () => { const h = createTaskHelper(); return { ...h, ask: (m, t) => (byHand && ['act', 'set'].includes(m.op) ? Promise.resolve({ code: 'mouse' }) : h.ask(m, t)) }; },
    onEscape: (stop) => (globalShortcut.register('Escape', stop) ? () => globalShortcut.unregister('Escape') : null)
  });
  const look = (code) => win.webContents.executeJavaScript(code);
  const out = () => look("document.getElementById('out').textContent");
  const run = async (step) => { const r = await tasks.run([step]); await wait(200); if (!r.ok) console.log(`      ${r.problem}`); return r; };
  try {
    const seen = await tasks.begin(await tasks.prepare(TASK));
    // 화면 배율이 달라도 읽은 자리와 실제 자리가 같아야 표시와 마우스가 맞는 곳에 간다.
    const want = await look("(() => { const b = [...document.querySelectorAll('button')][0].getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })()");
    const inside = win.getContentBounds();
    const real = screen.dipToScreenRect(null, { x: inside.x + want[0], y: inside.y + want[1], width: want[2], height: want[3] });
    const got = seen.items.find((i) => i.name === '여기')?.rect ?? [0, 0, 0, 0];
    check('맡은 창: 읽은 자리가 실제 자리와 같음', Math.abs(got[0] - real.x) < 6 && Math.abs(got[1] - real.y) < 6 && Math.abs(got[2] - got[0] - real.width) < 6);
    check('맡은 창: 마우스로 누르기', (await run({ do: 'click', target: '여기' })).verified && (await out()) === '눌림');
    check('맡은 창: 키보드로 여러 줄 적기', (await run({ do: 'type', target: '메모', text: '첫 줄 가나다\n둘째 줄 123' })).verified && (await look("document.querySelector('textarea').value")) === '첫 줄 가나다\n둘째 줄 123');
    const hidden = await run({ do: 'click', target: '가려진 단추' });
    check('맡은 창: 다른 것에 덮인 단추는 누르지 않음', !hidden.ok && (await out()) === '눌림');
    byHand = false;
    check('맡은 창: Esc 키를 보내도 스스로 멈추지 않음', (await tasks.run([{ do: 'key', text: 'escape' }])).ok && tasks.active());
  } catch (e) { check(`맡은 창 (${e.message})`, false); } finally { tasks.stop(); globalShortcut.unregisterAll(); win.destroy(); }
}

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
  await taskCheck(check);
  return failed;
}
app.on('window-all-closed', () => {});
app.whenReady().then(main).catch((e) => [String(e.message)]).then((failed) => {
  console.log(failed.length ? `실패: ${failed.join(', ')} (화면이 잠겨 있으면 되지 않아)` : '모두 됐어!');
  app.exit(failed.length ? 1 : 0);
});
