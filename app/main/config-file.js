'use strict';
const fs = require('node:fs');
const path = require('node:path');

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function timeStamp(date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}`;
}

// 동기 코드에서 재시도 사이에 잠깐 쉬는 수단. 파일이 다른 프로그램에 잠겼을 때를 대비한다.
function sleepBriefly(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
  } catch {
    const until = Date.now() + Math.max(0, ms);
    while (Date.now() < until) { /* Atomics를 못 쓰는 환경에서의 대체 대기 */ }
  }
}

// 파일 없음(missing), 읽기 오류(EBUSY/EACCES/EPERM 등), JSON 손상(bad-json/bad-shape)을 구분해 돌려준다.
// 읽기 오류는 짧게 몇 번 재시도한 뒤에도 안 되면 그 오류를 그대로 알린다.
function readJsonDetailed(file, { readFile = (f) => fs.readFileSync(f, 'utf8'), retries = 0, delayMs = 150, sleep = sleepBriefly } = {}) {
  let raw;
  for (let attempt = 0; ; attempt += 1) {
    try {
      raw = readFile(file);
      break;
    } catch (e) {
      if (e?.code === 'ENOENT') return { exists: false, kind: 'missing', data: null };
      if (attempt < retries) {
        try { sleep(delayMs); } catch { /* 무시 */ }
        continue;
      }
      return { exists: true, kind: 'read-error', data: null, error: e };
    }
  }
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!isPlainObject(parsed)) return { exists: true, kind: 'bad-shape', data: null, error: 'JSON 객체 형식이 아니야.' };
    return { exists: true, kind: 'ok', data: parsed };
  } catch {
    return { exists: true, kind: 'bad-json', data: null, error: 'JSON 문법이 깨져 있어.' };
  }
}

function keepBrokenCopy(file, now) {
  const stamp = timeStamp(now());
  let copy = `${file}.broken-${stamp}`;
  for (let i = 1; fs.existsSync(copy); i += 1) copy = `${file}.broken-${stamp}-${i}`;
  try { fs.copyFileSync(file, copy); return copy; } catch { return null; }
}

// "내 데이터 전부 삭제" 시 settings 백업과 손상 사본도 함께 정리한다.
function cleanConfigArtifacts(file) {
  if (!file) return;
  try { fs.rmSync(`${file}.bak`, { force: true }); } catch { /* 무시 */ }
  try {
    const dir = path.dirname(file);
    const base = path.basename(file);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.broken-`)) {
        try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* 무시 */ }
      }
    }
  } catch { /* 무시 */ }
}

const TEMPORARY = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);

function replaceJson(file, text) {
  fs.writeFileSync(file + '.tmp', text, 'utf8');
  fs.renameSync(file + '.tmp', file);
}

function writeSettings(file, stored, sleep) {
  const text = JSON.stringify(stored, null, 2);
  for (let tries = 0; ; tries += 1) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      replaceJson(file, text);
      break;
    } catch (error) {
      if (tries < 2 && TEMPORARY.has(error.code)) { sleep(25 * (tries + 1)); continue; }
      try { fs.rmSync(file + '.tmp', { force: true }); } catch { /* 다음 저장 때 다시 쓴다 */ }
      const why = error.code === 'ENOSPC' ? '디스크에 빈자리가 없어.' :
        TEMPORARY.has(error.code) ? '설정 파일이 잠겼거나 쓸 권한이 없어.' : '설정 파일에 쓰지 못했어.';
      return { ok: false, reason: error.code ? why + ' (' + error.code + ')' : why };
    }
  }
  // 본 설정이 저장된 뒤 백업을 바꾼다.
  try { replaceJson(file + '.bak', text); } catch { /* 본 설정은 저장됐다 */ }
  return { ok: true };
}

module.exports = { isPlainObject, sleepBriefly, readJsonDetailed, keepBrokenCopy, cleanConfigArtifacts, writeSettings };
