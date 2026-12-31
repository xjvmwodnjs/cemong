'use strict';
// 배포본 폴더(dist/CEmong)를 새 판 꾸러미(dist/releases)로 바꾼다. 파일마다 압축해서 지문 이름으로 두므로, 받는 쪽은 바뀐 파일만 받는다.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { digest, isPlace, NEED } = require('../../app/main/update/envelope');
const { computeSha256 } = require('../../app/main/install');
const { stop } = require('./key');

const BIG = 50 * 1024 * 1024; // 새로 받을 것이 이보다 크면 더 오래 나눠 받는다
const walk = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => { const at = rel ? `${rel}/${e.name}` : e.name; return e.isDirectory() ? walk(dir, at) : e.isFile() ? [at] : []; });

async function squeeze(write, to) {
  if (fs.existsSync(to)) return;
  const temp = `${to}.tmp`;
  await write(temp);
  fs.renameSync(temp, to);
}

// 만든 때로 번호를 매긴다(202701051430). 틀의 판 번호가 같아도 site나 정책만 바꾼 새 판을 구별할 수 있다.
const pad = (n) => String(n).padStart(2, '0');
const stampOf = (d) => Number(`${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`);
const nextNumber = (last = 0, now = new Date()) => Math.max(stampOf(now), last + 1);

/* there(sha256): 보낼 곳에 이미 있는 파일인가. 새로 올릴 양을 셀 때만 쓴다 */
async function pack({ app, out, version, release, notes = '', share = 100, over = null, bad = [], turn, there = () => false }) {
  const store = path.join(out, 'files');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(store, { recursive: true });
  const files = {};
  let [fresh, bytes] = [0, 0];
  for (const rel of walk(app)) {
    if (!isPlace(rel)) throw stop(`이 이름의 파일은 배포본에 넣을 수 없어요: ${rel}`);
    const full = path.join(app, rel);
    const sha256 = await computeSha256(full);
    files[rel] = { size: fs.statSync(full).size, sha256 };
    const to = path.join(store, `${sha256}.gz`);
    const known = fs.existsSync(to);
    await squeeze((temp) => pipeline(fs.createReadStream(full), zlib.createGzip(), fs.createWriteStream(temp)), to);
    const { size } = fs.statSync(to);
    if (!known) { bytes += size; if (!there(sha256)) fresh += size; }
  }
  const lost = NEED.filter((n) => !files[n]);
  if (lost.length) throw stop(`배포본에 꼭 있어야 할 파일이 없어요: ${lost.join(', ')}`);
  const list = Buffer.from(JSON.stringify({ files }));
  const sha256 = digest(list);
  await squeeze(async (temp) => fs.writeFileSync(temp, zlib.gzipSync(list)), path.join(store, `${sha256}.gz`));
  const card = { schema: 1, turn, release, version, list: { sha256, size: list.length }, share, over: over ?? (fresh > BIG ? 240 : 30), hold: false, bad, notes };
  return { card, count: Object.keys(files).length, bytes, fresh, blobs: new Set([sha256, ...Object.values(files).map((f) => f.sha256)]) };
}
module.exports = { pack, nextNumber, stampOf };
