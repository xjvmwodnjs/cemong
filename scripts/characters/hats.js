// 모자 그림 만들기. 사용법: npx electron scripts/characters/hats.js [이름,...] [결과 폴더]. 이름을 안 적으면 전부. 모양은 hats-page.js에 있다.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const args = process.argv.slice(process.argv.findIndex((value) => value.endsWith('hats.js')) + 1);
const [only = '', out = path.join(__dirname, '../../app/assets/characters/props')] = args;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  win.webContents.on('console-message', (event) => console.log(event.message));
  await win.loadURL('data:text/html,<title>hats</title>');
  await win.webContents.executeJavaScript(fs.readFileSync(path.join(__dirname, 'hats-page.js'), 'utf8'));
  const names = await win.webContents.executeJavaScript('hatNames');
  for (const name of names.filter((n) => !only || only.split(',').includes(n))) {
    const url = await win.webContents.executeJavaScript(`hat(${JSON.stringify(name)})`);
    fs.writeFileSync(path.join(out, `${name}.webp`), Buffer.from(url.split(',')[1], 'base64')); console.log(name);
  }
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
