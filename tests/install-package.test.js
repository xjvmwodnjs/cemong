'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const {
  verifyManifest,
  checkDataCompatibility,
  installAtomic,
  rollbackAtomic,
  buildSelfRollbackScript,
  PREV_SUFFIX
} = require('../app/main/install');
const {
  buildManifest,
  buildApp,
  buildKit,
  KIT_MANIFEST,
  signExecutable
} = require('../scripts/package');
const { compareKit } = require('../scripts/landing/pc');

// 임시 폴더 생성 및 테스트 후 자동 정리
async function makeTemp(t, prefix = 'cemong-inst-') {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

// 가짜 배포본 폴더를 manifest.json과 함께 만든다.
function createRelease(dir, { version = '0.3.0', dbSchemaVersion = 2, exeContent = 'exe-v1', extraFiles = {} } = {}) {
  fs.mkdirSync(path.join(dir, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'CEmong.exe'), exeContent, 'utf8');
  fs.writeFileSync(path.join(dir, 'resources', 'app', 'package.json'), JSON.stringify({ name: 'cemong', version }), 'utf8');
  fs.writeFileSync(path.join(dir, 'install.cmd'), '@echo off\r\n', 'ascii');
  fs.writeFileSync(path.join(dir, 'rollback.cmd'), '@echo off\r\n', 'ascii');
  for (const [rel, body] of Object.entries(extraFiles)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, 'utf8');
  }
  const manifest = buildManifest(dir, { version, dbSchemaVersion });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

// 지정된 user_version의 SQLite DB를 임시 데이터 폴더에 만든다.
function createDb(dataDir, userVersion) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'cemong.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('CREATE TABLE sample (id TEXT PRIMARY KEY, val TEXT);');
    db.exec("INSERT INTO sample VALUES ('k1', 'keep-me');");
    db.exec(`PRAGMA user_version = ${userVersion};`);
  } finally {
    db.close();
  }
  return dbPath;
}

test('manifest 검사: 빠짐·덜 복사됨·변조됨을 구분하고 정책·연결 파일은 제외한다', async (t) => {
  const tmp = await makeTemp(t);
  const rel = path.join(tmp, 'release');
  createRelease(rel, {
    version: '0.3.1',
    exeContent: '0123456789abcdef',
    extraFiles: {
      'policy.json': '{"defaults":{}}',
      'connections.json': '{"connections":[]}',
      'notes.txt': 'hello-world-1234567890'
    }
  });

  // 1. 정상 통과 + 팀이 policy.json / connections.json을 수정해도 통과
  fs.writeFileSync(path.join(rel, 'policy.json'), '{"defaults":{"pet":{"size":180}}}', 'utf8');
  fs.writeFileSync(path.join(rel, 'connections.json'), '{"connections":[{"id":"a"}]}', 'utf8');
  const ok = await verifyManifest(rel);
  assert.equal(ok.ok, true);
  assert.equal(ok.version, '0.3.1');
  assert.ok(ok.checked >= 5);

  // 2. 빠짐(missing) 구분
  const missingDir = path.join(tmp, 'missing');
  fs.cpSync(rel, missingDir, { recursive: true });
  fs.rmSync(path.join(missingDir, 'notes.txt'));
  const rMissing = await verifyManifest(missingDir);
  assert.equal(rMissing.ok, false);
  assert.deepEqual(rMissing.missing, ['notes.txt']);
  assert.deepEqual(rMissing.incomplete, []);
  assert.deepEqual(rMissing.tampered, []);
  assert.match(rMissing.error, /빠진 파일/);

  // 3. 덜 복사됨(incomplete: 크기 부족) 구분
  const truncDir = path.join(tmp, 'truncated');
  fs.cpSync(rel, truncDir, { recursive: true });
  fs.writeFileSync(path.join(truncDir, 'CEmong.exe'), '0123', 'utf8');
  const rTrunc = await verifyManifest(truncDir);
  assert.equal(rTrunc.ok, false);
  assert.equal(rTrunc.incomplete.length, 1);
  assert.equal(rTrunc.incomplete[0].file, 'CEmong.exe');
  assert.deepEqual(rTrunc.missing, []);
  assert.deepEqual(rTrunc.tampered, []);
  assert.match(rTrunc.error, /덜 복사된 파일/);

  // 4. 변조됨(tampered: 같은 크기 해시 불일치) 구분
  const tamperDir = path.join(tmp, 'tampered');
  fs.cpSync(rel, tamperDir, { recursive: true });
  fs.writeFileSync(path.join(tamperDir, 'CEmong.exe'), 'XXXXXXXXXXXXXXXX', 'utf8');
  const rTamper = await verifyManifest(tamperDir);
  assert.equal(rTamper.ok, false);
  assert.deepEqual(rTamper.tampered, ['CEmong.exe']);
  assert.deepEqual(rTamper.missing, []);
  assert.deepEqual(rTamper.incomplete, []);
  assert.match(rTamper.error, /변조/);
});

