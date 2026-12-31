'use strict';
// 설치·업데이트·되돌리기. 파일 이동과 무결성 검사 로직은 Electron 없이도 시험할 수 있게 분리했다.
// 새 폴더에 전부 복사·검증 → 기존 폴더를 .prev로 보관 → 이름 바꿔 교체 순으로 진행해 어느 단계에서 실패해도 기존 버전이 남는다.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { DatabaseSync } = require('node:sqlite');

const MANIFEST_FILE = 'manifest.json';
const PREV_SUFFIX = '.prev';
// 정책·연결 파일처럼 팀이 직접 수정하는 파일은 무결성 검사에서 제외한다.
const DEFAULT_EXCLUDES = Object.freeze(new Set([
  MANIFEST_FILE,
  'policy.json',
  'connections.json',
  'doctor-report.txt'
]));

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

// Windows에서 직전 종료 프로세스나 백신이 잠깐 잡은 폴더를 짧게 재시도한다.
async function retryFs(run, attempts = 5) {
  for (let i = 0; ; i += 1) {
    try {
      return await run();
    } catch (err) {
      if (i >= attempts - 1 || !RETRY_CODES.has(err?.code)) throw err;
      await delay(60 * (i + 1));
    }
  }
}

function normPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameOrInside(child, parent) {
  const c = normPath(child);
  const p = normPath(parent);
  return c === p || c.startsWith(p + path.sep);
}

// 대용량 파일(CEmong.exe 등)도 메모리를 적게 쓰도록 스트림으로 SHA-256을 계산한다.
function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

// manifest.json을 읽고 기본 형식을 검사한다.
async function readManifest(dir) {
  const file = path.join(dir, MANIFEST_FILE);
  let raw;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT') {
      return { ok: false, kind: 'missing', error: '배포본 정보(manifest.json)가 빠져 있어. 배포본 폴더를 다시 받아 줘.' };
    }
    return { ok: false, kind: 'invalid', error: '배포본 정보(manifest.json)를 읽지 못했어. 파일 권한을 확인해 줘.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, kind: 'invalid', error: '배포본 정보(manifest.json)가 손상됐어. 배포본을 다시 받아 줘.' };
  }
  if (!isPlainObject(parsed) || parsed.schema !== 1 || typeof parsed.version !== 'string' || !parsed.version.trim() || !isPlainObject(parsed.files)) {
    return { ok: false, kind: 'invalid', error: '배포본 정보(manifest.json) 형식이 올바르지 않아. 공식 배포본인지 확인해 줘.' };
  }
  return { ok: true, manifest: parsed };
}

// 배포본의 파일이 빠짐·덜 복사됨·변조됨 없이 온전한지 검사한다.
async function verifyManifest(dir, { excluded = DEFAULT_EXCLUDES } = {}) {
  const loaded = await readManifest(dir);
  if (!loaded.ok) {
    return { ok: false, kind: loaded.kind, missing: [], incomplete: [], tampered: [], checked: 0, error: loaded.error };
  }
  const { manifest } = loaded;
  const missing = [];
  const incomplete = [];
  const tampered = [];
  let checked = 0;
  const baseDir = path.resolve(dir);

  for (const [relRaw, spec] of Object.entries(manifest.files)) {
    const rel = String(relRaw).replace(/\\/g, '/');
    if (excluded.has(rel)) continue;
    // 상위 경로 탈출이나 잘못된 항목은 변조로 본다.
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')
      || !isPlainObject(spec) || !Number.isInteger(spec.size) || spec.size < 0
      || typeof spec.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(spec.sha256)) {
      tampered.push(rel || '(잘못된 경로)');
      continue;
    }
    const target = path.resolve(baseDir, rel);
    if (!isSameOrInside(target, baseDir)) {
      tampered.push(rel);
      continue;
    }
    let stat;
    try {
      stat = await fsp.lstat(target);
    } catch (e) {
      if (e?.code === 'ENOENT') { missing.push(rel); continue; }
      tampered.push(rel);
      continue;
    }
    if (!stat.isFile()) { tampered.push(rel); continue; }
    // 크기가 기록보다 작으면 복사 중 끊겼거나 덜 복사된 것이다.
    if (stat.size < spec.size) {
      incomplete.push({ file: rel, expected: spec.size, actual: stat.size });
      continue;
    }
    if (stat.size > spec.size) {
      tampered.push(rel);
      continue;
    }
    const actualHash = await computeSha256(target);
    if (actualHash.toLowerCase() !== spec.sha256.toLowerCase()) {
      tampered.push(rel);
      continue;
    }
    checked += 1;
  }

  const parts = [];
  const preview = (list) => list.slice(0, 3).join(', ') + (list.length > 3 ? ` 외 ${list.length - 3}개` : '');
  if (missing.length) {
    parts.push(`빠진 파일이 ${missing.length}개 있어 (${preview(missing)}). 배포본이 전부 풀렸는지 확인해 줘.`);
  }
  if (incomplete.length) {
    parts.push(`덜 복사된 파일이 ${incomplete.length}개 있어 (${preview(incomplete.map((x) => x.file))}). 디스크 공간이나 네트워크 연결을 확인하고 다시 시도해 줘.`);
  }
  if (tampered.length) {
    parts.push(`내용이 달라진(변조·손상) 파일이 ${tampered.length}개 있어 (${preview(tampered)}). 공식 배포 폴더에서 다시 받아 설치해 줘.`);
  }
  const dbSchemaVersion = Number.isInteger(manifest.dbSchemaVersion) && manifest.dbSchemaVersion > 0 ? manifest.dbSchemaVersion : null;
  return { ok: !parts.length, version: manifest.version, dbSchemaVersion, checked, missing, incomplete, tampered, error: parts.join(' ') };
}

