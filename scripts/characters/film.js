// 동작 확인용 필름. 사용법: npx electron scripts/characters/film.js <결과.png> <캐릭터,...> <상태,...|all> [간격ms] [장수] [크기] [--dark] [--stage=3] [--dress=santa]
'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const args = process.argv.slice(process.argv.findIndex((value) => value.endsWith('film.js')) + 1);
const flag = (name) => (args.find((value) => value.startsWith(`--${name}`)) || '').split('=')[1];
const [out, who = 'sprout', what = 'all', every = '160', frames = '10', size = '180'] = args.filter((value) => !value.startsWith('--'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { webSecurity: false } });
  win.webContents.on('console-message', (event) => console.log(event.message));
  await win.loadFile(path.join(__dirname, 'film.html'));
  const all = Object.keys(require('../../app/assets/characters/motion').ACTS);
  const rows = who.split(',').flatMap((character) => (what === 'all' ? all : what.split(',')).map((state) => ({ character, state, stage: Number(flag('stage')) || 0, dress: flag('dress') || '', act: flag('act') })));
  const url = await win.webContents.executeJavaScript(`film(${JSON.stringify(rows)}, ${JSON.stringify({ every: Number(every), frames: Number(frames), size: Number(size), dark: args.includes('--dark') })})`);
  fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64')); app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