test('원자적 설치·업데이트·이전 버전 1개 보관·되돌리기(rollback)가 안전하게 동작한다', async (t) => {
  const tmp = await makeTemp(t);
  const v1 = path.join(tmp, 'rel-v1');
  const v2 = path.join(tmp, 'rel-v2');
  const v3 = path.join(tmp, 'rel-v3');
  const to = path.join(tmp, 'Programs', 'CEmong');
  const prev = `${to}${PREV_SUFFIX}`;
  const dataDir = path.join(tmp, 'AppData', 'CEmong');
  createDb(dataDir, 2);

  createRelease(v1, { version: '0.3.0', dbSchemaVersion: 2, exeContent: 'exe-version-1' });
  createRelease(v2, { version: '0.3.1', dbSchemaVersion: 2, exeContent: 'exe-version-2' });
  createRelease(v3, { version: '0.3.2', dbSchemaVersion: 2, exeContent: 'exe-version-3' });

  // 신규 설치 v1
  const r1 = await installAtomic({ from: v1, to, dataDir });
  assert.equal(r1.ok, true);
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-version-1');
  assert.equal(fs.existsSync(prev), false);

  // 업데이트 v1 -> v2 (이전 버전 v1이 .prev에 보관됨)
  const r2 = await installAtomic({ from: v2, to, dataDir });
  assert.equal(r2.ok, true);
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-version-2');
  assert.equal(fs.readFileSync(path.join(prev, 'CEmong.exe'), 'utf8'), 'exe-version-1');

  // 업데이트 v2 -> v3 (이전 버전은 1개만 보관: v2만 남고 v1 백업은 정리됨)
  const r3 = await installAtomic({ from: v3, to, dataDir });
  assert.equal(r3.ok, true);
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-version-3');
  assert.equal(fs.readFileSync(path.join(prev, 'CEmong.exe'), 'utf8'), 'exe-version-2');
  const siblings = fs.readdirSync(path.dirname(to));
  assert.deepEqual(siblings.sort(), ['CEmong', 'CEmong.prev']);

  // 되돌리기 v3 -> v2
  const rb = await rollbackAtomic({ to, dataDir });
  assert.equal(rb.ok, true);
  assert.equal(rb.version, '0.3.1');
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-version-2');
  assert.equal(fs.existsSync(prev), false);

  // .prev가 없을 때 되돌리기 시 친근한 안내
  const rbAgain = await rollbackAtomic({ to, dataDir });
  assert.equal(rbAgain.ok, false);
  assert.match(rbAgain.error, /이전 버전이 없어/);
});

