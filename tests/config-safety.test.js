'use strict';
// T-011 후속: 설정 읽기 오류와 JSON 손상 구분, 정책 엄격 검사 회귀 시험. 임시 폴더만 사용한다.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConfig } = require('../app/main/config');
const { createLog } = require('../app/main/log');
const { createDiagnose } = require('../app/main/diagnose');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const quietLog = { warn: () => {}, error: () => {} };
const realRead = (f) => fs.readFileSync(f, 'utf8');

function ebusy() {
  return Object.assign(new Error('파일이 다른 프로세스에 잠겨 있어'), { code: 'EBUSY' });
}

test('설정: 읽기 오류(EBUSY)는 손상으로 오해하지 않고 이번 실행만 기본값으로 쓴다', () => {
  const dir = makeTempDir('cemong-cfg-readerr-');
  const settingsFile = path.join(dir, 'settings.json');
  try {
    fs.writeFileSync(settingsFile, JSON.stringify({ user: { id: 'u-keepme', name: '민수' } }), 'utf8');
    const warns = [];
    let attempts = 0;
    const cfg = createConfig({
      file: settingsFile,
      log: { warn: (...a) => warns.push(a), error: () => {} },
      readFile: () => { attempts += 1; throw ebusy(); },
      readRetries: 2,
      retryDelayMs: 1,
      sleep: () => {}
    });
    assert.equal(attempts, 3); // 처음 1회 + 짧은 재시도 2회

    // 기본값으로만 움직이고 새 사용자 ID는 메모리에서만 만든다.
    assert.equal(cfg.get().user.name, '');
    assert.ok(cfg.get().user.id.startsWith('u'));
    assert.notEqual(cfg.get().user.id, 'u-keepme');
    const st = cfg.status();
    assert.equal(st.settingsNotice.recovered, 'unreadable');
    assert.ok(st.saveBlocked);
    assert.ok(st.settingsNotice.message.includes('EBUSY'));

    // 원본 파일은 절대 건드리지 않는다(사본·백업도 만들지 않는다).
    assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).user.name, '민수');
    assert.equal(fs.existsSync(`${settingsFile}.bak`), false);
    assert.equal(fs.readdirSync(dir).some((n) => n.includes('.broken-')), false);

    // set()은 메모리에만 반영되고 저장은 계속 막혀 있다.
    cfg.set({ user: { name: '새이름' } });
    assert.equal(cfg.get().user.name, '새이름');
    assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).user.name, '민수');
    assert.ok(warns.some((a) => String(a[1]).includes('저장하지 않았어')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('설정: 읽기 재시도 끝에 성공하면 정상적으로 시작한다', () => {
  const dir = makeTempDir('cemong-cfg-retry-');
  const settingsFile = path.join(dir, 'settings.json');
  try {
    fs.writeFileSync(settingsFile, JSON.stringify({ user: { id: 'u-keepme', name: '민수' } }), 'utf8');
    let attempts = 0;
    const cfg = createConfig({
      file: settingsFile,
      log: quietLog,
      readFile: (f) => {
        attempts += 1;
        if (attempts < 3) throw ebusy();
        return realRead(f);
      },
      readRetries: 3,
      retryDelayMs: 1,
      sleep: () => {}
    });
    assert.equal(cfg.get().user.id, 'u-keepme');
    assert.equal(cfg.get().user.name, '민수');
    const st = cfg.status();
    assert.equal(st.settingsNotice, null);
    assert.equal(st.saveBlocked, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('설정: JSON 손상인데 사본 생성이 실패하면 저장하지 않고 원본을 지킨다', () => {
  const dir = makeTempDir('cemong-cfg-brokennocopy-');
  const settingsFile = path.join(dir, 'settings.json');
  try {
    fs.writeFileSync(settingsFile, '{ broken json !!!', 'utf8');
    const realCopy = fs.copyFileSync;
    try {
      fs.copyFileSync = (src, dst) => {
        if (String(dst).includes('.broken-')) throw Object.assign(new Error('copy blocked'), { code: 'EPERM' });
        return realCopy(src, dst);
      };
      const cfg = createConfig({ file: settingsFile, log: quietLog });
      const st = cfg.status();
      assert.equal(st.settingsNotice.recovered, 'defaults');
      assert.ok(st.settingsNotice.message.includes('사본'));
      assert.ok(st.saveBlocked);
      // 깨진 원본을 그대로 지켜야 한다.
      assert.equal(fs.readFileSync(settingsFile, 'utf8'), '{ broken json !!!');
      assert.equal(fs.existsSync(`${settingsFile}.bak`), false);
      cfg.set({ user: { name: 'x' } });
      assert.equal(fs.readFileSync(settingsFile, 'utf8'), '{ broken json !!!');
    } finally {
      fs.copyFileSync = realCopy;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('정책: 형식·열거값·배열 원소가 틀리면 broken과 함께 어떤 항목인지 알려 준다', () => {
  const dir = makeTempDir('cemong-policy-strict-');
  const settingsFile = path.join(dir, 'settings.json');
  const policyFile = path.join(dir, 'policy.json');
  try {
    fs.writeFileSync(policyFile, JSON.stringify({
      defaults: { llm: { temperature: '높게' } },
      locked: {
        computer: { mode: '온' },
        opencode: { allowedProviders: ['corp', 5] },
        proactive: { morning: '9시' }
      }
    }), 'utf8');
    const cfg = createConfig({ file: settingsFile, policyFiles: [policyFile], log: quietLog });
    const pol = cfg.policy();
    assert.equal(pol.broken, true);
    const reason = pol.errors.map((e) => e.reason).join(' ');
    for (const word of ['llm.temperature', 'computer.mode', 'allowedProviders', 'proactive.morning']) {
      assert.ok(reason.includes(word), `이유에 ${word}가 빠졌다`);
    }
    // 깨진 정책 값은 반영하지 않고 기본값을 지키며, fail-closed로 AI도 꺼 둔다.
    assert.equal(cfg.get().computer.mode, 'off');
    assert.equal(cfg.get().llm.temperature, 0.4);
    assert.equal(cfg.get().opencode.model, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('정책: redactPatterns의 잘못된 원소도 broken으로 알린다', () => {
  const dir = makeTempDir('cemong-policy-redact-');
  const settingsFile = path.join(dir, 'settings.json');
  const policyFile = path.join(dir, 'policy.json');
  try {
    fs.writeFileSync(policyFile, JSON.stringify({ redactPatterns: [{ type: '과제코드', pattern: '(' }] }), 'utf8');
    const cfg = createConfig({ file: settingsFile, policyFiles: [policyFile], log: quietLog });
    const pol = cfg.policy();
    assert.equal(pol.broken, true);
    assert.ok(pol.errors[0].reason.includes('redactPatterns'));
    assert.equal(pol.redactPatterns.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('정책: 모르는 항목은 broken으로 막지 않고 경고만 남긴다', () => {
  const dir = makeTempDir('cemong-policy-unknown-');
  const settingsFile = path.join(dir, 'settings.json');
  const policyFile = path.join(dir, 'policy.json');
  try {
    fs.writeFileSync(policyFile, JSON.stringify({
      timezone: 'KST',
      defaults: { llm: { maxContextChars: 8000 } },
      locked: { pet: { dance: 'on' } }
    }), 'utf8');
    const cfg = createConfig({ file: settingsFile, policyFiles: [policyFile], log: quietLog });
    const pol = cfg.policy();
    assert.equal(pol.broken, false);
    assert.equal(pol.warnings.length, 1);
    assert.ok(pol.warnings[0].reason.includes('timezone'));
    assert.ok(pol.warnings[0].reason.includes('pet.dance'));
    // 알려진 항목은 그대로 반영된다.
    assert.equal(cfg.get().llm.maxContextChars, 8000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('정책: 파일이 있는데 읽지 못하면 broken으로 알린다', () => {
  const dir = makeTempDir('cemong-policy-readerr-');
  const settingsFile = path.join(dir, 'settings.json');
  const policyFile = path.join(dir, 'policy.json');
  try {
    fs.writeFileSync(policyFile, JSON.stringify({ locked: { llm: { baseUrl: 'https://llm.example.internal/v1' } } }), 'utf8');
    const cfg = createConfig({
      file: settingsFile,
      policyFiles: [policyFile],
      log: quietLog,
      readFile: (f) => {
        if (path.resolve(f) === path.resolve(policyFile)) {
          throw Object.assign(new Error('권한 없음'), { code: 'EACCES' });
        }
        return realRead(f);
      },
      readRetries: 1,
      retryDelayMs: 1,
      sleep: () => {}
    });
    const pol = cfg.policy();
    assert.equal(pol.broken, true);
    assert.ok(pol.errors[0].reason.includes('읽지 못했어'));
    assert.ok(pol.errors[0].reason.includes('EACCES'));
    assert.equal(pol.loaded.length, 0);
    // fail-closed: 정책이 반영되지 않았으므로 AI도 꺼 둔다.
    assert.equal(cfg.get().llm.baseUrl, '');
    assert.equal(cfg.get().opencode.model, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 진단 하니스: 진단 전체를 돌리되 외부 의존은 가짜로 대체한다.
async function runDiag(config, dir) {
  const log = createLog({ dir: path.join(dir, 'logs'), userProfile: 'C:\\Users\\테스터' });
  const diag = createDiagnose({
    appVersion: '0.2.0',
    dataDir: dir,
    config,
    engine: {
      inspect: async () => ({ ok: true, version: '2.2.7', exe: 'demo' }),
      models: async () => ({ ok: true, items: ['corp/glm-5'] })
    },
    computer: { async status() { return { ok: true }; } },
    log,
    isEncryptionAvailable: () => true,
    userProfile: 'C:\\Users\\테스터',
    statfs: async () => ({ bavail: 10 * 1024 * 1024, bsize: 1024 * 1024 })
  });
  const result = await diag.run();
  return Object.fromEntries(result.items.map((i) => [i.id, i]));
}

test('진단: 설정 읽기 오류로 저장이 멈춰 있으면 그 이유를 상태에 보여 준다', async () => {
  const dir = makeTempDir('cemong-diag-saveblock-');
  const settingsFile = path.join(dir, 'settings.json');
  try {
    fs.writeFileSync(settingsFile, JSON.stringify({ user: { id: 'u-x', name: '민수' } }), 'utf8');
    const config = createConfig({
      file: settingsFile,
      log: quietLog,
      readFile: (f) => {
        if (path.resolve(f) === path.resolve(settingsFile)) throw ebusy();
        return realRead(f);
      },
      readRetries: 1,
      retryDelayMs: 1,
      sleep: () => {}
    });
    assert.ok(config.status().saveBlocked);
    const byId = await runDiag(config, dir);
    assert.equal(byId.config.status, 'warn');
    assert.ok(byId.config.detail.includes('EBUSY'));
    assert.ok(byId.config.detail.includes('저장'));
    assert.ok(byId.config.fix.length > 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('진단: 모르는 정책 항목은 경고로만 보여 준다', async () => {
  const dir = makeTempDir('cemong-diag-unknown-');
  const settingsFile = path.join(dir, 'settings.json');
  const policyFile = path.join(dir, 'policy.json');
  try {
    fs.writeFileSync(policyFile, JSON.stringify({ timezone: 'KST' }), 'utf8');
    const config = createConfig({ file: settingsFile, policyFiles: [policyFile], log: quietLog });
    assert.equal(config.policy().broken, false);
    const byId = await runDiag(config, dir);
    assert.equal(byId.config.status, 'warn');
    assert.ok(byId.config.detail.includes('모르는 항목'));
    assert.ok(byId.config.detail.includes('timezone'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('설정: 저장이 막혀도 이번 설정을 돌려주고 까닭을 알린다', () => {
  const cfg = createConfig({ file: 'settings.json', readOnly: true, readRetries: 0 });
  assert.equal(cfg.set({ pet: { lowPower: true } }).pet.lowPower, true);
  assert.match(cfg.status().saveResult.reason, /읽기 전용/);
});

test('설정: 디스크 쓰기 실패를 알리고, 잠깐 잠겼으면 다시 저장한다', (t) => {
  const dir = makeTempDir('cemong-write-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ user: { id: 'u012' }, pet: { lowPower: false } }));
  const cfg = createConfig({ file, sleep() {} });
  const rename = fs.renameSync;
  let codes = ['ENOSPC', 'EBUSY'];
  t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === file && codes.length) throw Object.assign(new Error('쓰기 실패'), { code: codes.shift() });
    return rename(src, dst);
  });
  assert.equal(cfg.set({ pet: { lowPower: true }, care: { enabled: false } }).care.enabled, false);
  assert.equal(cfg.get().pet.lowPower, true);
  assert.match(cfg.status().saveResult.reason, /ENOSPC/);
  assert.equal(JSON.parse(realRead(file)).pet.lowPower, false);
  cfg.set({ pet: { lowPower: false } });
  assert.deepEqual(cfg.status().saveResult, { ok: true });
  assert.equal(JSON.parse(realRead(file)).care.enabled, false);
  assert.deepEqual(codes, []);
});
