'use strict';
// 7z·rar·tar.bz2·tar.xz·zst·cab·iso. Windows에 들어 있는 tar.exe에게 tar로 바꿔 달라고 하고 통로로 받는다. 디스크에 풀어 두지 않고 메모리에서만 본다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { openTar } = require('./tar');
const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const MOST = 200 * 1024 * 1024;
const say = (text) => Object.assign(new Error(text), { say: text });
const head = (b, hex) => b.subarray(0, hex.length / 2).toString('hex') === hex;
const isZstd = (b) => head(b, '28b52ffd');
const isOther = (b) => head(b, '377abcaf271c') || head(b, '526172211a07') || head(b, 'fd377a585a00') || isZstd(b) || head(b, '4d534346') || (head(b, '425a68') && b[3] >= 0x31 && b[3] <= 0x39) || b.toString('latin1', 32769, 32774) === 'CD001';

// 7z는 앞뒤로 오가며 읽어서 통로로는 못 넣는다. 압축 속의 압축처럼 파일이 따로 없으면 잠깐 적었다가 바로 지운다
function repack(b, file, run) {
  const spare = file ? '' : fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-unpack-')); const at = file || path.join(spare, 'a');
  try {
    if (spare) fs.writeFileSync(at, b);
    return run(TAR, ['-cf', '-', '--format=gnutar', `@${at}`], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: MOST, timeout: 90000, windowsHide: true, cwd: path.dirname(TAR) });
  } finally { if (spare) fs.rmSync(spare, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
}
// 돌려주는 것: [{ name, bytes }]
function unpack(b, { name = '', file = '', run = spawnSync } = {}) {
  const r = repack(b, file, run);
  if (r.error?.code === 'ENOBUFS') throw say('풀면 200MB가 넘어서 못 읽어. 필요한 파일만 꺼내서 줘.');
  const files = r.stdout?.length ? openTar(r.stdout) : [];
  if (files.length) return files;
  if (isZstd(b) && zlib.zstdDecompressSync) try { return [{ name: path.basename(name).replace(/\.zst$/i, '') || 'file', bytes: zlib.zstdDecompressSync(b, { maxOutputLength: MOST }) }]; } catch { /* 아래에서 말한다 */ }
  throw say('암호가 걸렸거나 이 PC가 모르는 압축이라 못 풀어. 풀어서 주거나 .zip으로 다시 묶어 줘.');
}
module.exports = { unpack, isOther };