test('설치 중 어느 단계에서 실패해도 기존 설치 버전이 그대로 유지된다', async (t) => {
  const tmp = await makeTemp(t);
  const v1 = path.join(tmp, 'rel-v1');
  const v2 = path.join(tmp, 'rel-v2');
  const v3 = path.join(tmp, 'rel-v3');
  const to = path.join(tmp, 'Programs', 'CEmong');
  const prev = `${to}${PREV_SUFFIX}`;
  createRelease(v1, { version: '0.3.0', exeContent: 'exe-v1-good' });
  createRelease(v2, { version: '0.3.1', exeContent: 'exe-v2-good' });
  createRelease(v3, { version: '0.3.2', exeContent: 'exe-v3-new!' });

  assert.equal((await installAtomic({ from: v1, to })).ok, true);
  assert.equal((await installAtomic({ from: v2, to })).ok, true);
  // 현재 상태: to = v2, prev = v1

  // 실패 시나리오 1: 복사 도중 예외
  const failCopy = await installAtomic({
    from: v3, to,
    copyDir: async (_src, dst) => {
      await fsp.mkdir(dst, { recursive: true });
      await fsp.writeFile(path.join(dst, 'partial'), 'x');
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    }
  });
  assert.equal(failCopy.ok, false);
  assert.equal(failCopy.stage, 'copy');
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-v2-good');
  assert.equal(fs.readFileSync(path.join(prev, 'CEmong.exe'), 'utf8'), 'exe-v1-good');

  // 실패 시나리오 2: 복사본이 덜 복사됨(staging 무결성 검증 실패)
  const failPartial = await installAtomic({
    from: v3, to,
    copyDir: async (src, dst) => {
      await fsp.cp(src, dst, { recursive: true });
      await fsp.writeFile(path.join(dst, 'CEmong.exe'), 'short', 'utf8');
    }
  });
  assert.equal(failPartial.ok, false);
  assert.equal(failPartial.stage, 'verify_staging');
  assert.match(failPartial.error, /덜 복사/);
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-v2-good');
  assert.equal(fs.readFileSync(path.join(prev, 'CEmong.exe'), 'utf8'), 'exe-v1-good');

  // 실패 시나리오 3: to -> prev 이동 후 staging -> to 이름 바꾸기 실패 → 기존 to와 prev 모두 원복!
  let renameCount = 0;
  const failSwap = await installAtomic({
    from: v3, to,
    renameDir: async (src, dst) => {
      renameCount += 1;
      // 1: prev -> oldPrev, 2: to -> prev, 3: staging -> to (여기서 실패 유도)
      if (renameCount === 3) throw Object.assign(new Error('swap blocked'), { code: 'EIO' });
      await fsp.rename(src, dst);
    }
  });
  assert.equal(failSwap.ok, false);
  assert.equal(failSwap.stage, 'swap');
  assert.equal(failSwap.restored, true);
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-v2-good');
  assert.equal(fs.readFileSync(path.join(prev, 'CEmong.exe'), 'utf8'), 'exe-v1-good');
  assert.deepEqual(fs.readdirSync(path.dirname(to)).sort(), ['CEmong', 'CEmong.prev']);
});

test('데이터 파일 버전이 더 새로우면 데이터는 그대로 두고 알기 쉽게 안내한다', async (t) => {
  const tmp = await makeTemp(t);
  const vOld = path.join(tmp, 'rel-old');
  const vNew = path.join(tmp, 'rel-new');
  const to = path.join(tmp, 'Programs', 'CEmong');
  const dataDir = path.join(tmp, 'AppData', 'CEmong');

  createRelease(vOld, { version: '0.2.0', dbSchemaVersion: 1, exeContent: 'exe-0.2' });
  createRelease(vNew, { version: '0.3.0', dbSchemaVersion: 2, exeContent: 'exe-0.3' });

  // 먼저 vOld 설치 → vNew 업데이트
  assert.equal((await installAtomic({ from: vOld, to })).ok, true);
  assert.equal((await installAtomic({ from: vNew, to })).ok, true);

  // 이제 사용자가 vNew를 써서 cemong.db 스키마 버전이 2가 됨
  const dbPath = createDb(dataDir, 2);
  const beforeBytes = fs.readFileSync(dbPath);

  // vOld(지원 스키마 1)로 되돌리기 시도 → 데이터 손대지 않고 친근하게 중단
  const rb = await rollbackAtomic({ to, dataDir });
  assert.equal(rb.ok, false);
  assert.equal(rb.reason, 'data_newer');
  assert.equal(rb.dbVersion, 2);
  assert.equal(rb.supportedVersion, 1);
  assert.match(rb.error, /더 최신 형식/);
  assert.match(rb.error, /그대로/);

  // DB 파일과 현재 설치 폴더 모두 1바이트도 바뀌지 않음
  assert.deepEqual(fs.readFileSync(dbPath), beforeBytes);
  assert.equal(fs.readFileSync(path.join(to, 'CEmong.exe'), 'utf8'), 'exe-0.3');

  // checkDataCompatibility 직접 호출 확인
  const compat = checkDataCompatibility({ dataDir, targetSchemaVersion: 1 });
  assert.equal(compat.ok, true);
  assert.equal(compat.compatible, false);
});

