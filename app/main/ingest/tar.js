'use strict';
// 리눅스 서버가 묶어 준 자료(.tar, .gz, .tar.gz). 고객이나 장비가 주는 로그가 이 모양일 때가 많다.
const { gunzipSync } = require('node:zlib');
const { decodeBytes } = require('./mime');
const ONE = 100 * 1024 * 1024;

const isGzip = (b) => b.length > 18 && b[0] === 0x1f && b[1] === 0x8b;
const isTar = (b) => b.length >= 512 && b.toString('latin1', 257, 262) === 'ustar';
const unzip = (b) => { try { return gunzipSync(b, { maxOutputLength: ONE }); } catch (e) { throw Object.assign(new Error('gzip'), { say: e.code === 'ERR_BUFFER_TOO_LARGE' ? '풀면 100MB가 넘어서 못 읽어. 필요한 파일만 꺼내서 줘.' : '압축 파일이 깨져서 못 풀어. 다시 받아서 줘.' }); } };

// 파일만 고른다. 바로 가기(심볼릭 링크)와 장치 파일은 따라가지 않는다.
function openTar(b) {
  const files = []; let long = ''; const word = (at, size) => decodeBytes(b.subarray(at, at + size)).replace(/\0[\s\S]*$/, '');
  for (let p = 0; p + 512 <= b.length && b[p];) {
    const at = p; const size = parseInt(word(at + 124, 12).trim() || '0', 8); if (!Number.isInteger(size) || size < 0 || files.length > 10000) break;
    const kind = String.fromCharCode(b[at + 156] || 48); const from = at + 512; const bytes = b.subarray(from, from + size); p = from + Math.ceil(size / 512) * 512;
    if (kind === 'L') { long = decodeBytes(bytes).replace(/\0[\s\S]*$/, ''); continue; }
    if (kind === 'x') { long = /\d+ path=([^\n]*)\n/.exec(decodeBytes(bytes))?.[1] || ''; continue; }
    const folder = b.toString('latin1', at + 257, at + 263) === 'ustar\0' ? word(at + 345, 155) : ''; // 긴 이름은 앞부분을 따로 적는다
    if (kind === '0') files.push({ name: long || [folder, word(at, 100)].filter(Boolean).join('/'), bytes });
    if (kind !== 'g') long = '';
  }
  return files;
}
module.exports = { isGzip, isTar, unzip, openTar };