// 폴더 안의 manifest.json 또는 코드에서 지원하는 데이터 스키마 버전을 읽는다.
function readDirSchemaVersion(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8').replace(/^\uFEFF/, ''));
    if (Number.isInteger(m?.dbSchemaVersion) && m.dbSchemaVersion > 0) return m.dbSchemaVersion;
  } catch { /* manifest가 없으면 코드에서 확인 */ }
  for (const rel of ['resources/app/app/main/store/open.js', 'app/main/store/open.js']) {
    try {
      const text = fs.readFileSync(path.join(dir, rel), 'utf8');
      const match = text.match(/CURRENT_SCHEMA_VERSION\s*=\s*(\d+)/);
      if (match) return Number(match[1]);
    } catch { /* 다음 후보 */ }
  }
  return null;
}

function readDirAppVersion(dir) {
  for (const rel of [MANIFEST_FILE, 'resources/app/package.json', 'package.json']) {
    try {
      const obj = JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8').replace(/^\uFEFF/, ''));
      if (typeof obj?.version === 'string' && obj.version.trim()) return obj.version.trim();
    } catch { /* 다음 후보 */ }
  }
  return '';
}

// SQLite 머리글 60번째 바이트의 user_version. 읽지 못하면 null, 데이터베이스가 아니면 0.
function readHeaderVersion(dbPath) {
  let fd;
  try {
    fd = fs.openSync(dbPath, 'r');
    const head = Buffer.alloc(100);
    const size = fs.readSync(fd, head, 0, 100, 0);
    return size === 100 && head.toString('latin1', 0, 15) === 'SQLite format 3' ? head.readUInt32BE(60) : 0;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// 내 데이터(cemong.db)의 스키마 버전이 대상 앱 버전보다 더 새로운지 읽기 전용으로만 확인한다.
// 데이터 파일은 어떤 경우에도 고치거나 지우지 않는다.
function checkDataCompatibility({ dataDir, targetDir, targetSchemaVersion } = {}) {
  const supported = Number.isInteger(targetSchemaVersion)
    ? targetSchemaVersion
    : (targetDir ? readDirSchemaVersion(targetDir) : null);
  if (!dataDir || !supported) {
    return { ok: true, compatible: true, dbVersion: null, supportedVersion: supported };
  }
  const dbPath = path.join(dataDir, 'cemong.db');
  if (!fs.existsSync(dbPath)) {
    return { ok: true, compatible: true, dbVersion: 0, supportedVersion: supported };
  }
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA busy_timeout=3000;');
    const dbVersion = db.prepare('PRAGMA user_version').get()?.user_version ?? 0;
    if (dbVersion > supported) {
      const targetVer = targetDir ? readDirAppVersion(targetDir) : '';
      const verLabel = targetVer ? `(${targetVer})` : '';
      return {
        ok: true,
        compatible: false,
        dbVersion,
        supportedVersion: supported,
        error: `지금 내 데이터 파일이 이 버전${verLabel}보다 더 최신 형식(버전 ${dbVersion}, 지원 버전 ${supported})이라서 그대로 열 수 없어. 데이터는 손대지 않고 그대로 두었어. 더 새 버전을 그대로 쓰거나, 꼭 돌아가야 하면 먼저 설정에서 데이터를 내보낸 뒤 정리하고 다시 시도해 줘.`
      };
    }
    return { ok: true, compatible: true, dbVersion, supportedVersion: supported };
  } catch {
    // 비정상 종료로 -wal이 남았거나 파일이 손상되면 정식으로 열리지 않는다. 파일 머리글에서 버전만 읽어 본다.
    // 데이터베이스가 아니거나 손상됐으면 막지 않는다. 앱이 켜질 때 원본을 보관하고 복구한다.
    const header = readHeaderVersion(dbPath);
    if (header === null) {
      return {
        ok: false, compatible: false, dbVersion: null, supportedVersion: supported,
        error: '내 데이터 파일 버전을 확인하지 못했어. CE몽이 완전히 꺼졌는지 확인하고 다시 시도해 줘.'
      };
    }
    if (header > supported && header < 1000) {
      return {
        ok: true, compatible: false, dbVersion: header, supportedVersion: supported,
        error: `지금 내 데이터 파일이 이 버전보다 더 최신 형식(버전 ${header}, 지원 버전 ${supported})이라서 그대로 열 수 없어. 데이터는 그대로 두었어.`
      };
    }
    return { ok: true, compatible: true, dbVersion: header, supportedVersion: supported };
  } finally {
    try { db?.close(); } catch { /* 무시 */ }
  }
}

async function safeRemove(removeDir, target) {
  if (!target) return;
  try { await retryFs(() => removeDir(target), 3); } catch { /* 남은 임시 폴더는 다음 실행에 정리 */ }
}

// 원자적 설치·업데이트: 복사 → 무결성 확인 → 기존 폴더를 .prev로 보관 → 이름 바꿔 교체.
// 어느 단계에서 실패해도 기존 설치 폴더(to)가 그대로 남아 켜질 수 있어야 한다.
async function installAtomic({
  from,
  to,
  dataDir,
  requireManifest = true,
  checkSource = true,
  beforeSwap = async () => '',
  copyDir = (src, dst) => fsp.cp(src, dst, { recursive: true, force: true }),
  renameDir = (src, dst) => fsp.rename(src, dst),
  removeDir = (dir) => fsp.rm(dir, { recursive: true, force: true })
} = {}) {
  if (!from || !to) return { ok: false, stage: 'validate', error: '설치 경로가 비어 있어.' };
  const src = path.resolve(from);
  const dst = path.resolve(to);
  const prev = `${dst}${PREV_SUFFIX}`;
  if (isSameOrInside(src, dst) || isSameOrInside(src, prev)) {
    return { ok: false, stage: 'validate', error: '이미 설치된 폴더에서 실행했어. 새로 받은 배포 폴더의 install.cmd를 눌러줘.' };
  }
  const hasManifest = fs.existsSync(path.join(src, MANIFEST_FILE));
  if (checkSource && (requireManifest || hasManifest)) {
    const check = await verifyManifest(src);
    if (!check.ok) return { ok: false, stage: 'verify_source', ...check };
  }
  const compat = checkDataCompatibility({ dataDir, targetDir: src });
  if (!compat.ok || !compat.compatible) {
    return { ...compat, ok: false, stage: 'data_compat', reason: compat.ok ? 'data_newer' : 'data_unreadable' };
  }

  const parent = path.dirname(dst);
  await fsp.mkdir(parent, { recursive: true });
  const tag = `${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
  const staging = `${dst}.new-${tag}`;
  const oldPrev = `${dst}.prev-old-${tag}`;

  // 1단계: 새 폴더(staging)에 전부 복사
  try {
    await copyDir(src, staging);
  } catch (err) {
    await safeRemove(removeDir, staging);
    return { ok: false, stage: 'copy', error: `새 버전을 복사하다 막혔어. 디스크 공간과 권한을 확인해 줘. (${err?.code || err?.message || '오류'})` };
  }

  // 2단계: 복사본 무결성 검사 (덜 복사됨·빠짐·변조 확인)
  if (requireManifest || hasManifest) {
    const check = await verifyManifest(staging);
    if (!check.ok) {
      await safeRemove(removeDir, staging);
      return { ok: false, stage: 'verify_staging', ...check };
    }
  }

  // 새 배포본에 팀 정책·연결 파일이 없으면 지금 것을 이어 쓴다. 업데이트했다고 팀 제한이 풀리면 안 된다.
  try {
    for (const name of ['policy.json', 'connections.json']) {
      const current = path.join(dst, name);
      const next = path.join(staging, name);
      if (fs.existsSync(current) && !fs.existsSync(next)) await fsp.copyFile(current, next);
    }
  } catch (err) {
    await safeRemove(removeDir, staging);
    return { ok: false, stage: 'copy', error: `지금 쓰는 팀 설정 파일을 옮기지 못해서 멈췄어. 기존 버전은 그대로야. (${err?.code || '오류'})` };
  }

  // 여기까지는 켜져 있는 앱을 건드리지 않는다. 자동 업데이트는 이때 앱에게 비켜 달라고 하고, 안 된다고 하면 까닭을 받아 물러난다.
  const stop = await beforeSwap();
  if (stop) { await safeRemove(removeDir, staging); return { ok: false, stage: 'postponed', error: stop }; }

  // 3단계: 기존 폴더를 이전 버전(.prev)으로 보관하고 staging을 본 이름으로 교체
  const hadTo = fs.existsSync(dst);
  const hadPrev = fs.existsSync(prev);
  const previousVersion = hadTo ? readDirAppVersion(dst) : '';
  const nextVersion = readDirAppVersion(staging);
  let movedOldPrev = false;
  let movedCurrent = false;

  try {
    if (hadTo) {
      if (hadPrev) {
        await retryFs(() => renameDir(prev, oldPrev));
        movedOldPrev = true;
      }
      await retryFs(() => renameDir(dst, prev));
      movedCurrent = true;
    }
    await retryFs(() => renameDir(staging, dst));
  } catch (err) {
    // 어느 단계에서 실패해도 기존 설치 폴더(to)와 이전 백업(.prev)을 원래대로 복원한다.
    let restored = true;
    if (movedCurrent) {
      try { await retryFs(() => renameDir(prev, dst)); } catch { restored = false; }
    }
    if (movedOldPrev && restored) { // 못 돌려놨으면 .prev에는 지금 쓰던 버전이 있다. 그 자리를 건드리지 않는다
      try { await retryFs(() => renameDir(oldPrev, prev)); } catch { /* 복원 시도 */ }
    }
    await safeRemove(removeDir, staging);
    return {
      ok: false,
      stage: 'swap',
      restored,
      parked: movedOldPrev && !restored ? oldPrev : null, // 비켜 둔 더 옛 버전. 쓰던 버전을 제자리에 돌려놓은 뒤에 .prev로 되돌린다
      error: `폴더를 바꾸다 막혔어. ${restored ? '기존 버전은 그대로 두었으니' : `쓰던 버전은 옆의 ${path.basename(prev)} 폴더에 있어. 그 안의 rollback.cmd를 누르면 돌아와.`} CE몽이 켜져 있지 않은지 확인하고 다시 시도해 줘. (${err?.code || err?.message || '오류'})`
    };
  }

  // 교체가 끝났으니 2세대 이전 백업만 정리해 이전 버전 1개만 남긴다.
  if (movedOldPrev) await safeRemove(removeDir, oldPrev);
  return { ok: true, from: src, to: dst, prev: hadTo ? prev : null, version: nextVersion, previousVersion };
}

// 되돌리기 전 사전 점검: 이전 버전 존재·무결성·데이터 호환성을 먼저 확인한다.
async function validateRollback({ to, dataDir, requireManifest = true } = {}) {
  const dst = path.resolve(to);
  const prev = `${dst}${PREV_SUFFIX}`;
  if (!fs.existsSync(prev)) {
    return { ok: false, stage: 'missing_prev', error: '되돌릴 이전 버전이 없어. 한 번 이상 업데이트한 뒤에만 되돌릴 수 있어.' };
  }
  const hasManifest = fs.existsSync(path.join(prev, MANIFEST_FILE));
  if (requireManifest || hasManifest) {
    const check = await verifyManifest(prev);
    if (!check.ok) {
      return { ok: false, stage: 'verify_prev', ...check, error: `보관된 이전 버전이 온전하지 않아 되돌릴 수 없어. ${check.error}` };
    }
  }
  const compat = checkDataCompatibility({ dataDir, targetDir: prev });
  if (!compat.ok || !compat.compatible) {
    return { ...compat, ok: false, stage: 'data_compat', reason: compat.ok ? 'data_newer' : 'data_unreadable' };
  }
  return { ok: true, to: dst, prev, version: readDirAppVersion(prev), currentVersion: fs.existsSync(dst) ? readDirAppVersion(dst) : '' };
}

// 이전 버전(.prev)으로 원자적으로 되돌린다. 실패 시 현재 버전을 제자리에 되돌린다.
async function rollbackAtomic({
  to,
  dataDir,
  requireManifest = true,
  renameDir = (src, dst) => fsp.rename(src, dst),
  removeDir = (dir) => fsp.rm(dir, { recursive: true, force: true })
} = {}) {
  const pre = await validateRollback({ to, dataDir, requireManifest });
  if (!pre.ok) return pre;

  const { to: dst, prev, version, currentVersion } = pre;
  const hadTo = fs.existsSync(dst);
  const discard = `${dst}.rollback-old-${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
  let movedCurrent = false;

  try {
    if (hadTo) {
      await retryFs(() => renameDir(dst, discard));
      movedCurrent = true;
    }
    await retryFs(() => renameDir(prev, dst));
  } catch (err) {
    let restored = true;
    if (movedCurrent) {
      try { await retryFs(() => renameDir(discard, dst)); } catch { restored = false; }
    }
    return {
      ok: false,
      stage: 'swap',
      restored,
      error: `이전 버전으로 되돌리다 막혔어. 지금 버전은 그대로 두었어. CE몽이 켜져 있지 않은지 확인하고 다시 시도해 줘. (${err?.code || err?.message || '오류'})`
    };
  }

  if (movedCurrent) await safeRemove(removeDir, discard);
  return { ok: true, to: dst, version, previousVersion: currentVersion };
}

// 설치된 폴더 안의 rollback.cmd에서 실행한 경우, 자기 자신이 잠근 폴더를 종료 직후 교체하는 임시 배치 스크립트를 만든다.
function buildSelfRollbackScript({ to, prev, discard, pid, exe }) {
  const esc = (s) => String(s).replace(/%/g, '%%');
  return [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    `set "TARGET=${esc(to)}"`,
    `set "PREV=${esc(prev)}"`,
    `set "OLD=${esc(discard)}"`,
    `set "EXE=${esc(exe)}"`,
    'for /L %%i in (1,1,20) do (',
    `  tasklist /FI "PID eq ${Number(pid)}" 2>nul | find "${Number(pid)}" >nul || goto swap`,
    '  ping -n 2 127.0.0.1 >nul',
    ')',
    ':swap',
    'for /L %%i in (1,1,10) do (',
    '  if not exist "%TARGET%" goto move_prev',
    '  move /Y "%TARGET%" "%OLD%" >nul 2>&1 && goto move_prev',
    '  ping -n 2 127.0.0.1 >nul',
    ')',
    'goto cleanup',
    ':move_prev',
    'move /Y "%PREV%" "%TARGET%" >nul 2>&1',
    'if errorlevel 1 (',
    '  if exist "%OLD%" move /Y "%OLD%" "%TARGET%" >nul 2>&1',
    '  goto cleanup',
    ')',
    'if exist "%OLD%" rmdir /s /q "%OLD%" >nul 2>&1',
    ':cleanup',
    // 성공하든 막히든 남아 있는 버전을 다시 켠다.
    'if exist "%EXE%" start "" "%EXE%"',
    'del "%~f0" >nul 2>&1'
  ].join('\r\n') + '\r\n';
}

// 잠금을 얻을 때까지 최대 10초 기다린다. 실행 중인 쪽은 {quit:true}를 받으면 스스로 끈다.
async function waitForOld(app) {
  for (let i = 0; i < 20; i += 1) {
    if (app.requestSingleInstanceLock({ quit: true })) {
      if (i) await delay(1500);
      return true;
    }
    await delay(500);
  }
  return false;
}

function writeShortcuts(app, shell, to) {
  const target = path.join(to, 'CEmong.exe');
  const link = { target, cwd: to, description: 'CE몽', appUserModelId: 'local.cemong' };
  shell.writeShortcutLink(path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/CEmong.lnk'), 'create', link);
  shell.writeShortcutLink(path.join(app.getPath('desktop'), 'CEmong.lnk'), 'create', link);
  return target;
}

async function install() {
  const { app, shell, dialog } = require('electron');
  const from = path.dirname(app.getPath('exe'));
  const to = path.join(process.env.LOCALAPPDATA, 'Programs', 'CEmong');
  const dataDir = path.join(app.getPath('appData'), 'CEmong');
  try {
    if (!(await waitForOld(app))) throw new Error('켜져 있는 CE몽이 안 꺼져. 알림 영역에서 끄고 다시 해줘.');
    process.noAsar = true;
    const result = await installAtomic({ from, to, dataDir });
    if (!result.ok) throw new Error(result.error);
    const target = writeShortcuts(app, shell, to);
    app.releaseSingleInstanceLock();
    spawn(target, [], { detached: true, stdio: 'ignore', cwd: to }).unref();
    app.exit(0);
  } catch (e) {
    dialog.showErrorBox('CE몽 설치', `앗, 설치하다 막혔어.\n${e.message}`);
    app.exit(1);
  }
}

async function rollback() {
  const { app, shell, dialog } = require('electron');
  const from = path.dirname(app.getPath('exe'));
  const to = path.join(process.env.LOCALAPPDATA, 'Programs', 'CEmong');
  const prev = `${to}${PREV_SUFFIX}`;
  const dataDir = path.join(app.getPath('appData'), 'CEmong');
  try {
    if (!(await waitForOld(app))) throw new Error('켜져 있는 CE몽이 안 꺼져. 알림 영역에서 끄고 다시 해줘.');
    process.noAsar = true;
    // 자기 자신이 설치 폴더 안에 있으면 종료 직후 폴더를 교체하도록 임시 배치에 넘긴다.
    if (isSameOrInside(from, to) || isSameOrInside(from, prev)) {
      const pre = await validateRollback({ to, dataDir });
      if (!pre.ok) throw new Error(pre.error);
      const discard = `${to}.rollback-old-${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
      const scriptFile = path.join(os.tmpdir(), `cemong-rollback-${process.pid}-${crypto.randomUUID().slice(0, 6)}.cmd`);
      fs.writeFileSync(scriptFile, buildSelfRollbackScript({
        to, prev, discard, pid: process.pid, exe: path.join(to, 'CEmong.exe')
      }), 'utf8');
      app.releaseSingleInstanceLock();
      spawn('cmd.exe', ['/c', scriptFile], { detached: true, stdio: 'ignore', cwd: os.tmpdir(), windowsHide: true }).unref();
      app.exit(0);
      return;
    }
    const result = await rollbackAtomic({ to, dataDir });
    if (!result.ok) throw new Error(result.error);
    const target = writeShortcuts(app, shell, to);
    app.releaseSingleInstanceLock();
    spawn(target, [], { detached: true, stdio: 'ignore', cwd: to }).unref();
    app.exit(0);
  } catch (e) {
    dialog.showErrorBox('CE몽 되돌리기', `앗, 이전 버전으로 되돌리지 못했어.\n${e.message}`);
    app.exit(1);
  }
}

module.exports = {
  MANIFEST_FILE,
  PREV_SUFFIX,
  DEFAULT_EXCLUDES,
  computeSha256,
  readManifest,
  verifyManifest,
  readDirSchemaVersion,
  readDirAppVersion,
  checkDataCompatibility,
  installAtomic,
  validateRollback,
  rollbackAtomic,
  buildSelfRollbackScript,
  install,
  rollback
};