test('package.js: 서명 후 해시 계산, 서명 실패 시 중단, 개발 키트 목록(eval 선택 포함)을 지킨다', async (t) => {
  const tmp = await makeTemp(t, 'cemong-pkg-');
  const fakeRoot = path.join(tmp, 'repo');
  const fakeRuntime = path.join(tmp, 'runtime');
  fs.mkdirSync(path.join(fakeRuntime, 'locales'), { recursive: true });
  fs.mkdirSync(path.join(fakeRuntime, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(fakeRuntime, 'electron.exe'), 'RAW-EXE-BYTES', 'utf8');
  fs.writeFileSync(path.join(fakeRuntime, 'locales', 'ko.pak'), 'ko', 'utf8');
  fs.writeFileSync(path.join(fakeRuntime, 'locales', 'fr.pak'), 'fr', 'utf8');

  // 최소 가짜 레포 구성
  fs.mkdirSync(path.join(fakeRoot, 'app', 'main', 'store'), { recursive: true });
  fs.mkdirSync(path.join(fakeRoot, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(fakeRoot, 'specs'), { recursive: true });
  fs.cpSync(path.join(__dirname, '../app/assets/characters/sprout'), path.join(fakeRoot, 'app/assets/characters/sprout'), { recursive: true });
  fs.mkdirSync(path.join(fakeRoot, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(fakeRoot, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'package.json'), JSON.stringify({ name: 'cemong', productName: 'CEmong', version: '0.3.9', main: 'app/main/main.js' }));
  fs.writeFileSync(path.join(fakeRoot, 'app', 'main', 'store', 'open.js'), 'const CURRENT_SCHEMA_VERSION = 2;\n');
  fs.writeFileSync(path.join(fakeRoot, 'docs', 'GLM_GUIDE.md'), '# guide');
  fs.writeFileSync(path.join(fakeRoot, 'docs', 'OPENCODE_SETUP.md'), '# setup');
  fs.writeFileSync(path.join(fakeRoot, 'docs', 'PRIVACY.md'), '# privacy');
  fs.writeFileSync(path.join(fakeRoot, 'docs', 'DEPLOY.md'), '# deploy');
  fs.writeFileSync(path.join(fakeRoot, '.gitignore'), 'node_modules/\npolicy.json\n/align/\n/server/data/\n');
  for (const f of [
    'package-lock.json', '.gitattributes', 'policy.example.json', 'connections.example.json', 'connections.fake.json', 'crm.fake.json',
    'README.md', 'landing.cmd', 'ledger.cmd', 'crm.cmd', 'run.cmd', 'demo.cmd', 'test.cmd', 'doctor.cmd', 'fake-corp.cmd',
    'input-check.cmd', 'build.cmd', 'rollback.cmd', 'soak.cmd'
  ]) {
    fs.writeFileSync(path.join(fakeRoot, f), `@rem ${f}\r\n`);
  }
  fs.writeFileSync(path.join(fakeRoot, 'policy.json'), '{"defaults":{}}');
  fs.writeFileSync(path.join(fakeRoot, 'connections.json'), '{"connections":[]}');

  // 1. 서명 명령이 CEmong.exe를 변경하고, manifest 해시가 서명 후 파일과 일치하는지 확인
  const outApp = path.join(tmp, 'dist', 'CEmong');
  const signedOut = buildApp({
    root: fakeRoot,
    runtime: fakeRuntime,
    outDir: outApp,
    signCmd: 'fake-sign {file}',
    runSign: (cmd, opts) => {
      assert.ok(cmd.includes('CEmong.exe'));
      const exe = opts.env.CEMONG_SIGN_FILE;
      fs.appendFileSync(exe, '-SIGNED-CERT');
      return { status: 0 };
    }
  });
  assert.equal(signedOut, outApp);
  assert.ok(fs.existsSync(path.join(outApp, 'resources/app/app/assets/characters/sprout/idle.webp')), '배포본에 캐릭터 그림이 들어 있다');
  assert.equal(fs.existsSync(path.join(outApp, 'locales', 'ko.pak')), true);
  assert.equal(fs.existsSync(path.join(outApp, 'locales', 'fr.pak')), false);
  const manifest = JSON.parse(fs.readFileSync(path.join(outApp, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, '0.3.9');
  assert.equal(manifest.dbSchemaVersion, 2);
  // 팀이 수정하는 policy.json, connections.json은 manifest.files에서 제외되어야 한다.
  assert.equal(Object.hasOwn(manifest.files, 'policy.json'), false);
  assert.equal(Object.hasOwn(manifest.files, 'connections.json'), false);
  assert.equal(Object.hasOwn(manifest.files, 'CEmong.exe'), true);
  // 서명 후 파일로 무결성 검증이 통과해야 한다!
  const verified = await verifyManifest(outApp);
  assert.equal(verified.ok, true);

  // 2. 서명 실패 시 즉시 중단되고 manifest.json이 만들어지지 않아야 한다.
  const failOut = path.join(tmp, 'dist-fail', 'CEmong');
  assert.throws(() => buildApp({
    root: fakeRoot,
    runtime: fakeRuntime,
    outDir: failOut,
    signCmd: 'bad-sign',
    runSign: () => ({ status: 2 })
  }), /서명 명령이 실패/);
  assert.equal(fs.existsSync(path.join(failOut, 'manifest.json')), false);
  assert.equal(fs.existsSync(path.join(path.dirname(failOut), 'latest.json')), false);

  // 3. signExecutable 빈 명령이면 건너뛴다.
  assert.deepEqual(signExecutable(path.join(outApp, 'CEmong.exe'), { signCmd: '' }), { signed: false, skipped: true });

  // 4. DevKit: eval이 없을 때 건너뛰고 rollback.cmd, soak.cmd, docs 전체 포함
  const kit1 = path.join(tmp, 'dist-kit-1');
  buildKit({ root: fakeRoot, runtime: fakeRuntime, outDir: kit1 });
  assert.equal(fs.existsSync(path.join(kit1, 'rollback.cmd')), true);
  const kitManifest = JSON.parse(fs.readFileSync(path.join(kit1, KIT_MANIFEST), 'utf8'));
  for (const file of ['landing.cmd', 'crm.cmd', 'crm.fake.json', 'package-lock.json', '.gitattributes', 'AGENTS.md', 'runtime/electron.exe', 'app/assets/characters/sprout/idle.webp']) assert.ok(kitManifest.files[file], file);
  assert.equal(fs.existsSync(path.join(kit1, 'soak.cmd')), true);
  assert.equal(fs.existsSync(path.join(kit1, 'docs', 'DEPLOY.md')), true);
  assert.equal(fs.existsSync(path.join(kit1, 'eval')), false);
  assert.equal(fs.existsSync(path.join(kit1, 'eval.cmd')), false);

  // 5. DevKit: eval/과 eval.cmd가 있으면 함께 포함
  fs.mkdirSync(path.join(fakeRoot, 'eval'), { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'eval', 'run.js'), '// eval');
  fs.writeFileSync(path.join(fakeRoot, 'eval.cmd'), '@echo off\r\n');
  for (const dir of ['results', path.join('cases', 'local')]) {
    fs.mkdirSync(path.join(fakeRoot, 'eval', dir), { recursive: true });
    fs.writeFileSync(path.join(fakeRoot, 'eval', dir, 'private.json'), '{}');
  }
  for (const file of ['work.cmd', 'work/cards/F01.json', 'work/lib/check.js', 'work/answers/C01.md', 'work/.snapshot/index.json', 'align.cmd', 'align/맞춤표.txt', 'server.cmd', 'server/index.js', 'server/config.json', 'server/data/people.json', '.opencode/agents/worker.md', '.opencode/node_modules/x/y.js']) {
    fs.mkdirSync(path.dirname(path.join(fakeRoot, file)), { recursive: true });
    fs.writeFileSync(path.join(fakeRoot, file), '{}');
  }
  const kit2 = path.join(tmp, 'dist-kit-2');
  buildKit({ root: fakeRoot, runtime: fakeRuntime, outDir: kit2 });
  assert.equal(fs.existsSync(path.join(kit2, 'eval', 'run.js')), true);
  assert.equal(fs.existsSync(path.join(kit2, 'eval.cmd')), true);
  assert.equal(fs.existsSync(path.join(kit2, 'eval', 'results')), false);
  assert.equal(fs.existsSync(path.join(kit2, 'eval', 'cases', 'local')), false);
  for (const file of ['work.cmd', 'work/cards/F01.json', 'work/lib/check.js', 'align.cmd', 'server.cmd', 'server/index.js', '.opencode/agents/worker.md']) assert.ok(fs.existsSync(path.join(kit2, file)), file);
  assert.equal(fs.readFileSync(path.join(kit2, '.gitignore'), 'utf8'), 'node_modules/\n/server/data/\nruntime/\n'); // 팀 설정과 맞춤표는 사내 저장소에서 함께 관리한다
  for (const file of ['work/answers', 'work/.snapshot', 'align', 'server/config.json', 'server/data', '.opencode/node_modules']) assert.ok(!fs.existsSync(path.join(kit2, file)), `${file}에는 개인 답이나 임시 파일이 있어 넣지 않는다`);

  // 5-1. 가벼운 키트: 실행기는 빼고 지문만 남긴다. 나중에 넣은 실행기가 시험한 것과 다르면 착륙 점검이 막는다.
  const slim = buildKit({ root: fakeRoot, runtime: fakeRuntime, outDir: path.join(tmp, 'dist-kit-slim'), slim: true });
  const light = JSON.parse(fs.readFileSync(path.join(slim, KIT_MANIFEST), 'utf8'));
  assert.deepEqual([Object.keys(light.files).filter((f) => f.startsWith('runtime/')), Object.keys(light.later)], [[], ['runtime/electron.exe', 'runtime/locales/ko.pak']]);
  const lookKit = async () => { const { later, missing, changed } = await compareKit(slim); return { later, missing, changed }; };
  assert.deepEqual([fs.existsSync(path.join(slim, 'runtime')), await lookKit()], [false, { later: true, missing: [], changed: [] }]);
  fs.cpSync(fakeRuntime, path.join(slim, 'runtime'), { recursive: true });
  assert.deepEqual(await lookKit(), { later: false, missing: [], changed: [] });
  fs.appendFileSync(path.join(slim, 'runtime/electron.exe'), 'x');
  assert.deepEqual((await lookKit()).changed, ['runtime/electron.exe']);
  // 6. 자기 폴더 되돌리기 스크립트에 UTF-8 코드페이지와 복원 안전장치가 포함된다.
  const script = buildSelfRollbackScript({
    to: 'C:\\Users\\홍길동\\AppData\\Local\\Programs\\CEmong',
    prev: 'C:\\Users\\홍길동\\AppData\\Local\\Programs\\CEmong.prev',
    discard: 'C:\\Users\\홍길동\\AppData\\Local\\Programs\\CEmong.rollback-old',
    pid: 12345,
    exe: 'C:\\Users\\홍길동\\AppData\\Local\\Programs\\CEmong\\CEmong.exe'
  });
  assert.match(script, /chcp 65001/);
  assert.match(script, /move \/Y "%PREV%" "%TARGET%"/);
  assert.match(script, /move \/Y "%OLD%" "%TARGET%"/);
});
