// 캐릭터 그림판 → 자세별 투명 그림과 자리표. 사용법: npx electron scripts/characters/cut.js <원본 폴더> [캐릭터...]
// 원본 폴더: <캐릭터>/s01.png ~ s13.png (2x2칸, 단색 배경), shared/props1.png·props2.png (3x3칸). 자세 규칙은 docs/CHARACTER.md.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const SHEETS = {
  s01: ['idle', 'blink', 'left', 'right'], s02: ['wave1', 'wave2', 'listen', 'shy'], s03: ['think1', 'think2', 'work1', 'work2'],
  s04: ['guide', 'proud', 'crouch', 'jump'], s05: ['worry', 'dizzy', '', 'pout'], s06: ['ahh', 'chew1', 'chew2', 'full'],
  s07: ['held', 'fall', 'splat', 'oops'], s08: ['pat1', 'pat2', 'stretch', 'yawn'], s09: ['sleep1', 'sleep2', '', 'wake'],
  s10: ['read1', 'read2', 'hum1', 'hum2'], s11: ['mail', 'alarm', 'coffee', 'ask'], s12: ['poke', 'search', 'gift', 'heart'],
  s13: ['drowsy', 'smile', 'sit', 'sitblink']
};
const PROPS = {
  props1: ['heart', 'star', 'drop', 'note', 'zzz', 'bang', 'cloud', 'sparkle', 'leaf'],
  props2: ['bud', 'budpink', 'flower', 'bloom', 'santa', 'party', 'gift', 'petal', 'snow']
};
const OUT = path.resolve(__dirname, '../../app/assets/characters');
const start = process.argv.findIndex((value) => value.endsWith('cut.js')) + 1;
const [source, ...ids] = process.argv.slice(start);

function writePoses(all) {
  const line = (at) => `[${[at.cx, at.foot, at.top, at.neckX, at.neckY, at.fix || 1].join(', ')}]`;
  const body = Object.entries(all).map(([id, poses]) => `    ${id}: {\n${Object.entries(poses).map(([name, at]) => `      ${name}: ${line(at)}`).join(',\n')}\n    }`).join(',\n');
  fs.writeFileSync(path.join(OUT, 'poses.js'), `/* scripts/characters/cut.js가 만든 자리표. 손으로 고치지 않는다.
   자세: [무게 중심 x, 발바닥 y, 맨 위 y, 머리 장식 밑동 x, y, 크기 보정] (512칸 기준) */
(function (root) {
  'use strict';
  const poses = {\n${body}\n  };
  root.CEmongPoses = poses;
  if (typeof module === 'object' && module.exports) module.exports = poses;
})(typeof window !== 'undefined' ? window : globalThis);\n`);
}

app.whenReady().then(async () => {
  if (!source) { console.error('원본 폴더를 적어 주세요.'); return app.exit(1); }
  const dir = path.resolve(source);
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  await win.loadURL('about:blank');
  const page = JSON.stringify(path.join(__dirname, 'cut-page.js'));
  const slice = (...args) => win.webContents.executeJavaScript(`require(${page}).slice(${args.map((value) => JSON.stringify(value)).join(',')})`);
  const file = path.join(OUT, 'poses.js');
  const all = fs.existsSync(file) ? Object.fromEntries(Object.entries(require(file)).map(([id, poses]) => [id, Object.fromEntries(Object.entries(poses)
    .map(([name, [cx, foot, top, neckX, neckY, fix]]) => [name, { cx, foot, top, neckX, neckY, fix }]))])) : {};
  for (const id of ids.length ? ids : ['sprout', 'cat', 'bear', 'bot', 'props']) {
    const sheets = id === 'props' ? PROPS : SHEETS;
    const fixes = path.join(dir, id, 'fix.json'); const fix = fs.existsSync(fixes) ? JSON.parse(fs.readFileSync(fixes, 'utf8')) : {};
    if (id !== 'props') all[id] = {};
    for (const [sheet, names] of Object.entries(sheets)) {
      const png = path.join(dir, id === 'props' ? 'shared' : id, sheet + '.png');
      if (!fs.existsSync(png)) { console.log('없음:', png); continue; }
      const found = await slice(png, names, path.join(OUT, id), id === 'props' ? { grid: 3, size: 128 } : {});
      if (id !== 'props') for (const [name, at] of Object.entries(found)) all[id][name] = { ...at, ...(fix[sheet] || {}), ...(fix[name] || {}) };
    }
    console.log(id, id === 'props' ? '' : `${Object.keys(all[id]).length}자세`);
  }
  writePoses(all);
  app.exit(0);
}).catch((error) => { console.error(error && error.stack || error); app.exit(1); });
