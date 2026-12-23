'use strict';
// 개인 데이터 저장소 보호막. DB 손상 복구, 일일 백업(VACUUM INTO, 3개 보관), 데이터 일괄 정리를 맡는다.
// 파일 잠금이나 더 최신 스키마 버전은 손상이 아니므로 파일을 절대 옮기지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { openStore } = require('./db');

const CURRENT_SCHEMA_VERSION = 2;
const NON_CORRUPT_ERRCODES = new Set([3, 5, 6, 8, 13, 14]); // PERM, BUSY, LOCKED, READONLY, FULL, CANTOPEN
const NON_CORRUPT_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'ENOENT']);
const CORRUPT_ERRCODES = new Set([11, 26]); // SQLITE_CORRUPT, SQLITE_NOTADB

function dayStamp(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function timeStamp(date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}`;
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

// 파일이 진짜 열리고 quick_check를 통과하는지 확인한다. 읽기 전용으로 열어 손상된 -wal/-shm을 먼저 지우지 않는다.
function verifyDatabase(filePath, { busyTimeoutMs = 5000, maxSchemaVersion = CURRENT_SCHEMA_VERSION, requireInitialized = false } = {}) {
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
    const rows = db.prepare('PRAGMA quick_check').all();
    if (!rows.length || rows.some((r) => r.quick_check !== 'ok')) {
      throw Object.assign(new Error('database disk image is malformed'), { code: 'CEMONG_DB_CORRUPT', errcode: 11 });
    }
    return { ok: true, version };
  } finally {
    try { db.close(); } catch { /* 이미 닫혔을 수 있음 */ }
  }
}

// 백업 목록을 최신 순으로 돌려준다.
function listBackups(backupDir, base = 'cemong', ext = '.db') {
  try {
    const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escapedBase}-(\\d{4}-\\d{2}-\\d{2})${escapedExt}$`);
    return fs.readdirSync(backupDir)
      .filter((name) => re.test(name))
      .map((name) => {
        const full = path.join(backupDir, name);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(full).mtimeMs; } catch { /* 무시 */ }
        return { name, full, mtimeMs };
      })
      .sort((a, b) => b.name.localeCompare(a.name) || b.mtimeMs - a.mtimeMs)
      .map((entry) => entry.full);
  } catch {
    return [];
  }
}

