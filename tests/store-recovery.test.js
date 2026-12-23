'use strict';
// T-011 후속: 자료를 절대 잃지 않게 — 손상 이동 롤백, 엄격한 백업 복구, 임시 파일 정리 회귀 시험.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const {
  openSafeStore,
  listBackups,
  moveCorruptAside,
  cleanStoreArtifacts
} = require('../app/main/store/open');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('moveCorruptAside: 일부만 옮긴 뒤 실패하면 옮긴 것을 원래 자리로 되돌린다', () => {
  const dir = makeTempDir('cemong-move-rollback-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    fs.writeFileSync(dbPath, 'db-body');
    fs.writeFileSync(`${dbPath}-wal`, 'wal-body');
    fs.writeFileSync(`${dbPath}-shm`, 'shm-body');
    const realRename = fs.renameSync;
    const realCopy = fs.copyFileSync;
    try {
      // db와 wal은 rename으로 옮겨지고, shm은 rename과 복사가 둘 다 실패하게 만든다.
      fs.renameSync = (src, dst) => {
        if (src.endsWith('-shm')) throw Object.assign(new Error('rename blocked'), { code: 'EPERM' });
        return realRename(src, dst);
      };
      fs.copyFileSync = (src, dst) => {
        if (src.endsWith('-shm')) {
          fs.writeFileSync(dst, 'partial-copy');
          throw new Error('copy blocked');
        }
        return realCopy(src, dst);
      };
      assert.throws(() => moveCorruptAside(dbPath, new Date(2026, 11, 23, 10, 0, 0)), /copy blocked/);
    } finally {
      fs.renameSync = realRename;
      fs.copyFileSync = realCopy;
    }
    // 되돌렸다면 세 파일 모두 제자리에 있고 보관본·부분 사본도 남지 않는다.
    assert.equal(fs.readFileSync(dbPath, 'utf8'), 'db-body');
    assert.equal(fs.readFileSync(`${dbPath}-wal`, 'utf8'), 'wal-body');
    assert.equal(fs.readFileSync(`${dbPath}-shm`, 'utf8'), 'shm-body');
    assert.equal(fs.readdirSync(dir).some((n) => n.includes('.broken-')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('moveCorruptAside: rename이 안 되면 복사로 보존하고 원본을 치운다', () => {
  const dir = makeTempDir('cemong-move-copy-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    fs.writeFileSync(dbPath, 'db-body');
    fs.writeFileSync(`${dbPath}-wal`, 'wal-body');
    const realRename = fs.renameSync;
    try {
      fs.renameSync = () => { throw Object.assign(new Error('rename blocked'), { code: 'EPERM' }); };
      const target = moveCorruptAside(dbPath, new Date(2026, 11, 23, 10, 0, 0));
      // 존재하는 파일은 DB·WAL 모두 보존되고 원래 자리에서는 지워진다.
      assert.equal(fs.readFileSync(target, 'utf8'), 'db-body');
      assert.equal(fs.readFileSync(`${target}-wal`, 'utf8'), 'wal-body');
      assert.equal(fs.existsSync(`${target}-shm`), false);
      assert.equal(fs.existsSync(dbPath), false);
      assert.equal(fs.existsSync(`${dbPath}-wal`), false);
    } finally {
      fs.renameSync = realRename;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('moveCorruptAside: 복사했지만 원본을 못 치우면 사본을 버리고 원본을 지킨다', () => {
  const dir = makeTempDir('cemong-move-rm-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    fs.writeFileSync(dbPath, 'db-body');
    const realRename = fs.renameSync;
    const realRm = fs.rmSync;
    try {
      fs.renameSync = () => { throw Object.assign(new Error('rename blocked'), { code: 'EPERM' }); };
      fs.rmSync = (p, opts) => {
        if (p === dbPath) throw Object.assign(new Error('rm blocked'), { code: 'EBUSY' });
        return realRm(p, opts);
      };
      assert.throws(() => moveCorruptAside(dbPath, new Date(2026, 11, 23, 10, 0, 0)), /rm blocked/);
    } finally {
      fs.renameSync = realRename;
      fs.rmSync = realRm;
    }
    // 원본이 그대로 살아 있으니 중복 사본은 치우고 원본을 지킨다.
    assert.equal(fs.readFileSync(dbPath, 'utf8'), 'db-body');
    assert.equal(fs.readdirSync(dir).some((n) => n.includes('.broken-')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('백업 복구: 잠긴 후보는 건너뛰지 않고 그대로 던지고, 원본을 제자리로 되돌린다', () => {
  const dir = makeTempDir('cemong-lock-restore-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    let day = 20;
    const now = () => new Date(2026, 11, day, 9, 0, 0);
    const first = openSafeStore(dbPath, { now, autoBackup: false });
    first.store.kv.set('marker', 'keepme');
    day = 21;
    assert.equal(first.backup().ok, true);
    day = 22;
    assert.equal(first.backup().ok, true);
    first.store.close();
    const backups = listBackups(path.join(dir, 'backups'));
    assert.equal(backups.length, 2);

    // 진짜 손상 상태를 만든다.
    const corrupt = Buffer.from('this-is-not-a-sqlite-db-at-all');
    fs.writeFileSync(dbPath, corrupt);
    fs.writeFileSync(`${dbPath}-wal`, 'stale-wal');
    fs.writeFileSync(`${dbPath}-shm`, 'stale-shm');

    // 다른 연결이 가장 최신 백업을 잠그고 있으면 복구는 조용히 넘기면 안 된다.
    const locker = new DatabaseSync(backups[0]);
    locker.exec('BEGIN EXCLUSIVE;');
    try {
      assert.throws(() => openSafeStore(dbPath, { now, autoBackup: false, busyTimeoutMs: 40 }), /locked|busy/i);
      // 던졌다면 보관했던 원본이 다 제자리로 돌아와 있어야 한다.
      // (-shm은 SQLite가 읽기 전용 열기 시도에서 스스로 다시 쓰는 일시적 파일이라
      //  내용이 아니라 제자리로 돌아왔는지만 본다. DB·WAL은 바이트 그대로 보존된다.)
      assert.deepEqual(fs.readFileSync(dbPath), corrupt);
      assert.equal(fs.readFileSync(`${dbPath}-wal`, 'utf8'), 'stale-wal');
      assert.equal(fs.existsSync(`${dbPath}-shm`), true);
      assert.equal(fs.readdirSync(dir).some((n) => n.includes('.broken-')), false);
      assert.equal(fs.readdirSync(dir).some((n) => n.includes('.restore-')), false);
    } finally {
      locker.exec('ROLLBACK;');
      locker.close();
    }

    // 잠금이 풀린 뒤 다시 실행하면 같은 백업에서 복구된다.
    day = 23;
    const reopened = openSafeStore(dbPath, { now, autoBackup: false });
    try {
      assert.equal(reopened.recovered, 'backup');
      assert.equal(reopened.store.kv.get('marker'), 'keepme');
    } finally {
      reopened.store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('백업 복구: 더 새 버전 후보는 건너뛰지 않고 그대로 던진다', () => {
  const dir = makeTempDir('cemong-newer-backup-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    fs.writeFileSync(dbPath, 'garbage-not-sqlite');
    const bDir = path.join(dir, 'backups');
    fs.mkdirSync(bDir);
    const newer = new DatabaseSync(path.join(bDir, 'cemong-2026-12-22.db'));
    newer.exec('PRAGMA user_version = 99;');
    newer.close();

    assert.throws(() => openSafeStore(dbPath, { autoBackup: false }), /더 최신 버전/);
    // 던졌다면 원본도 후보도 그대로 있어야 한다.
    assert.equal(fs.readFileSync(dbPath, 'utf8'), 'garbage-not-sqlite');
    assert.equal(fs.existsSync(path.join(bDir, 'cemong-2026-12-22.db')), true);
    assert.equal(fs.readdirSync(dir).some((n) => n.includes('.broken-')), false);
    assert.equal(fs.readdirSync(dir).some((n) => n.includes('.restore-')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('백업 복구: 모든 후보가 진짜 손상일 때만 빈 DB로 시작한다', () => {
  const dir = makeTempDir('cemong-allcorrupt-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    fs.writeFileSync(dbPath, 'garbage-not-sqlite');
    fs.writeFileSync(`${dbPath}-wal`, 'bad-wal');
    const bDir = path.join(dir, 'backups');
    fs.mkdirSync(bDir);
    fs.writeFileSync(path.join(bDir, 'cemong-2026-12-21.db'), 'broken-backup-one');
    fs.writeFileSync(path.join(bDir, 'cemong-2026-12-22.db'), 'broken-backup-two');

    const emptyRec = openSafeStore(dbPath, { autoBackup: false });
    try {
      assert.equal(emptyRec.recovered, 'empty');
      assert.ok(emptyRec.notice.includes('새로 시작'));
      // 손상된 원본은 고스란히 보관된다.
      assert.equal(fs.readFileSync(emptyRec.brokenPath, 'utf8'), 'garbage-not-sqlite');
      assert.equal(fs.readFileSync(`${emptyRec.brokenPath}-wal`, 'utf8'), 'bad-wal');
      // 복구 임시 파일도 남지 않는다.
      assert.equal(fs.readdirSync(dir).some((n) => n.includes('.restore-')), false);
    } finally {
      emptyRec.store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('listBackups: 폴더가 없으면(ENOENT) 빈 목록, 다른 오류는 던진다', () => {
  const dir = makeTempDir('cemong-list-');
  try {
    assert.deepEqual(listBackups(path.join(dir, 'no-backups')), []);
    // 폴더가 아니라 파일 경로를 주면 읽기 오류가 드러나야 한다.
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'x');
    assert.throws(() => listBackups(blocker));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('데이터 전체 삭제: 복구 임시 파일과 손상 사본, 백업도 함께 지운다', () => {
  const dir = makeTempDir('cemong-clean-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    fs.writeFileSync(dbPath, 'live');
    fs.writeFileSync(`${dbPath}.restore-abcd1234.tmp`, 'partial');
    fs.writeFileSync(path.join(dir, 'cemong.broken-20260101-000000.db'), 'broken');
    fs.writeFileSync(path.join(dir, 'cemong.broken-20260101-000000.db-wal'), 'broken-wal');
    fs.mkdirSync(path.join(dir, 'backups'));
    fs.writeFileSync(path.join(dir, 'backups', 'cemong-2026-12-22.db'), 'b');

    cleanStoreArtifacts(dbPath);

    assert.equal(fs.existsSync(`${dbPath}.restore-abcd1234.tmp`), false);
    assert.equal(fs.readdirSync(dir).some((n) => n.includes('.broken-')), false);
    assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
    // 살아 있는 DB 본체는 건드리지 않는다.
    assert.equal(fs.readFileSync(dbPath, 'utf8'), 'live');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
