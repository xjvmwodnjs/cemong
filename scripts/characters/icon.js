// 앱 아이콘 만들기: npx electron scripts/characters/icon.js → app/assets/icon.png (투명 배경 256x256)
'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const { sprout } = require('../../app/assets/characters/poses');
const assets = path.resolve(__dirname, '../../app/assets');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { webSecurity: false } });
  await win.loadFile(path.join(__dirname, 'film.html'));
  const [cx, foot, top] = sprout.idle; const span = foot - top + 16;
  const url = await win.webContents.executeJavaScript(`(async () => { const image = new Image(); image.src = '../../app/assets/characters/sprout/idle.webp'; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256; const ctx = canvas.getContext('2d'); ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, ${cx - span / 2}, ${top - 8}, ${span}, ${span}, 0, 0, 256, 256); return canvas.toDataURL('image/png'); })()`);
  fs.writeFileSync(path.join(assets, 'icon.png'), Buffer.from(url.split(',')[1], 'base64')); app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