// 손상된 DB와 -wal/-shm 파일을 함께 한쪽으로 치워 원인을 나중에 확인할 수 있게 한다.
function moveCorruptAside(filePath, date) {
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath) || '.db';
  const base = path.basename(filePath, ext);
  const stamp = timeStamp(date);
  let target = path.join(dir, `${base}.broken-${stamp}${ext}`);
  for (let i = 1; fs.existsSync(target); i += 1) {
    target = path.join(dir, `${base}.broken-${stamp}-${i}${ext}`);
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${filePath}${suffix}`;
    if (!fs.existsSync(src)) continue;
    try {
      fs.renameSync(src, `${target}${suffix}`);
    } catch {
      // rename이 실패하면 복사 후 원본을 치워 새 DB가 깨진 WAL을 읽지 않게 한다.
      try { fs.copyFileSync(src, `${target}${suffix}`); } catch { /* 무시 */ }
      try { fs.rmSync(src, { force: true }); } catch { /* 무시 */ }
    }
  }
  return target;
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
    const all = listBackups(bDir, base, ext);
    for (const old of all.slice(Math.max(1, keep))) {
      try { fs.unlinkSync(old); } catch { /* 무시 */ }
    }
    return { ok: true, skipped: false, path: finalPath };
  } catch (e) {
    try { fs.rmSync(tempPath, { force: true }); } catch { /* 무시 */ }
    log?.warn?.('[store:backup]', e);
    return { ok: false, error: e.message };
  }
}

// "내 데이터 전부 삭제" 시 백업 폴더와 손상 복사본(.broken-*)도 함께 지운다.
function cleanStoreArtifacts(filePath, { backupDir } = {}) {
  if (!filePath || filePath === ':memory:') return;
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath) || '.db';
  const base = path.basename(filePath, ext);
  const bDir = backupDir || path.join(dir, 'backups');
  try { fs.rmSync(bDir, { recursive: true, force: true }); } catch { /* 무시 */ }
  try {
    const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const brokenRe = new RegExp(`^${escapedBase}\\.broken-[^/\\\\]+${escapedExt}(?:-wal|-shm)?$`);
    for (const name of fs.readdirSync(dir)) {
      if (brokenRe.test(name)) {
        try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* 무시 */ }
      }
    }
  } catch { /* 무시 */ }
}

function openSafeStore(filePath, opts = {}) {
  const {
    onTodoDone,
    now = () => new Date(),
    backupDir,
    keepBackups = 3,
    busyTimeoutMs = 5000,
    log,
    autoBackup = true
  } = opts;

  if (filePath === ':memory:') {
    const store = openStore(':memory:', { onTodoDone });
    return {
      store,
      recovered: null,
      brokenPath: null,
      backupPath: null,
      notice: null,
      backup: () => ({ ok: true, skipped: true }),
      cleanArtifacts: () => {}
    };
  }

  const dir = path.dirname(filePath);
  const ext = path.extname(filePath) || '.db';
  const base = path.basename(filePath, ext);
  const bDir = backupDir || path.join(dir, 'backups');
  fs.mkdirSync(dir, { recursive: true });

  let store = null;
  let recovered = null;
  let brokenPath = null;
  let backupPath = null;
  let notice = null;

  const tryOpen = () => {
    if (fs.existsSync(filePath)) {
      try {
        verifyDatabase(filePath, { busyTimeoutMs });
      } catch (e) {
        // 비정상 종료로 -wal만 남고 -shm이 없으면 읽기 전용 검사가 열지 못할 수 있다. 이 경우 본 열기로 WAL 복구를 시도한다.
        if (!([8, 14].includes(e?.errcode) && fs.existsSync(`${filePath}-wal`))) throw e;
      }
    }
    const opened = openStore(filePath, { onTodoDone });
    try {
      verifyDatabase(filePath, { busyTimeoutMs });
    } catch (e) {
      opened.close();
      throw e;
    }
    return opened;
  };

  try {
    store = tryOpen();
  } catch (err) {
    if (!isCorruptionError(err)) throw err;
    log?.error?.('[store]', '데이터베이스 손상을 감지해 복구를 시작합니다.', err);
    brokenPath = moveCorruptAside(filePath, now());

    // 가장 최신 정상 백업부터 차례대로 복구해 본다.
    for (const candidate of listBackups(bDir, base, ext)) {
      try {
        verifyDatabase(candidate, { busyTimeoutMs, requireInitialized: true });
        for (const suffix of ['', '-wal', '-shm']) {
          try { fs.rmSync(`${filePath}${suffix}`, { force: true }); } catch { /* 무시 */ }
        }
        const tempRestore = `${filePath}.restore-${randomUUID().slice(0, 8)}.tmp`;
        fs.copyFileSync(candidate, tempRestore);
        fs.renameSync(tempRestore, filePath);
        store = openStore(filePath, { onTodoDone });
        recovered = 'backup';
        backupPath = candidate;
        notice = '내 데이터 파일이 손상돼서 최근 백업으로 복구했어. 손상된 파일은 따로 보관해 뒀어.';
        log?.warn?.('[store]', '백업으로 데이터베이스를 복구했습니다.', path.basename(candidate));
        break;
      } catch (restoreErr) {
        log?.warn?.('[store]', '백업 복구 후보를 건너뜁니다.', path.basename(candidate), restoreErr);
        for (const suffix of ['', '-wal', '-shm']) {
          try { fs.rmSync(`${filePath}${suffix}`, { force: true }); } catch { /* 무시 */ }
        }
      }
    }

    if (!store) {
      for (const suffix of ['', '-wal', '-shm']) {
        try { fs.rmSync(`${filePath}${suffix}`, { force: true }); } catch { /* 무시 */ }
      }
      store = openStore(filePath, { onTodoDone });
      recovered = 'empty';
      notice = '내 데이터 파일이 손상돼서 새로 시작했어. 손상된 파일은 따로 보관해 뒀어.';
      log?.warn?.('[store]', '사용 가능한 백업이 없어 빈 데이터베이스로 시작했습니다.');
    }
  }

  const backup = (backupOpts = {}) => backupDatabase(filePath, {
    backupDir: bDir,
    now,
    keep: keepBackups,
    busyTimeoutMs,
    log,
    ...backupOpts
  });

  if (autoBackup && !recovered) {
    backup();
  }

  return {
    store,
    recovered,
    brokenPath,
    backupPath,
    notice,
    backup,
    cleanArtifacts: () => cleanStoreArtifacts(filePath, { backupDir: bDir })
  };
}

module.exports = {
  openSafeStore,
  backupDatabase,
  verifyDatabase,
  isCorruptionError,
  listBackups,
  cleanStoreArtifacts
};
