'use strict';
// 두뇌를 미리 데우는 일: 첫 질문이 기다리지 않게 하되 AI는 부르지 않고, 안 되는 버전에서도 그대로 돌아가야 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { createServerTransport } = require('../app/main/opencode/server');
const { versionOf } = require('../app/main/opencode/locate');

async function fakeServer(t, location) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!req.headers.authorization) { res.writeHead(401); res.end(); return; }
    seen.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/api/event') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {"type":"server.connected"}\n\n'); return; }
    if (url.pathname === '/api/location') { location(req, res, url); return; }
    res.writeHead(500); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 1, exitCode: null });
    setImmediate(() => child.stdout.emit('data', `listening on http://127.0.0.1:${server.address().port}`));
    return child;
  };
  const transport = createServerTransport({ exe: 'opencode.exe', env: {}, cwd: 'C:\\작업 폴더', model: 'corp/glm', spawn, kill() {} });
  t.after(() => transport.close());
  return { transport, seen };
}

test('켜지면 작업 폴더를 한 번 물어 미리 데우고, 그 답을 기다리지 않는다', async (t) => {
  let asked = null;
  let held = null;
  const s = await fakeServer(t, (_req, res, url) => { asked = url.searchParams.get('location[directory]'); held = res; });
  await s.transport.start();
  assert.equal(s.transport.alive(), true, '데우는 중에도 이미 쓸 수 있다');
  for (let i = 0; i < 100 && !held; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked, 'C:\\작업 폴더');
  assert.deepEqual(s.seen, ['GET /api/event', 'GET /api/location'], '읽는 요청뿐이다. 대화를 만들거나 AI를 부르지 않는다');
});

test('데우는 주소가 없거나 오류를 내는 버전도 그대로 쓴다', async (t) => {
  const s = await fakeServer(t, (_req, res) => { res.writeHead(404); res.end('no'); });
  await s.transport.start();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(s.transport.alive(), true);
});

test('버전은 실행 파일이 바뀌었을 때만 다시 묻는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const exe = path.join(dir, 'opencode.exe');
  fs.writeFileSync(exe, 'v1');
  let [calls, out] = [0, ''];
  const run = async () => { calls += 1; return { code: 0, out }; };
  assert.equal(await versionOf(exe, run), null);
  out = 'opencode v2.3.2';
  assert.equal((await versionOf(exe, run)).text, '2.3.2', '못 알아낸 것은 기억하지 않는다');
  await versionOf(exe, run);
  assert.equal(calls, 2);
  fs.writeFileSync(exe, 'v2 새 파일');
  out = '2.4.0';
  assert.equal((await versionOf(exe, run)).text, '2.4.0');
  assert.equal(calls, 3);
});

test('답을 다 하고도 정리하느라 켜져 있는 명령은 기다리지 않는다. 줄 가운데서 쉬는 것은 끝까지 기다린다', async () => {
  const { exec } = require('../app/main/opencode/locate');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const slow = "process.stdout.write('corp/a\\ncorp/b\\n'); setTimeout(() => {}, 4000);";
  const from = performance.now();
  assert.deepEqual(await exec(process.execPath, ['-e', slow], { env, quietMs: 150 }), { code: 0, out: 'corp/a\ncorp/b\n' });
  assert.ok(performance.now() - from < 3500);
  const broken = "process.stdout.write('corp/a\\ncor'); setTimeout(() => process.stdout.write('p/b\\n'), 700);";
  assert.equal((await exec(process.execPath, ['-e', broken], { env, quietMs: 150 })).out, 'corp/a\ncorp/b\n');
});

test('암호 확인은 제한 시간 안에 끝내고 다른 주소로 따라가지 않는다', async () => {
  for (const timeout of [true, false]) {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    const killed = [];
    const transport = createServerTransport({
      exe: 'x', cwd: '.', startMs: 20, kill: (p) => killed.push(p),
      spawn() { setImmediate(() => child.stdout.emit('data', 'http://127.0.0.1:1234')); return child; },
      async fetch(url, options) {
        assert.match(url, /\/api\/session$/);
        assert.equal(options?.redirect, 'error');
        if (!timeout) throw new Error('redirect');
        const keep = setTimeout(() => {}, 1000);
        try { await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })); }
        finally { clearTimeout(keep); }
      }
    });
    await assert.rejects(transport.start(), timeout ? { name: 'TimeoutError' } : /redirect/);
    assert.deepEqual(killed, [child]);
  }
});
