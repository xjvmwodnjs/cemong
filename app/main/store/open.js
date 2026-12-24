'use strict';
// 개인 데이터 저장소 보호막. DB 손상 복구와 데이터 일괄 정리를 맡는다. 확인·백업은 backup.js, 뒤에서 도는 일은 keeper.js.
// 파일 잠금이나 더 최신 스키마 버전은 손상이 아니므로 파일을 절대 옮기지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { openStore } = require('./db');
const { verifyDatabase, isCorruptionError, listBackups, backupDatabase } = require('./backup');
const { createKeeper, trusted, dropSeal } = require('./keeper');

function timeStamp(date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}`;
}

// 손상된 DB와 -wal/-shm 파일을 함께 한쪽으로 치워 원인을 나중에 확인할 수 있게 한다.
// 옮기기/복사가 하나라도 실패하면 지금까지 옮긴 것을 원래 자리로 되돌리고 오류를 그대로 던진다.
function moveCorruptAside(filePath, date) {
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath) || '.db';
  const base = path.basename(filePath, ext);
  const stamp = timeStamp(date);
  let target = path.join(dir, `${base}.broken-${stamp}${ext}`);
  for (let i = 1; fs.existsSync(target) || fs.existsSync(`${target}-wal`) || fs.existsSync(`${target}-shm`); i += 1) {
    target = path.join(dir, `${base}.broken-${stamp}-${i}${ext}`);
  }
  const moved = [];  // rename으로 옮긴 것: 실패 시 되돌린다.
  const copied = []; // 복사로 보존한 것: 원본이 살아 있을 때만 사본을 치운다.
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const src = `${filePath}${suffix}`;
      if (!fs.existsSync(src)) continue;
      const dst = `${target}${suffix}`;
      try {
        fs.renameSync(src, dst);
        moved.push({ dst, src });
      } catch {
        // rename이 안 되면 복사로 보존하고, 복사가 끝난 것만 원본에서 치운다.
        try {
          fs.copyFileSync(src, dst);
        } catch (copyErr) {
          // 복사가 중간에 실패하면 부분 사본만 치운다. 원본은 그대로 있으니 안전하다.
          try { fs.rmSync(dst, { force: true }); } catch { /* 무시 */ }
          throw copyErr;
        }
        copied.push({ dst, src });
        fs.rmSync(src, { force: true });
      }
    }
  } catch (err) {
    // 일부만 옮긴 뒤 실패하면 원래 자리로 되돌린다. 되돌리지 못한 것은 보관본으로 남긴다.
    for (const { dst, src } of moved.reverse()) {
      try { fs.renameSync(dst, src); } catch { /* 되돌리기 실패 시 보관본 유지 */ }
    }
    for (const { dst, src } of copied.reverse()) {
      // 원본이 이미 지워진 사본은 유일한 보관본이므로 절대 지우지 않는다.
      if (fs.existsSync(src)) {
        try { fs.rmSync(dst, { force: true }); } catch { /* 무시 */ }
      }
    }
    throw err;
  }
  return target;
}

// "내 데이터 전부 삭제" 시 백업 폴더, 손상 복사본(.broken-*)과 복구 임시 파일(*.restore-*.tmp)도 함께 지운다.
// keep를 주면 그 백업 하나만 남긴다. 모두 지웠으면 true.
function cleanStoreArtifacts(filePath, { backupDir, keep = null } = {}) {
  if (!filePath || filePath === ':memory:') return true;
  let done = true;
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath) || '.db';
  const base = path.basename(filePath, ext);
  const bDir = backupDir || path.join(dir, 'backups');
  try {
    if (!keep) fs.rmSync(bDir, { recursive: true, force: true });
    else for (const name of fs.readdirSync(bDir)) if (path.join(bDir, name) !== keep) try { fs.rmSync(path.join(bDir, name), { recursive: true, force: true }); } catch { done = false; }
  } catch { done = false; }
  try {
    const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const brokenRe = new RegExp(`^${escapedBase}\\.broken-[^/\\\\]+${escapedExt}(?:-wal|-shm)?$`);
    const restoreRe = new RegExp(`^${escapedBase}${escapedExt}\\.restore-[^/\\\\]+\\.tmp$`);
    for (const name of fs.readdirSync(dir)) {
      if (brokenRe.test(name) || restoreRe.test(name)) {
        try { fs.rmSync(path.join(dir, name), { force: true }); } catch { done = false; }
      }
    }
  } catch { done = false; }
  return done;
}

// 복구를 계속할 수 없을 때 보관했던 원본을 제자리로 되돌려, 다음 실행이 다시 시도할 수 있게 한다.
function restorePreservedBack(filePath, brokenPath, log) {
  if (!brokenPath) return;
  let notRestored = null;
  for (const suffix of ['', '-wal', '-shm']) {
    const kept = `${brokenPath}${suffix}`;
    if (!fs.existsSync(kept)) continue;
    const dest = `${filePath}${suffix}`;
    try {
      try { fs.rmSync(dest, { force: true }); } catch { /* 대상을 못 지워도 rename이 대신한다 */ }
      fs.renameSync(kept, dest);
    } catch {
      try {
        fs.copyFileSync(kept, dest);
        try { fs.rmSync(kept, { force: true }); } catch { /* 사본이 하나 더 남아도 데이터는 보존된다 */ }
      } catch {
        // 되돌리다 실패하면 최소한 보관본에는 그대로 남아 있게 둔다.
        notRestored = kept;
      }
    }
  }
  if (notRestored) {
    log?.error?.('[store]', '보관 중이던 원본을 제자리로 되돌리지 못했어. 이 파일은 그대로 보관해 뒀어.', notRestored);
  }
}

function openSafeStore(filePath, opts = {}) {
  const {
    onTodoDone,
    privacy,
    now = () => new Date(),
    backupDir,
    keepBackups = 3,
    busyTimeoutMs = 5000,
    log,
    onBroken
  } = opts;

  let keeper = null;
  const storeOptions = { onTodoDone, privacy, onClosed: () => keeper?.closed() };
  if (filePath === ':memory:') {
    const store = openStore(':memory:', storeOptions);
    return {
      store,
      recovered: null,
      brokenPath: null,
      backupPath: null,
      notice: null,
      backup: () => ({ ok: true, skipped: true }),
      keeper: { start() {}, seal: () => false, tidy: async () => ({ ok: true, skipped: true }), stop: async () => {} },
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
  let checkedAt = trusted(filePath, now().getTime()); // 지난번에 확인하고 잘 닫은 그대로면 전체를 다시 훑지 않는다

  const tryOpen = () => {
    let checked = false;
    if (fs.existsSync(filePath)) {
      try {
        verifyDatabase(filePath, { busyTimeoutMs, light: checkedAt > 0 });
        checked = true;
      } catch (e) {
        // 비정상 종료로 -wal만 남고 -shm이 없으면 읽기 전용 검사가 열지 못할 수 있다. 이 경우 본 열기로 WAL 복구를 시도한다.
        if (!([8, 14].includes(e?.errcode) && fs.existsSync(`${filePath}-wal`))) throw e;
      }
    }
    const opened = openStore(filePath, storeOptions);
    try {
      // 먼저 확인하지 못했거나 여는 동안 자료를 고쳤을 때만 한 번 더 훑는다.
      if (!checked || opened.moved || opened.scrubbed) { verifyDatabase(filePath, { busyTimeoutMs }); checkedAt = 0; }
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
    checkedAt = 0;
    dropSeal(filePath);
    // DB·WAL·SHM이 모두 보존되기 전에는 아무것도 지우거나 덮어쓰지 않는다.
    // 실패하면 moveCorruptAside가 옮긴 것을 스스로 되돌린 뒤 오류를 던진다.
    brokenPath = moveCorruptAside(filePath, now());
    try {
      // 가장 최신 정상 백업부터 차례대로 복구해 본다. 진짜 손상 후보만 건너뛴다.
      for (const candidate of listBackups(bDir, base, ext)) {
        const tempRestore = `${filePath}.restore-${randomUUID().slice(0, 8)}.tmp`;
        let opened = null;
        try {
          verifyDatabase(candidate, { busyTimeoutMs, requireInitialized: true });
          for (const suffix of ['', '-wal', '-shm']) {
            try { fs.rmSync(`${filePath}${suffix}`, { force: true }); } catch { /* 무시 */ }
          }
          fs.copyFileSync(candidate, tempRestore);
          fs.renameSync(tempRestore, filePath);
          opened = openStore(filePath, storeOptions);
          verifyDatabase(filePath, { busyTimeoutMs });
          store = opened;
          opened = null;
          recovered = 'backup';
          backupPath = candidate;
          notice = '내 데이터 파일이 손상돼서 최근 백업으로 복구했어. 손상된 파일은 따로 보관해 뒀어.';
          log?.warn?.('[store]', '백업으로 데이터베이스를 복구했습니다.', path.basename(candidate));
          break;
        } catch (restoreErr) {
          if (opened) { try { opened.close(); } catch { /* 이미 닫혔을 수 있음 */ } }
          // 잠금·권한·더 새 버전·복사/rename 오류는 후보를 건너뛰지 않고 그대로 던진다.
          if (!isCorruptionError(restoreErr)) throw restoreErr;
          log?.warn?.('[store]', '손상된 백업 후보를 건너뜁니다.', path.basename(candidate), restoreErr);
          for (const suffix of ['', '-wal', '-shm']) {
            try { fs.rmSync(`${filePath}${suffix}`, { force: true }); } catch { /* 무시 */ }
          }
        } finally {
          // 복구 임시 파일은 어떤 경로로 끝나도 남기지 않는다.
          try { fs.rmSync(tempRestore, { force: true }); } catch { /* 무시 */ }
        }
      }

      if (!store) {
        // 후보가 아예 없거나 모두 진짜 손상일 때만 빈 DB로 시작한다.
        for (const suffix of ['', '-wal', '-shm']) {
          try { fs.rmSync(`${filePath}${suffix}`, { force: true }); } catch { /* 무시 */ }
        }
        store = openStore(filePath, storeOptions);
        recovered = 'empty';
        notice = '내 데이터 파일이 손상돼서 새로 시작했어. 손상된 파일은 따로 보관해 뒀어.';
        log?.warn?.('[store]', '사용 가능한 백업이 없어 빈 데이터베이스로 시작했습니다.');
      }
    } catch (recoverErr) {
      // 복구를 계속할 수 없는 오류면 보관했던 원본을 제자리로 되돌려 다음 실행이 다시 시도하게 한다.
      restorePreservedBack(filePath, brokenPath, log);
      throw recoverErr;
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

  // 규칙이 바뀌어 자료를 다시 훑었으면, 고치기 전 글이 든 옛 백업과 손상 보관본은 남기지 않는다.
  // 새 백업을 만들고 확인한 다음에 지운다. 하나라도 못 하면 끝난 것으로 적지 않아, 다음에 켤 때 이어서 한다.
  if (store.scrubbed) {
    const fresh = backup({ force: true });
    if (fresh.ok && cleanStoreArtifacts(filePath, { backupDir: bDir, keep: fresh.path }) && store.compact()) store.cleaned();
    else log?.warn?.('[store]', '옛 백업 정리를 다 못 해서 다음에 켤 때 다시 합니다.');
    if (recovered) backupPath = fresh.path || backupPath;
    brokenPath = null;
    if (notice) notice = notice.replace('손상된 파일은 따로 보관해 뒀어.', '손상된 파일에는 가리지 않은 글이 있어서 지웠어.');
  }

  keeper = createKeeper({ filePath, backupDir: bDir, store, checkedAt: checkedAt || now().getTime(), now, keep: keepBackups, busyTimeoutMs, log, onBroken });
  const clean = () => cleanStoreArtifacts(filePath, { backupDir: bDir });

  return {
    store,
    recovered,
    brokenPath,
    backupPath,
    notice,
    backup,
    keeper, // main이 창을 띄운 뒤 start()로 뒤에서 하는 확인과 백업을 켠다
    // 뒤에서 만들던 백업이 있으면 멈춘 뒤 한 번 더 지운다. 지우기 전 글이 백업으로 남지 않게 한다.
    cleanArtifacts() { const first = clean(); return keeper.stop().then(() => { store.settle(); return clean(); }).catch(() => first); }
  };
}

module.exports = {
  openSafeStore,
  backupDatabase,
  verifyDatabase,
  isCorruptionError,
  listBackups,
  moveCorruptAside,
  cleanStoreArtifacts
};
