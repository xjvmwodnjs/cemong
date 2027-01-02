'use strict';
// 회사에 아직 아무것도 준비되지 않았을 때 쓰는 것들: 신청서 초안, 포트까지 정해 등록한 로그인, 실행기가 없는 가벼운 키트.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { main } = require('../scripts/align');
const { volume, FORMS } = require('../scripts/align/forms');
const { render, parse, contextOf, FILE } = require('../scripts/align/sheet');
const { MSG, listenOnce } = require('../app/main/integrations/oauth');
const { normalize } = require('../app/main/integrations/schema');

const ROOT = path.resolve(__dirname, '..');
const makeDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-first-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

function makeRoot(t) {
  const root = makeDir(t);
  const said = [];
  const dir = path.join(root, FORMS);
  return {
    root, dir, said,
    fill(raw) { fs.mkdirSync(path.join(root, 'align'), { recursive: true }); fs.writeFileSync(path.join(root, FILE), render(raw)); },
    async run() { said.length = 0; assert.equal(await main(['forms'], { root, say: (x) => said.push(x) }), 0); return fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).map((f) => f.slice(0, -4)); },
    read: (name) => fs.readFileSync(path.join(dir, `${name}.txt`), 'utf8')
  };
}

test('맞춤표가 없어도 신청서를 만들고, 모르는 값은 채울 자리로 남긴다', async (t) => {
  const r = makeRoot(t);
  const names = await r.run();
  assert.deepEqual(names.sort(), ['0 순서와 답 적는 곳', 'API 사용 (메일)', 'API 사용 (위키)', 'OpenCode 불러 쓰기', '공유 폴더나 서버', '반입과 실행', '사내 LLM API', '회사 로그인 앱 등록'].sort());
  for (const name of names.slice(1)) assert.match(r.read(name), /^\uFEFF\[신청서 초안\][\s\S]*신청하는 곳: \(적어요: [\s\S]*여쭙는 것/, name);
  for (const name of names) assert.doesNotMatch(r.read(name), /undefined|null|NaN|\[object/, name);
  assert.match(r.read('OpenCode 불러 쓰기'), /쓸 사람: \(적어요: /);
  assert.match(r.read('반입과 실행'), /Electron 45\.8\.2/);
  assert.match(r.read('회사 로그인 앱 등록'), /공개 클라이언트[\s\S]*PKCE\(S256\)[\s\S]*http:\/\/127\.0\.0\.1:43210\/callback/);
});

test('아는 값은 채우고, 붙일 시스템만 만들고, 이미 답을 받은 신청서는 치운다', async (t) => {
  const r = makeRoot(t);
  await r.run();
  r.fill({
    '사내 AI': { '1분 횟수': '6' }, 팀: { '쓸 사람 수': '120명', '공유 폴더': '\\\\files.example.internal\\team' }, '연결 위키': { 방식: '안 씀' },
    '연결 이슈': { 방식: 'MCP', 주소: 'https://issue.example.internal/mcp', 로그인: '회사 로그인', 권한: 'issue.read', '돌아올 주소': 'http://localhost:43999/callback' },
    '연결 회의실': { '영문 이름': 'room', 주소: 'https://room.example.internal' }, '확인받은 것': { '실행 파일과 데이터 흐름': '보안 담당 2027-01-04' }
  });
  const names = await r.run();
  assert.deepEqual(names.sort(), ['0 순서와 답 적는 곳', 'API 사용 (이슈)', 'API 사용 (회의실)', 'OpenCode 불러 쓰기', '사내 LLM API', '회사 로그인 앱 등록'].sort());
  assert.match(r.read('OpenCode 불러 쓰기'), /쓸 사람: 120명[\s\S]*1분에 약 14번[\s\S]*약 70번[\s\S]*지금 6번/);
  assert.match(r.read('API 사용 (이슈)'), /이미 아는 것[\s\S]*주소: https:\/\/issue\.example\.internal\/mcp[\s\S]*120명이 모두|120명이 모두[\s\S]*이미 아는 것/);
  assert.match(r.read('회사 로그인 앱 등록'), /로그인할 시스템: 이슈[\s\S]*issue\.read/);
  assert.match(r.read('회사 로그인 앱 등록'), /http:\/\/localhost:43999\/callback 하나로/);
  assert.deepEqual(volume(120), { perDay: 6720, average: 14, busy: 70 });
});

test('사람이 고친 신청서는 덮지도 지우지도 않는다', async (t) => {
  const r = makeRoot(t);
  await r.run();
  const mine = '우리가 고친 글';
  for (const name of ['반입과 실행', '사내 LLM API']) fs.writeFileSync(path.join(r.dir, `${name}.txt`), mine);
  r.fill({ '확인받은 것': { '실행 파일과 데이터 흐름': '보안 담당 2027-01-04' } });
  for (let i = 0; i < 2; i += 1) {
    await r.run();
    assert.deepEqual([r.read('반입과 실행'), r.read('사내 LLM API')], [mine, mine]);
    assert.match(r.said.join('\n'), /직접 고친 것은 그대로 뒀어요: 사내 LLM API\.txt/);
  }
  fs.rmSync(path.join(r.dir, '사내 LLM API.txt'));
  await r.run();
  assert.match(r.read('사내 LLM API'), /신청서 초안/);
});

test('돌아올 주소: 내 PC로 오는 주소만 받고, 포트까지 정하면 앱이 그 포트를 쓴다', async (t) => {
  const read = (back) => parse(render({ '연결 이슈': { '돌아올 주소': back } }), contextOf());
  for (const bad of ['https://mail.example.internal/callback', 'http://127.0.0.1:80/callback', 'http://127.0.0.1:99999/callback', 'http://localhost:43210/other', 'http://127.0.0.1.example.internal/callback']) assert.equal(read(bad).problems.length, 1, bad);
  assert.deepEqual(read('http://localhost:43210/callback').values['연결 이슈']['돌아올 주소'], { host: 'localhost', port: 43210, url: 'http://localhost:43210/callback' });
  assert.deepEqual(read('http://127.0.0.1/callback').values['연결 이슈']['돌아올 주소'], { host: '127.0.0.1', port: 0, url: 'http://127.0.0.1/callback' });

  const root = makeDir(t);
  fs.mkdirSync(path.join(root, 'align'));
  fs.writeFileSync(path.join(root, FILE), render({ '연결 이슈': { 방식: 'MCP', 주소: 'https://issue.example.internal/mcp', 로그인: '회사 로그인', '앱 번호': 'app-1', 권한: 'issue.read', '돌아올 주소': 'http://localhost:43210/callback' } }));
  assert.equal(await main(['apply'], { root, say: () => {} }), 0);
  const { auth } = JSON.parse(fs.readFileSync(path.join(root, 'connections.json'), 'utf8')).mcp[0];
  assert.deepEqual([auth.redirectHost, auth.redirectPort], ['localhost', 43210]);
  for (const redirectPort of [80, 70000, '43210', 1.5]) assert.throws(() => normalize({ id: 'x', url: 'https://issue.example.internal/mcp', auth: { type: 'oauth', redirectPort } }, 'mcp', 'team', '', false), /redirectPort/);
});

test('정한 포트를 다른 프로그램이 쓰고 있으면 까닭을 말하고, 비면 그 포트로 받는다', async () => {
  const other = net.createServer();
  await new Promise((done) => { other.listen(0, '127.0.0.1', done); });
  const { port } = other.address();
  await assert.rejects(listenOnce({ state: 's', issuer: 'https://login.example.internal', redirectPort: port }), { message: MSG.portBusy });
  await new Promise((done) => { other.close(done); });
  const listener = await listenOnce({ state: 's', issuer: 'https://login.example.internal', redirectHost: 'localhost', redirectPort: port });
  assert.equal(listener.redirectUri, `http://localhost:${port}/callback`);
  listener.close();
});

test('실행기가 없으면 PC의 Node로 돌리고, 그것도 안 되면 할 일을 보여 준다', { skip: process.platform !== 'win32' }, (t) => {
  const root = makeDir(t);
  for (const d of ['scripts', 'docs', 'node', 'old']) fs.mkdirSync(path.join(root, d));
  for (const f of ['scripts/runtime.cmd', 'docs/RUNTIME.txt']) fs.copyFileSync(path.join(ROOT, f), path.join(root, f));
  fs.writeFileSync(path.join(root, 'look.cmd'), '@echo off\r\ncd /d "%~dp0"\r\ncall scripts\\runtime.cmd %1 || exit /b 3\r\necho "E=%E%"\r\n');
  const system = path.join(process.env.SystemRoot, 'System32');
  const look = (kind, dir) => spawnSync('cmd.exe', ['/d', '/c', 'look.cmd', kind], { cwd: root, encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: [...(dir ? [path.join(root, dir)] : []), system].join(';'), CEMONG_NO_PAUSE: '1' } });
  const none = look('tool');
  assert.deepEqual([none.status, /실행기\(runtime 폴더\)가 없어요/.test(none.stdout)], [3, true]);
  // 버전 묻기에 맞는 답(0)과 틀린 답(1)을 돌려주는 프로그램으로 새 Node와 옛 Node를 흉내 낸다.
  fs.copyFileSync(path.join(system, 'where.exe'), path.join(root, 'old', 'node.exe'));
  assert.equal(look('tool', 'old').status, 3);
  if (!process.versions.electron) {
    fs.copyFileSync(process.execPath, path.join(root, 'node', 'node.exe'));
    assert.match(look('tool', 'node').stdout, /E=.*node\\node\.exe/);
    assert.equal(look('app', 'node').status, 3);
  }
  fs.mkdirSync(path.join(root, 'runtime'));
  fs.writeFileSync(path.join(root, 'runtime', 'electron.exe'), '');
  for (const kind of ['tool', 'app']) assert.match(look(kind).stdout, /E=.*runtime\\electron\.exe/);
});

test('실행기 안내의 버전이 지금 쓰는 버전과 같고, 모든 실행 파일이 같은 방법으로 실행기를 찾는다', () => {
  const { devDependencies } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(fs.readFileSync(path.join(ROOT, 'docs', 'RUNTIME.txt'), 'utf8').includes(`electron-v${devDependencies.electron}-win32-x64.zip`));
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.cmd'))) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /^call scripts\\runtime\.cmd (?:tool|app) \|\| exit \/b 3\r$/m, f);
});
