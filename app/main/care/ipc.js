'use strict';
// 되돌리기, 옷장, 입력 추천, 고른 글, 엽서가 화면과 주고받는 통로(ipc.js가 부른다).
const fs = require('node:fs/promises');
const postcard = require('./postcard');

function registerCozyIpc(on, { cozy, undo, learned, windows, clipboard, nativeImage, dialog, BrowserWindow }) {
  on('undo:run', (id) => { const r = undo.run(String(id)); return r.ok ? { ok: true, text: `${r.did.join('. ')}.` } : { ok: false, error: r.error }; });
  on('tune:peek', (text) => ({ ok: true, item: cozy.tune.peek(text) }));
  on('tune:apply', (text) => cozy.tune.apply(text));
  on('wardrobe:get', () => ({ ok: true, item: cozy.wardrobe.get() }));
  on('wardrobe:wear', (id) => cozy.wardrobe.wear(String(id)));
  // 입력 추천의 재료. 외운 일 이름, 되풀이한 말, 이름 붙인 시간대뿐이다.
  on('chat:suggest', () => ({ ok: true, jobs: learned.list().map((r) => r.name), often: cozy.habits.often(), places: cozy.zones.places() }));
  // 다른 창에서 골라 둔 글. 빠른 창의 단추를 누른 직후에만(preload의 pressed) 읽는다.
  on('pick:text', (_p, e) => { const win = windows.get('quick'); return win?.isVisible() && e.sender === win.webContents ? cozy.selection.read() : { ok: false, error: '빠른 창에서 단추를 눌러 줘.' }; });
  on('postcard:art', (p) => postcard.art({ character: String(p.character), pose: String(p.pose), props: p.props }));
  on('postcard:copy', async (url) => { const image = postcard.pictureOf(nativeImage, url); if (!image) return { ok: false, error: '그림을 만들지 못했어.' }; await clipboard.writeImage(image); return { ok: true }; });
  on('postcard:save', async (url, e) => {
    const image = postcard.pictureOf(nativeImage, url); if (!image) return { ok: false, error: '그림을 만들지 못했어.' };
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: '마음엽서.png', filters: [{ name: '그림', extensions: ['png'] }] });
    if (r.canceled) return { ok: false, canceled: true, error: '저장하지 않았어.' };
    await fs.writeFile(r.filePath, image.toPNG());
    return { ok: true };
  });
}
module.exports = { registerCozyIpc };
