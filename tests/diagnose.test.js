'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfig } = require('../app/main/config');
const { createLog } = require('../app/main/log');
const { createDiagnose, writeDoctorReport, doctorExitCode } = require('../app/main/diagnose');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('자가 진단: AI를 부르지 않고 모든 점검을 실행하며 실제 DB를 건드리지 않는다', async () => {
  const dir = makeTempDir('cemong-diag-ok-');
  const teamDir = path.join(dir, 'team');
  fs.mkdirSync(teamDir, { recursive: true });
  const dbPath = path.join(dir, 'cemong.db');
  fs.writeFileSync(dbPath, 'untouched-marker', 'utf8');

  try {
    const config = createConfig({ file: path.join(dir, 'settings.json') });
    config.set({
      opencode: { model: 'corp/glm-5', allowedProviders: ['corp'] },
      team: { dir: teamDir },
      capabilities: { window: false, computer: false },
      computer: { mode: 'off' }
    });
    const log = createLog({ dir: path.join(dir, 'logs'), userProfile: 'C:\\Users\\테스터' });

    let inspectCalls = 0;
    let modelsCalls = 0;
    const engine = {
      async inspect() { inspectCalls += 1; return { ok: true, version: '2.2.7', exe: 'C:\\Users\\테스터\\bin\\opencode.exe' }; },
      async models() { modelsCalls += 1; return { ok: true, items: ['corp/glm-5', 'corp/other'] }; },
      run() { throw new Error('진단 중 AI를 부르면 안 된다'); },
      chat() { throw new Error('진단 중 AI를 부르면 안 된다'); },
      test() { throw new Error('진단 중 AI를 부르면 안 된다'); }
    };
    const computer = {
      async status() { throw new Error('PC 기능이 꺼져 있으면 PowerShell 도우미를 실행하면 안 된다'); }
    };

    const diag = createDiagnose({
      appVersion: '0.2.0',
      electronVersion: '45.8.2',
      dataDir: dir,
      config,
      engine,
      computer,
      connections: undefined,
      log,
      isEncryptionAvailable: () => true,
      drive: Promise.resolve({ status: 'warn', detail: 'Windows 드라이브 암호화가 꺼져 있어.', fix: 'IT 담당에게 드라이브 암호화를 켜 달라고 하세요.' }),
      userProfile: 'C:\\Users\\테스터'
    });

    const result = await diag.run();
    assert.equal(result.ok, true);
    assert.equal(inspectCalls, 1);
    assert.equal(modelsCalls, 1);
    assert.equal(result.items.length, 18);
    assert.equal(result.items.some((i) => i.status === 'fail'), false);

    const byId = Object.fromEntries(result.items.map((i) => [i.id, i]));
    assert.equal(byId.app.status, 'ok');
    assert.equal(byId.data_dir.status, 'ok');
    assert.equal(byId.config.status, 'ok');
    assert.equal(byId.packs.status, 'ok');
    assert.match(byId.packs.detail, /ce/);
    assert.equal(byId.opencode_bin.status, 'ok');
    assert.equal(byId.model.status, 'ok');
    assert.equal(byId.opencode_models.status, 'ok');
    assert.equal(byId.tool_server.status, 'ok');
    assert.equal(byId.team_folder.status, 'ok');
    assert.equal(byId.peers.status, 'skip');
    assert.equal(byId.powershell.status, 'skip');
    assert.equal(byId.safe_storage.status, 'ok');
    assert.match(byId.drive_encryption.fix, /IT 담당에게 드라이브 암호화/);
    assert.equal(byId.privacy.status, 'ok');
    assert.equal(byId.connections.status, 'skip');
    assert.equal(byId.last_error.status, 'ok');

    // 공유용 보고서에 사용자 폴더 원문이 노출되지 않는다.
    assert.ok(!result.text.includes('테스터'));
    assert.match(result.text, /…\\opencode\.exe/);
    assert.ok(!byId.opencode_bin.detail.includes('테스터'));

    // 실제 DB 파일은 전혀 건드리지 않았고, 팀 폴더에 임시 파일도 남지 않았다.
    assert.equal(fs.readFileSync(dbPath, 'utf8'), 'untouched-marker');
    const ownDir = path.join(teamDir, 'issues', config.get().user.id);
    assert.deepEqual(fs.readdirSync(ownDir), []);

    config.set({ packs: { enabled: ['missing-pack'] } });
    const withMissing = (await diag.run()).items.find((item) => item.id === 'packs');
    assert.equal(withMissing.status, 'warn');
    assert.match(withMissing.detail, /missing-pack/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('자가 진단: 타임아웃·예외·깨진 정책·연결 오류·최근 로그·PowerShell 점검을 안전하게 처리한다', async () => {
  const dir = makeTempDir('cemong-diag-fail-');
  const policyFile = path.join(dir, 'policy.json');
  fs.writeFileSync(policyFile, '{ invalid json', 'utf8');

  try {
    const config = createConfig({ file: path.join(dir, 'settings.json'), policyFiles: [policyFile] });
    config.set({ capabilities: { window: true }, computer: { mode: 'guide' } });
    const log = createLog({ dir: path.join(dir, 'logs'), userProfile: 'C:\\Users\\alice' });
    log.error('[ipc]', '테스트 오류 https://api.example.internal/v1?key=secret123 user@test.com');

    let psChecked = 0;
    const diag = createDiagnose({
      appVersion: '0.2.0',
      dataDir: dir,
      config,
      engine: {
        // 응답하지 않는 inspect는 개별 제한 시간에서 끊기고 나머지 점검은 계속 돈다.
        inspect: () => new Promise(() => {}),
        models: () => Promise.resolve({ ok: true, items: [] })
      },
      computer: {
        async status() { psChecked += 1; return { ok: true }; }
      },
      connections: {
        async list() {
          return {
            ok: true,
            items: [{ id: 'wiki', label: '사내 위키', enabled: true, status: 'error', needsSecret: false, hasSecret: false }],
            errors: []
          };
        }
      },
      log,
      isEncryptionAvailable: () => false,
      probeToolServer: async () => { throw new Error('blocked'); },
      statfs: async () => ({ bavail: 10, bsize: 1024 * 1024 }), // 10MB 여유 -> fail
      userProfile: 'C:\\Users\\alice',
      timeouts: { opencode: 60, toolServer: 200 }
    });

    const result = await diag.run();
    assert.equal(result.ok, true);
    assert.equal(psChecked, 1);

    const byId = Object.fromEntries(result.items.map((i) => [i.id, i]));
    assert.equal(byId.data_dir.status, 'fail');
    assert.equal(byId.config.status, 'fail');
    assert.equal(byId.opencode_bin.status, 'fail');
    assert.ok(byId.opencode_bin.detail.includes('시간'));
    assert.equal(byId.model.status, 'fail');
    assert.equal(byId.opencode_models.status, 'skip');
    assert.equal(byId.tool_server.status, 'fail');
    assert.equal(byId.powershell.status, 'ok');
    assert.equal(byId.safe_storage.status, 'warn');
    assert.equal(byId.connections.status, 'fail');
    assert.equal(byId.last_error.status, 'warn');

    // 모든 fail/warn 항목에 구체적인 한 문장 fix가 있다.
    for (const item of result.items) {
      if (item.status === 'fail' || item.status === 'warn') {
        assert.ok(item.fix.length > 5, `${item.id} fix가 비어 있음`);
      }
    }

    // 보고서에 비밀값/내부 주소/이메일/사용자 폴더가 새지 않는다.
    assert.ok(!result.text.includes('secret123'));
    assert.ok(!result.text.includes('api.example.internal'));
    assert.ok(!result.text.includes('user@test.com'));
    assert.ok(!result.text.includes('alice'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('doctor 종료 코드: 실패 항목이 없어도 보고서를 못 저장했으면 1이다', () => {
  const okItems = [{ status: 'ok' }, { status: 'warn' }];
  assert.equal(doctorExitCode({ items: okItems, saved: { ok: true } }), 0);
  assert.equal(doctorExitCode({ items: okItems, saved: { ok: false } }), 1);
  assert.equal(doctorExitCode({ items: [{ status: 'fail' }], saved: { ok: true } }), 1);
  assert.equal(doctorExitCode({ items: [], saved: { ok: true } }), 0);
  assert.equal(doctorExitCode({ items: undefined, saved: undefined }), 1);
});

test('doctor 보고서 저장: 지정 폴더가 쓰기 불가면 사용자 데이터 폴더로 대체 저장한다', () => {
  const dir = makeTempDir('cemong-report-');
  try {
    const preferred = path.join(dir, 'ok-dir');
    const fallback = path.join(dir, 'user-data');
    const r1 = writeDoctorReport({ text: '보고서 1', preferredDir: preferred, fallbackDir: fallback });
    assert.equal(r1.ok, true);
    assert.equal(r1.fallback, false);
    assert.equal(fs.readFileSync(path.join(preferred, 'doctor-report.txt'), 'utf8').trim(), '보고서 1');

    // 파일 경로를 preferredDir로 주어 쓰기 불가 상황을 만든다.
    const notADir = path.join(dir, 'readonly-blocker');
    fs.writeFileSync(notADir, 'x');
    const r2 = writeDoctorReport({ text: '보고서 2', preferredDir: notADir, fallbackDir: fallback });
    assert.equal(r2.ok, true);
    assert.equal(r2.fallback, true);
    assert.equal(fs.readFileSync(path.join(fallback, 'doctor-report.txt'), 'utf8').trim(), '보고서 2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
