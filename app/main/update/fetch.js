'use strict';
// 새 판의 파일 하나를 조각조각 받아 풀고, 지문이 맞을 때만 내놓는다. 끊기면 받은 데까지 남겨 두었다가 이어 받는다.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { computeSha256 } = require('../install');

const SLACK = 1024 * 1024; // 압축이 안 되는 파일은 조금 커진다
const broken = () => Object.assign(new Error('받은 파일이 원본과 달라서 버렸어. 다음에 처음부터 다시 받을게.'), { broken: true });
const sizeOf = async (file) => { try { return (await fsp.stat(file)).size; } catch { return -1; } };

/* into 폴더에 <지문> 이름으로 둔다. going이 false를 주면 멈춘다(끄는 중이거나 이 판을 그만 받기로 함).
   풀어낸 크기를 세면서 약속한 크기를 넘으면 바로 그만둔다. 작은 압축 파일 하나로 디스크를 채우지 못하게. */
async function fetchFile({ source, sha256, size, into, going = () => true, onBytes = () => {} }) {
  const file = path.join(into, sha256);
  if (await sizeOf(file) === size && await computeSha256(file) === sha256) return file;
  const part = `${file}.gz`;
  await fsp.mkdir(into, { recursive: true });
  let at = Math.max(0, await sizeOf(part));
  for (let total = Infinity; at < total;) {
    if (!going()) throw Object.assign(new Error('멈춤'), { stopped: true });
    const r = await source.part(sha256, at);
    total = r.size;
    if (total > size + SLACK || at > total || (!r.data.length && at < total)) { await fsp.rm(part, { force: true }); throw broken(); }
    if (r.data.length) await fsp.appendFile(part, r.data);
    at += r.data.length;
    onBytes(r.data.length);
  }
  const temp = `${file}.tmp`;
  const hash = createHash('sha256');
  let bytes = 0;
  const count = new Transform({ transform(chunk, _enc, done) { bytes += chunk.length; if (bytes > size) return done(broken()); hash.update(chunk); done(null, chunk); } });
  try {
    await pipeline(fs.createReadStream(part), zlib.createGunzip(), count, fs.createWriteStream(temp));
    if (bytes !== size || hash.digest('hex') !== sha256) throw broken();
  } catch (e) {
    await fsp.rm(temp, { force: true });
    if (e.broken || /^Z_/.test(e.code || '')) { await fsp.rm(part, { force: true }); throw broken(); }
    throw e;
  }
  await fsp.rename(temp, file);
  await fsp.rm(part, { force: true });
  return file;
}
module.exports = { fetchFile };
