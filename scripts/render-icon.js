'use strict';
// 앱 아이콘 만들기: electron scripts/render-icon.js  → app/assets/cemong/icon.png (투명 배경 256x256)
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadFile(path.join(__dirname, 'sheet.html'));
  const url = await win.webContents.executeJavaScript(`(() => { const t = document.createElement('canvas'); t.width = t.height = 512; CEmong.draw(t, 'idle', 200, { shadow: false });
    const c = document.getElementById('c'); c.width = c.height = 256; c.getContext('2d').drawImage(t, 60, 60, 400, 400, 0, 0, 256, 256); return c.toDataURL('image/png'); })()`);
  fs.writeFileSync(path.join(__dirname, '../app/assets/cemong/icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
