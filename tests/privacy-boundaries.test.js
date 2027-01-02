'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tell, pageAt } = require('../app/main/web/say');
const { createTrace } = require('../app/main/trace');
const { createFiles } = require('../app/main/web/files');
const { aliasOf } = require('../app/main/team/alias');
const { maskText } = require('../app/main/log');
const { createEntry } = require('../app/main/entry');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-privacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('사적인 웹 페이지는 주소의 호스트와 정해진 문장만 보낸다', () => {
  const page = { title: '급여명세서: 숨길 글', url: 'https://portal.example.internal/private', lines: ['본문'], said: [{ kind: 'alert', text: '알림 원문' }] };
  assert.equal(tell(page, { word: '찾는 말' }), '사적인 내용이라 읽지 않았다.');
  assert.equal(pageAt(page), 'portal.example.internal');
  assert.doesNotMatch(tell({ ...page, title: '업무', lines: ['공개'] }, { before: page }), /사라진 줄|사적인 내용/);
});

test('전용 프로필은 지정한 흔적만 지우고 Preferences 값을 합친다', async (t) => {
  const { prepareProfile, scrubProfile } = require('../app/main/web/profile');
  const dir = temp(t);
  const profile = path.join(dir, 'edge');
  const def = path.join(profile, 'Default');
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(def, { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'CacheStorage'), '그대로');
  fs.symlinkSync(outside, path.join(def, 'Service Worker'), 'junction');
  for (const name of ['History-journal', 'Cookies', 'Code Cache', 'Bookmarks']) fs.writeFileSync(path.join(def, name), '');
  const prefs = path.join(def, 'Preferences');
  fs.writeFileSync(prefs, JSON.stringify({ profile: { other: 1 }, autofill: { other: true } }));
  await prepareProfile(profile);
  assert.deepEqual(JSON.parse(fs.readFileSync(prefs)), {
    profile: { other: 1, password_manager_enabled: false },
    autofill: { other: true, profile_enabled: false, credit_card_enabled: false },
    credentials_enable_service: false
  });
  assert.ok(!fs.existsSync(path.join(def, 'History-journal')));
  for (const name of ['Cookies', 'Code Cache', 'Bookmarks']) assert.ok(fs.existsSync(path.join(def, name)));
  assert.equal(fs.readFileSync(path.join(outside, 'CacheStorage'), 'utf8'), '그대로');
  fs.writeFileSync(path.join(def, 'Login Data'), '');
  await scrubProfile(profile);
  assert.ok(!fs.existsSync(path.join(def, 'Login Data')));
});

test('사적인 다운로드는 원본을 다운로드 폴더에 두고 조각만 치운다', async (t) => {
  const dir = temp(t);
  const downloads = path.join(dir, 'downloads');
  const notes = [];
  const files = createFiles({ dir, downloads, addFile: async () => ({ ok: false, private: true }), onPrivate: () => notes.push(true) });
  const box = files.box();
  fs.writeFileSync(path.join(box, 'sample'), '자료');
  const list = [];
  files.begin(list, { guid: 'sample', suggestedFilename: 'sample.txt' });
  await files.progress(list, { guid: 'sample', state: 'completed' });
  assert.equal(list[0].state, 'private');
  assert.deepEqual(notes, [true]);
  fs.writeFileSync(path.join(box, 'unfinished'), '');
  files.clear();
  assert.ok(!fs.existsSync(box));
  assert.equal(fs.readFileSync(path.join(downloads, 'sample.txt'), 'utf8'), '자료');
});

test('들어가기 한마디를 가린 다음 200자로 자른다', async () => {
  const calls = [];
  const entry = createEntry({
    kv: { get() {}, set() {} },
    integrations: { ledger: { door: () => ({}), call: async (_, p) => { calls.push(p); return { on: false }; } } },
    mask: (word) => word.replace('숨길 말', '[가림]')
  });
  await entry.ask('숨길 말' + '가'.repeat(210));
  assert.equal(calls[0].text, '[가림]' + '가'.repeat(196));
});

test('흔한 낱말 별명은 허용하고 소문자 로마자 이름은 막는다', () => {
  const alias = (name) => aliasOf({ user: {}, team: { alias: name } });
  assert.equal(alias('blue whale'), 'blue whale');
  assert.equal(alias('haesol moon'), '팀원 0000');
});

test('로그와 진단에 드라이브나 공유 경로의 폴더 이름이 남지 않는다', () => {
  const msg = String.raw`EACCES 'D:\가상계정\개인 과제\a.xlsx' "\\example.invalid\share\private folder\b.txt" C:\Windows\System32\sample.exe`;
  assert.equal(maskText(msg), String.raw`EACCES '…\a.xlsx' "…\b.txt" C:\Windows\System32\sample.exe`);
});

test('흔적을 지우고 나면 종료 때 빈 파일이 다시 생기지 않는다', (t) => {
  const dir = temp(t);
  const trace = createTrace({ dir });
  trace.note('test');
  trace.flush();
  trace.clear();
  trace.flush();
  assert.ok(!fs.existsSync(path.join(dir, 'trace.jsonl')));
});

