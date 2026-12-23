'use strict';
// 캐릭터를 고친 뒤 한눈에 확인하는 도구: electron scripts/render-sheet.js 출력.png [frames 상태이름]
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('render-sheet.js')) + 1);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadFile(path.join(__dirname, 'sheet.html'));
  const url = await win.webContents.executeJavaScript(`(() => {
    const only = ${JSON.stringify(args[1] === 'frames' ? args[2] : '')};
    const list = only ? Array.from({length: 12}, (_, i) => [only, i / 12]) : Object.keys(CEmong.states).map((s) => [s, {idle: .02, greet: .3, success: .2, sleep: .25, work: .1, listen: .2}[s] ?? .25]);
    const size = 400, cols = 4, c = document.getElementById('c');
    c.width = size * cols; c.height = size * Math.ceil(list.length / cols);
    const g = c.getContext('2d'); g.fillStyle = '#eef3f1'; g.fillRect(0, 0, c.width, c.height);
    list.forEach(([s, p], i) => { const t = document.createElement('canvas'); t.width = t.height = size; CEmong.draw(t, s, p * CEmong.states[s].duration);
      g.drawImage(t, (i % cols) * size, Math.floor(i / cols) * size); g.fillStyle = "#466"; g.font = "18px sans-serif"; g.fillText(s, (i % cols) * size + 8, Math.floor(i / cols) * size + 22); });
    return c.toDataURL('image/png'); })()`);
  fs.writeFileSync(path.resolve(args[0]), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
