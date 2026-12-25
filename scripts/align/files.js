'use strict';
// 맞춤 도구들이 함께 쓰는 파일 다루기. 쓰다 만 파일을 남기지 않고, 고치기 전의 것을 사본으로 둔다.
const fs = require('node:fs');
const path = require('node:path');
const { DIR } = require('./sheet');

const stampOf = (d = new Date()) => d.toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-');

// 쓰다 만 파일이 남지 않게 옆에 쓴 뒤 이름을 바꾼다.
function writeSafe(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, text, 'utf8');
  try { fs.renameSync(temp, file); } catch (e) { fs.rmSync(temp, { force: true }); throw new Error(`${path.basename(file)}을 쓰지 못했어요(${e.code}). 다른 프로그램이 열고 있으면 닫아요.`); }
}

function keepCopy(root, names) {
  const dir = path.join(root, DIR, '사본', stampOf());
  for (const name of names) { const from = path.join(root, name); if (!fs.existsSync(from)) continue; fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(from, path.join(dir, path.basename(name))); }
  return fs.existsSync(dir) ? path.relative(root, dir) : '';
}
module.exports = { writeSafe, keepCopy };