test('드라이브 암호화 상태는 한 번만 읽고 모르는 값과 실패를 구분 없이 안내한다', async () => {
  const { driveCheck } = require('../app/main/drive-check');
  for (const [value, status] of [['1', 'ok'], ['3', 'ok'], ['5', 'ok'], ['2', 'warn'], ['7', 'warn'], [null, 'warn']]) {
    let calls = 0;
    const check = driveCheck({ platform: 'win32', read: async () => { calls++; if (value === null) throw Error(); return value; } });
    const result = await check;
    assert.equal(result.status, status);
    assert.equal(Boolean(result.fix), value === '2');
    assert.equal(await check, result);
    assert.equal(calls, 1);
  }
});

test('브라우저가 닫겠다고 답한 뒤에도 프로세스와 관이 끝날 때까지 기다린다', async (t) => {
  const { openBrowser } = require('../app/main/web/browser');
  const dir = path.join(temp(t), 'edge');
  const history = path.join(dir, 'Default', 'History');
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.stdio = [null, null, null, new PassThrough(), new PassThrough()];
  child.stdio[3].on('data', (chunk) => {
    const { id } = JSON.parse(String(chunk).slice(0, -1));
    child.stdio[4].write(JSON.stringify({ id, result: {} }) + '\0');
  });
  const host = await openBrowser({ dir, kind: 'edge', exe: 'fake', spawn: (_exe, args) => {
    assert.ok(args.includes('--disable-breakpad'));
    return child;
  } });
  fs.writeFileSync(history, '열려 있는 동안 쓴 기록');
  const closing = host.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(fs.existsSync(history));
  child.exitCode = 0;
  child.emit('exit', 0);
  child.emit('close', 0);
  await closing;
  assert.ok(!fs.existsSync(history));
});

test('전체 삭제 명세와 파일 정리 목록이 일치한다', () => {
  const spec = require('../specs/storage.json');
  const { REMOVALS } = require('../app/main/wipe');
  assert.deepEqual(Object.keys(REMOVALS).sort(), spec.personal.entries.filter((e) => e.wipe === 'remove').map((e) => e.path).sort());
});

test('전체 삭제는 설정의 이름을 비우고 파일을 지우며 막힌 항목을 화면에 알린다', async (t) => {
  const { createWipe } = require('../app/main/wipe');
  const { createConfig } = require('../app/main/config');
  const dir = temp(t);
  const file = path.join(dir, 'settings.json');
  const config = createConfig({ file });
  config.set({ user: { name: '가상 이름' } });
  for (const name of ['trace.jsonl', 'doctor-report.txt', 'settings.json.tmp']) fs.writeFileSync(path.join(dir, name), '자료');
  fs.mkdirSync(path.join(dir, 'web'));
  fs.mkdirSync(path.join(dir, 'logs'));
  const noop = () => {};
  const wipe = createWipe({
    dir, config, entry: { forgetName: noop },
    agent: { stop: noop, forgetAll: noop }, gate: { clearSession: noop }, folder: { close: noop },
    papers: { wipe: noop }, store: { wipe: noop }, peers: { wipe: noop }, cozy: { wipe: noop },
    vault: { clear: noop }, learned: { reset: noop }, ledger: { wipe: noop }, bubble: { reset: noop },
    reset: noop, web: { wipe: () => { throw Error('EBUSY'); } }, secrets: { clearAll: noop }, integrations: { wipe: noop },
    teamService: { team: { drop: noop } }, knowledge: { drop: noop }, opened: { cleanArtifacts: noop },
    log: { clearAll: noop }, bus: { emit: noop }
  });
  const r = await wipe();
  assert.equal(r.ok, false);
  assert.match(r.error, /웹 프로필/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['settings.json', 'web']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).user.name, '');
});

test('전체 삭제는 답하지 않는 곳에서 멈추지 않고, 나머지를 지운 뒤 무엇이 남았는지 알린다', async (t) => {
  const { createWipe } = require('../app/main/wipe'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-wipe-slow-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'doctor-report.txt'), '지어낸 보고서');
  const did = []; const part = (name) => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => { did.push(`${name}.${String(key)}`); }) });
  const parts = Object.fromEntries('entry agent gate folder papers store peers cozy vault learned ledger bubble web secrets integrations knowledge opened config log bus'.split(' ').map((n) => [n, part(n)]));
  const wipe = createWipe({ dir, reset() {}, ...parts, teamService: { team: part('team') }, agent: { stop() {}, forgetAll: () => new Promise(() => {}) }, longest: 50 });
  const r = await wipe();
  assert.equal(r.ok, false); assert.match(r.error, /OpenCode 대화 기록/); assert.ok(did.includes('store.wipe') && did.includes('log.clearAll')); assert.equal(fs.existsSync(path.join(dir, 'doctor-report.txt')), false);
});
