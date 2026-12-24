'use strict';
// 자료 파일 확인과 백업. 화면을 멈추지 않도록 뒤에서 도는 작업자(backupWorker.js)도 이 파일만 불러 쓴다.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const CURRENT_SCHEMA_VERSION = 2;
const NON_CORRUPT_ERRCODES = new Set([3, 5, 6, 8, 13, 14]); // PERM, BUSY, LOCKED, READONLY, FULL, CANTOPEN
const NON_CORRUPT_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'ENOENT']);
const CORRUPT_ERRCODES = new Set([11, 26]); // SQLITE_CORRUPT, SQLITE_NOTADB

function dayStamp(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// 잠금·권한·최신 스키마 오류는 손상이 아니다. 손상 오류가 확실할 때만 true를 돌려준다.
function isCorruptionError(err) {
  if (!err) return false;
  const msg = String(err.message || '');
  const errstr = String(err.errstr || '');
  const combined = `${msg} ${errstr}`;
  if (combined.includes('더 최신 버전')) return false;
  if (NON_CORRUPT_ERRCODES.has(err.errcode) || NON_CORRUPT_CODES.has(err.code)) return false;
  if (/database is locked|database table is locked|\bbusy\b|readonly|read-only|permission|no space|unable to open/i.test(combined)) return false;
  if (err.code === 'CEMONG_DB_CORRUPT' || CORRUPT_ERRCODES.has(err.errcode)) return true;
  return /database disk image is malformed|file is not a database|malformed|corrupt/i.test(combined);
}

// 파일이 진짜 열리고 quick_check를 통과하는지 확인한다. light면 열리는지와 버전만 본다(지난번에 확인하고 닫은 그대로일 때). 읽기 전용으로 열어 손상된 -wal/-shm을 먼저 지우지 않는다.
function verifyDatabase(filePath, { busyTimeoutMs = 5000, maxSchemaVersion = CURRENT_SCHEMA_VERSION, requireInitialized = false, light = false } = {}) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    db.exec(`PRAGMA busy_timeout=${Math.max(0, Math.floor(busyTimeoutMs))};`);
    const version = db.prepare('PRAGMA user_version').get()?.user_version ?? 0;
    if (version > maxSchemaVersion) {
      throw new Error('더 최신 버전의 CE몽에서 이 데이터를 열어 줘.');
    }
    if (requireInitialized && version < 1) {
      throw Object.assign(new Error('file is not a database'), { code: 'CEMONG_DB_CORRUPT', errcode: 26 });
    }
    if (light) { db.prepare('SELECT count(*) FROM sqlite_master').get(); return { ok: true, version }; }
    const rows = db.prepare('PRAGMA quick_check').all();
    if (!rows.length || rows.some((r) => r.quick_check !== 'ok')) {
      throw Object.assign(new Error('database disk image is malformed'), { code: 'CEMONG_DB_CORRUPT', errcode: 11 });
    }
    return { ok: true, version };
  } finally {
    try { db.close(); } catch { /* 이미 닫혔을 수 있음 */ }
  }
}

// 읽기 전용으로 열어 한 시점의 모습을 읽는다. 뒤에서 도는 내보내기(exportWorker.js)가 쓴다.
function readOnce(filePath, read) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try { db.exec('PRAGMA busy_timeout=5000; BEGIN;'); return read(db); } finally { db.close(); }
}

// 백업 목록을 최신 순으로 돌려준다. 폴더가 없을 때(ENOENT)만 빈 목록이고,
// 다른 읽기 오류는 복구 경로에서 그대로 드러나게 던진다(정리용 호출에서는 무시해도 된다).
function listBackups(backupDir, base = 'cemong', ext = '.db') {
  let names;
  try {
    names = fs.readdirSync(backupDir);
  } catch (e) {
    if (e?.code === 'ENOENT') return [];
    throw e;
  }
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escapedBase}-(\\d{4}-\\d{2}-\\d{2})${escapedExt}$`);
  return names
    .filter((name) => re.test(name))
    .map((name) => {
      const full = path.join(backupDir, name);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(full).mtimeMs; } catch { /* 항목 하나의 오류가 목록 전체를 깨지 않게 */ }
      return { name, full, mtimeMs };
    })
    .sort((a, b) => b.name.localeCompare(a.name) || b.mtimeMs - a.mtimeMs)
    .map((entry) => entry.full);
}

// 백업을 만들다 앱이 꺼지면 남는 임시 파일을 치운다.
function cleanTemps(backupDir, base = 'cemong', ext = '.db') {
  let names = [];
  try { names = fs.readdirSync(backupDir); } catch { return; }
  for (const name of names) if (name.startsWith(`.${base}-`) && name.includes(`.tmp${ext}`)) try { fs.rmSync(path.join(backupDir, name), { force: true }); } catch { /* 다음 백업 때 다시 치운다 */ }
}

// 오늘 백업이 있을 자리.
function backupPathFor(filePath, backupDir, date) {
  const ext = path.extname(filePath) || '.db';
  return path.join(backupDir, `${path.basename(filePath, ext)}-${dayStamp(date)}${ext}`);
}

// VACUUM INTO로 일관된 스냅샷을 만들고, quick_check로 검증한 뒤에만 백업으로 채택한다.
function backupDatabase(filePath, {
  backupDir,
  now = () => new Date(),
  keep = 3,
  force = false,
  busyTimeoutMs = 5000,
  log
} = {}) {
  if (!filePath || filePath === ':memory:') return { ok: true, skipped: true };
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath) || '.db';
  const base = path.basename(filePath, ext);
  const bDir = backupDir || path.join(dir, 'backups');
  const finalPath = path.join(bDir, `${base}-${dayStamp(now())}${ext}`);
  if (!force && fs.existsSync(finalPath)) return { ok: true, skipped: true, path: finalPath };

  const tempPath = path.join(bDir, `.${base}-${dayStamp(now())}-${randomUUID().slice(0, 8)}.tmp${ext}`);
  try {
    fs.mkdirSync(bDir, { recursive: true });
    cleanTemps(bDir, base, ext);
    const db = new DatabaseSync(filePath);
    try {
      db.exec(`PRAGMA busy_timeout=${Math.max(0, Math.floor(busyTimeoutMs))};`);
      const escaped = tempPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      db.close();
    }
    verifyDatabase(tempPath, { busyTimeoutMs, requireInitialized: true });
    fs.renameSync(tempPath, finalPath);
  } catch (e) {
    try { fs.rmSync(tempPath, { force: true }); } catch { /* 무시 */ }
    log?.warn?.('[store:backup]', e);
    return { ok: false, error: e.message };
  }
  // 백업은 이미 완성됐으므로 오래된 백업 정리 실패(폴더 읽기 오류 등)가 결과를 해치지 않게 한다.
  try {
    const all = listBackups(bDir, base, ext);
    for (const old of all.slice(Math.max(1, keep))) {
      try { fs.unlinkSync(old); } catch { /* 무시 */ }
    }
  } catch { /* 정리용 호출에서는 목록 오류를 무시한다 */ }
  return { ok: true, skipped: false, path: finalPath };
}

module.exports = { readOnce, verifyDatabase, isCorruptionError, listBackups, backupDatabase, backupPathFor, cleanTemps };
