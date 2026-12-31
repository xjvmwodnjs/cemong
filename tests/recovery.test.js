'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createLog, maskText } = require('../app/main/log');
const { createRecovery } = require('../app/main/recovery');
const { openSafeStore, verifyDatabase, isCorruptionError, listBackups } = require('../app/main/store/open');
const { createConfig, cleanConfigArtifacts } = require('../app/main/config');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('로그: 민감 정보·사용자 폴더·URL 쿼리를 가리고 객체 본문은 남기지 않는다', () => {
  const dir = makeTempDir('cemong-log-');
  try {
    const profile = 'C:\\Users\\홍길동';
    const log = createLog({ dir, userProfile: profile, now: () => new Date(2026, 11, 23, 10, 0, 0) });
    const raw = `파일 C:\\Users\\홍길동\\docs\\a.txt 와 C:/Users/홍길동/b.txt 주소 https://example.com/path?token=abc&q=secret 이메일 user@test.com 내부 https://wiki.example.internal/a?k=1 키 Bearer abcdefgh1234567890`;
    const masked = maskText(raw, { userProfile: profile });
    assert.ok(!masked.includes('홍길동'));
    assert.ok(masked.includes('%USERPROFILE%\\docs\\a.txt'));
    assert.ok(masked.includes('%USERPROFILE%/b.txt'));
    assert.ok(masked.includes('https://example.com/path'));
    assert.ok(!masked.includes('token=abc'));
    assert.ok(!masked.includes('user@test.com'));
    assert.ok(!masked.includes('wiki.example.internal'));
    assert.ok(!masked.includes('abcdefgh1234567890'));

    // 임의 객체는 prompt/text/arguments 같은 본문을 남기지 않고 메타만 남긴다.
    log.error('[test]', { code: 'E500', prompt: '절대 남기면 안 되는 프롬프트', text: '대화 원문', arguments: '{"secret":1}' });
    const content = fs.readFileSync(log.file(), 'utf8');
    assert.ok(content.includes('code=E500'));
    assert.ok(!content.includes('프롬프트'));
    assert.ok(!content.includes('대화 원문'));
    assert.ok(!content.includes('secret'));
    assert.ok(log.lastError().includes('code=E500'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('로그: 7일 보관, 2MB 용량 상한, console·렌더러 오류 캡처, 예외 미발생', () => {
  const dir = makeTempDir('cemong-log-cap-');
  try {
    // 8일 전, 7일 전 파일은 삭제되고 6일 전 파일은 유지된다.
    fs.writeFileSync(path.join(dir, 'cemong-2026-12-15.log'), 'old8\n');
    fs.writeFileSync(path.join(dir, 'cemong-2026-12-16.log'), 'old7\n');
    fs.writeFileSync(path.join(dir, 'cemong-2026-12-17.log'), 'keep6\n');

    const log = createLog({ dir, now: () => new Date(2026, 11, 23, 12, 0, 0), maxBytes: 420, keepDays: 7 });
    const fakeCon = { error() {}, warn() {} };
    const unhook = log.captureConsole(fakeCon);
    fakeCon.warn('경고 하나');
    fakeCon.error(new Error('고장 났어'));
    unhook();

    assert.equal(fs.existsSync(path.join(dir, 'cemong-2026-12-15.log')), false);
    assert.equal(fs.existsSync(path.join(dir, 'cemong-2026-12-16.log')), false);
    assert.equal(fs.existsSync(path.join(dir, 'cemong-2026-12-17.log')), true);

    // 용량 상한을 넘겨 써도 파일 크기가 maxBytes를 넘지 않는다.
    for (let i = 0; i < 20; i += 1) log.error('[flood]', 'x'.repeat(100));
    assert.ok(fs.statSync(log.file()).size <= 420);

    // 렌더러 오류(error/warning/preload/load)만 남기고 info는 무시한다.
    // console-message는 본문 대신 등급·파일·줄만 기록한다.
    const rDir = makeTempDir('cemong-log-ren-');
    try {
      const rLog = createLog({ dir: rDir, now: () => new Date(2026, 11, 23, 12, 0, 0) });
      const wc = new EventEmitter();
      rLog.captureWebContents(wc, 'chat');
      wc.emit('console-message', { level: 'info', message: '일반 정보', lineNumber: 1, sourceId: 'a.js' });
      wc.emit('console-message', { level: 'error', message: '화면 오류', lineNumber: 9, sourceId: 'file:///C:/Users/me/app.js?x=1' });
      wc.emit('preload-error', {}, 'preload.js', new Error('프리로드 실패'));
      wc.emit('did-fail-load', {}, -3, 'ABORTED', 'file:///a');
      wc.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///b?secret=9');
      const text = fs.readFileSync(rLog.file(), 'utf8');
      assert.ok(!text.includes('일반 정보'));
      assert.ok(!text.includes('화면 오류'));
      assert.ok(text.includes('error'));
      assert.ok(text.includes('app.js'));
      assert.ok(text.includes('app.js:9'));
      assert.ok(text.includes('프리로드 실패'));
      assert.ok(!text.includes('ERR_ABORTED'));
      assert.ok(text.includes('ERR_FILE_NOT_FOUND'));
      assert.ok(!text.includes('secret=9'));
      rLog.clearAll();
      assert.equal(fs.existsSync(rDir), false);
    } finally {
      fs.rmSync(rDir, { recursive: true, force: true });
    }

    // 쓰기 불가능한 경로여도 절대 throw하지 않는다.
    const blocker = path.join(dir, 'not-a-dir');
    fs.writeFileSync(blocker, 'x');
    const brokenLog = createLog({ dir: path.join(blocker, 'sub') });
    assert.equal(brokenLog.error('[fail]', 'msg'), false);
    assert.equal(brokenLog.lastError(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('크래시 복구: 1분 5회 이하는 말풍선으로 계속 실행, 5회 초과 시 1회만 재시작하고 루프 방지', () => {
  let clock = 10000;
  const bubbles = [];
  let relaunches = 0;
  const exits = [];
  const boxes = [];
  const logged = [];
  const fakeLog = { error: (...a) => logged.push(a), warn: () => {}, file: () => 'C:\\logs\\today.log' };

  const rec = createRecovery({
    log: fakeLog,
    say: (m) => bubbles.push(m),
    relaunch: () => { relaunches += 1; },
    exit: (c) => exits.push(c),
    showErrorBox: (t, b) => boxes.push({ t, b }),
    now: () => clock,
    argv: ['electron.exe', '.'],
    env: {},
    bubbleCooldownMs: 10000
  });

  // 1분 내 5회까지는 계속 실행, 짧은 버스트는 말풍선 하나만 띄운다.
  for (let i = 0; i < 5; i += 1) {
    clock += 500;
    assert.equal(rec.handleError('uncaughtException', new Error(`e${i}`)), 'continue');
  }
  assert.equal(bubbles.length, 1);
  assert.equal(relaunches, 0);
  assert.equal(exits.length, 0);

  // 6번째(5회 초과)에서 딱 한 번 재시작하고 exit(1).
  clock += 500;
  assert.equal(rec.handleError('unhandledRejection', new Error('e5')), 'relaunch');
  assert.equal(relaunches, 1);
  assert.deepEqual(exits, [1]);

  // 이미 재시작된 프로세스(--relaunched)에서는 다시 재시작하지 않고 안내 후 종료한다.
  let relaunches2 = 0;
  const exits2 = [];
  const boxes2 = [];
  const rec2 = createRecovery({
    log: fakeLog,
    relaunch: () => { relaunches2 += 1; },
    exit: (c) => exits2.push(c),
    showErrorBox: (t, b) => boxes2.push({ t, b }),
    now: () => clock,
    argv: ['electron.exe', '.', '--relaunched'],
    env: {}
  });
  for (let i = 0; i < 6; i += 1) rec2.handleError('uncaughtException', new Error(`r${i}`));
  assert.equal(relaunches2, 0);
  assert.deepEqual(exits2, [1]);
  assert.equal(boxes2.length, 1);
  assert.ok(boxes2[0].b.includes('today.log'));

  // start() 실패: 일반 모드에서는 대화상자+로그 경로, headless(--smoke/--doctor)에서는 대화상자 없이 exit(1).
  const boxes3 = [];
  const exits3 = [];
  createRecovery({ log: fakeLog, showErrorBox: (t, b) => boxes3.push({ t, b }), exit: (c) => exits3.push(c), headless: false })
    .handleStartupError(new Error('boot fail'));
  assert.equal(boxes3.length, 1);
  assert.ok(boxes3[0].b.includes('today.log'));
  assert.deepEqual(exits3, [1]);

  const boxes4 = [];
  const exits4 = [];
  createRecovery({ log: fakeLog, showErrorBox: (t, b) => boxes4.push({ t, b }), exit: (c) => exits4.push(c), headless: true })
    .handleStartupError(new Error('boot fail'));
  assert.equal(boxes4.length, 0);
  assert.deepEqual(exits4, [1]);
});

test('창 복구: 세 번 되살려도 죽어 있으면 1분 쉬고 다시 해 보고, 되살아났거나 닫힌 창은 두지 않는다', () => {
  let t = 0; const queue = []; let reloads = 0; let crashed = true;
  const recovery = createRecovery({ log: { error() {}, warn() {} }, now: () => t, proc: new EventEmitter(), later: (fn, ms) => queue.push([fn, ms]) });
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false, isCrashed: () => crashed, reload: () => { reloads += 1; } }) });
  recovery.attachWindow(win, 'pet');
  const die = () => { t += 1000; win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 }); };
  for (let i = 0; i < 6; i += 1) die();
  assert.deepEqual([reloads, queue.length, queue[0][1]], [3, 1, 60000]);
  queue.shift()[0]();
  assert.equal(reloads, 4);
  for (let i = 0; i < 4; i += 1) die();
  assert.deepEqual([reloads, queue.length], [6, 1]);
  crashed = false; queue.shift()[0]();
  assert.equal(reloads, 6);
});

test('창 복구: render-process-gone과 unresponsive는 5분 내 최대 3회만 리로드한다', () => {
  let clock = 0;
  let reloads = 0;
  const bubbles = [];
  const rec = createRecovery({
    log: { error() {}, warn() {}, captureWebContents() {} },
    say: (m) => bubbles.push(m),
    now: () => clock
  });
  const win = new EventEmitter();
  win.isDestroyed = () => false;
  win.webContents = new EventEmitter();
  win.webContents.isDestroyed = () => false;
  win.webContents.reload = () => { reloads += 1; };

  rec.attachWindow(win, 'chat');

  // clean-exit은 리로드하지 않는다.
  win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
  assert.equal(reloads, 0);

  // 3회까지 리로드, 4회째는 멈춘다.
  win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  clock += 10000;
  win.emit('unresponsive');
  clock += 10000;
  win.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 });
  assert.equal(reloads, 3);

  clock += 10000;
  win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  assert.equal(reloads, 3);
  assert.equal(bubbles.length, 1);

  // 5분이 지나면 다시 리로드가 허용된다.
  clock += 5 * 60 * 1000 + 1;
  win.emit('unresponsive');
  assert.equal(reloads, 4);
});

test('DB 보호: 일일 VACUUM INTO 백업 3개 보관 및 진짜 손상 DB를 백업에서 복구한다', () => {
  const dir = makeTempDir('cemong-db-recover-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    let day = 18;
    const now = () => new Date(2026, 11, day, 9, 0, 0);
    const first = openSafeStore(dbPath, { now });
    first.store.todos.add({ title: '복구되어야 할 할 일' });
    first.store.kv.set('marker', 'v1');

    // 5일치 백업을 만들어도 최신 3개만 남고 모두 quick_check를 통과한다.
    for (day = 18; day <= 22; day += 1) {
      const r = first.backup();
      assert.equal(r.ok, true);
      assert.equal(r.skipped, false);
    }
    const backups = listBackups(path.join(dir, 'backups'));
    assert.equal(backups.length, 3);
    assert.ok(backups[0].endsWith('cemong-2026-12-22.db'));
    assert.ok(verifyDatabase(backups[0]).ok);

    // 최신 백업 하나를 일부러 깨뜨려 두 번째 최신 백업으로 넘어가는지도 확인한다.
    fs.writeFileSync(backups[0], 'not-a-valid-sqlite-backup');
    first.store.close();

    // 실제 SQLite DB 파일과 -wal/-shm을 진짜 손상 상태로 만든다.
    const buf = fs.readFileSync(dbPath);
    buf.fill(0xff, 0, Math.min(buf.length, 4096));
    fs.writeFileSync(dbPath, buf);
    fs.writeFileSync(`${dbPath}-wal`, 'corrupt-wal');
    fs.writeFileSync(`${dbPath}-shm`, 'corrupt-shm');

    day = 23;
    const reopened = openSafeStore(dbPath, { now });
    try {
      assert.equal(reopened.recovered, 'backup');
      assert.ok(reopened.brokenPath);
      assert.ok(path.basename(reopened.brokenPath).startsWith('cemong.broken-'));
      assert.equal(fs.existsSync(reopened.brokenPath), true);
      assert.equal(fs.existsSync(`${reopened.brokenPath}-wal`), true);
      assert.equal(fs.existsSync(`${reopened.brokenPath}-shm`), true);
      assert.ok(reopened.notice.includes('백업'));
      assert.equal(reopened.store.kv.get('marker'), 'v1');
      assert.equal(reopened.store.todos.list()[0].title, '복구되어야 할 할 일');

      // 전체 데이터 삭제 시 백업과 손상 사본도 모두 지워진다.
      reopened.cleanArtifacts();
      assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
      assert.equal(fs.existsSync(reopened.brokenPath), false);
      assert.equal(fs.existsSync(`${reopened.brokenPath}-wal`), false);
    } finally {
      reopened.store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DB 보호: 백업이 없으면 빈 DB로 시작하고, 잠금·최신 스키마 버전은 파일을 옮기지 않는다', () => {
  const dir = makeTempDir('cemong-db-nocorrupt-');
  const dbPath = path.join(dir, 'cemong.db');
  try {
    // 1. 백업 없이 깨진 DB -> broken으로 치우고 빈 DB로 시작
    fs.writeFileSync(dbPath, 'garbage bytes not sqlite database');
    const emptyRec = openSafeStore(dbPath);
    assert.equal(emptyRec.recovered, 'empty');
    assert.ok(emptyRec.brokenPath && fs.existsSync(emptyRec.brokenPath));
    assert.ok(emptyRec.notice.includes('새로 시작'));
    emptyRec.store.close();

    // 2. 더 최신 스키마 버전(user_version=99)은 손상이 아니므로 절대 옮기지 않는다.
    const newerPath = path.join(dir, 'newer.db');
    const rawNew = new DatabaseSync(newerPath);
    rawNew.exec('PRAGMA user_version = 99;');
    rawNew.close();
    assert.throws(() => openSafeStore(newerPath), /더 최신 버전/);
    assert.equal(fs.existsSync(newerPath), true);
    assert.equal(fs.readdirSync(dir).some((n) => n.startsWith('newer.broken-')), false);

    // 3. 다른 프로세스/연결이 EXCLUSIVE 잠금을 쥔 파일도 손상이 아니므로 옮기지 않는다.
    const lockedPath = path.join(dir, 'locked.db');
    const init = openSafeStore(lockedPath);
    init.store.todos.add({ title: '보존 대상' });
    init.store.close();

    const locker = new DatabaseSync(lockedPath);
    locker.exec('BEGIN EXCLUSIVE;');
    try {
      assert.throws(() => openSafeStore(lockedPath, { busyTimeoutMs: 50 }), /locked|busy/i);
      assert.equal(fs.existsSync(lockedPath), true);
      assert.equal(fs.readdirSync(dir).some((n) => n.startsWith('locked.broken-')), false);
    } finally {
      locker.exec('ROLLBACK;');
      locker.close();
    }

    assert.equal(isCorruptionError({ errcode: 5, message: 'database is locked' }), false);
    assert.equal(isCorruptionError({ message: '더 최신 버전의 CE몽에서 이 데이터를 열어 줘.' }), false);
    assert.equal(isCorruptionError({ errcode: 11, message: 'database disk image is malformed' }), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('설정과 정책: 깨진 settings.json은 .bak으로 복구하고, 깨진 policy.json은 드러내며 AI를 끈다', () => {
  const dir = makeTempDir('cemong-cfg-');
  const settingsFile = path.join(dir, 'settings.json');
  const policyFile = path.join(dir, 'policy.json');
  try {
    // 1. 정상 저장 시 .bak 생성 -> 깨진 settings.json 복구
    const cfg1 = createConfig({ file: settingsFile });
    const id = cfg1.get().user.id;
    cfg1.set({ user: { name: '민수' }, opencode: { model: 'corp/glm', allowedProviders: ['corp'] } });
    assert.equal(fs.existsSync(`${settingsFile}.bak`), true);

    fs.writeFileSync(settingsFile, '{ broken json !!!', 'utf8');
    const cfg2 = createConfig({ file: settingsFile });
    assert.equal(cfg2.get().user.id, id);
    assert.equal(cfg2.get().user.name, '민수');
    assert.equal(cfg2.get().opencode.model, 'corp/glm');
    const st = cfg2.status();
    assert.equal(st.settingsNotice?.recovered, 'backup');
    assert.ok(st.settingsNotice?.brokenFile && fs.existsSync(st.settingsNotice.brokenFile));

    // 2. 깨진 policy.json은 조용히 무시하지 않고 fail-closed(AI 비활성화)한다.
    fs.writeFileSync(policyFile, '{ "locked": ', 'utf8');
    const cfgBroken = createConfig({ file: settingsFile, policyFiles: [policyFile] });
    assert.equal(cfgBroken.policy().broken, true);
    assert.ok(cfgBroken.policy().errors.length > 0);
    assert.equal(cfgBroken.get().opencode.model, '');
    assert.deepEqual(cfgBroken.get().opencode.allowedProviders, []);
    assert.equal(cfgBroken.get().llm.baseUrl, '');
    assert.equal(cfgBroken.get().llm.model, '');

    // policy.json을 지우고 다시 열면 원래 설정이 살아 있다.
    fs.unlinkSync(policyFile);
    const cfgFixed = createConfig({ file: settingsFile, policyFiles: [policyFile] });
    assert.equal(cfgFixed.policy().broken, false);
    assert.equal(cfgFixed.get().opencode.model, 'corp/glm');

    cleanConfigArtifacts(settingsFile);
    assert.equal(fs.existsSync(`${settingsFile}.bak`), false);
    assert.equal(fs.readdirSync(dir).some((n) => n.startsWith('settings.json.broken-')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
