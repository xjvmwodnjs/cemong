'use strict';
// 7z·rar·tar.bz2·tar.xz·zst·cab·iso. Windows에 들어 있는 tar.exe에게 통로로 넣어 주고 tar로 묶인 것을 받는다. 디스크에 풀어 두지 않고 메모리에서만 본다.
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

// 돌려주는 것: [{ name, bytes }]
function unpack(b, name = '', { run = spawnSync } = {}) {
  const r = run(TAR, ['-cf', '-', '--format=gnutar', '@-'], { input: b, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: MOST, timeout: 90000, windowsHide: true, cwd: path.dirname(TAR) });
  if (r.error?.code === 'ENOBUFS') throw say('풀면 200MB가 넘어서 못 읽어. 필요한 파일만 꺼내서 줘.');
  const files = r.stdout?.length ? openTar(r.stdout) : [];
  if (files.length) return files;
  if (isZstd(b) && zlib.zstdDecompressSync) try { return [{ name: path.basename(name).replace(/\.zst$/i, '') || 'file', bytes: zlib.zstdDecompressSync(b, { maxOutputLength: MOST }) }]; } catch { /* 아래에서 말한다 */ }
  throw say('암호가 걸렸거나 이 PC가 모르는 압축이라 못 풀어. 풀어서 주거나 .zip으로 다시 묶어 줘.');
}
module.exports = { unpack, isOther };
