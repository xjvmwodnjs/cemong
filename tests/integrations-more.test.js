'use strict';
// 사내 연결을 넓힌 것: 갑자기 죽은 MCP가 남긴 프로그램, OpenCode에서 가져오기의 빈틈
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawn } = require('node:child_process');
const { createMcpClient } = require('../app/main/integrations/mcpClient');
const { allGone } = require('../app/main/integrations/transport');
const { reapOrphans } = require('../app/main/integrations/orphans');
const { fromOpencode } = require('../app/main/integrations/fromOpencode');

const fixture = path.join(__dirname, 'fixtures', 'integration-stdio.js');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const poll = async (ok, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end && !ok()) await new Promise((r) => setTimeout(r, 100)); return ok(); };

test('MCP가 갑자기 죽으면 그것이 띄운 프로그램만 끈다', { timeout: 60000, skip: process.platform !== 'win32' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-orphan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => other.kill());
  const file = path.join(dir, 'pids.json');
  const client = createMcpClient({ entry: { command: process.execPath, args: [fixture, 'grandchild', file] } });
  t.after(() => client.close());
  await client.list();
  const { parent, grandchild } = JSON.parse(fs.readFileSync(file, 'utf8'));
  process.kill(parent); // 부모만 강제로 끈다
  assert.equal(await poll(() => !alive(parent)), true);
  assert.equal(await poll(() => !alive(grandchild)), true, '남은 프로그램을 꺼야 한다');
  await allGone();
  assert.equal(alive(other.pid), true, '우리가 띄우지 않은 것은 그대로 둔다');
});

test('같은 번호라도 그 부모가 살아 있던 때에 태어나지 않았으면 끄지 않는다', { timeout: 60000, skip: process.platform !== 'win32' }, async (t) => {
  const mine = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => mine.kill());
  await new Promise((r) => mine.once('spawn', r));
  const now = Date.now();
  assert.equal(await reapOrphans({ pid: process.pid, from: now - 7200000, to: now - 3600000 }), 0);
  assert.equal(alive(mine.pid), true);
});

test('이상한 번호나 막힌 PowerShell에서는 아무것도 끄지 않는다', async () => {
  const calls = [];
  const spawnProcess = (exe, args) => { calls.push([exe, args]); throw new Error('막힘'); };
  for (const pid of ['1; calc', 0, 4, NaN, undefined]) assert.equal(await reapOrphans({ pid, from: 1, to: 2 }, { spawnProcess, platform: 'win32' }), 0);
  assert.equal(calls.length, 0);
  assert.equal(await reapOrphans({ pid: 5000, from: 1, to: 2 }, { spawnProcess, platform: 'win32' }), 0);
  assert.equal(calls.length, 1);
});

test('OpenCode에서 가져올 때 평범한 이름에 든 키도 값은 버린다', () => {
  const key = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
  const r = fromOpencode({ mcp: {
    a: { type: 'remote', url: 'https://a.example.internal/mcp', headers: { 'X-Team': key, 'X-Client': 'team' } },
    b: { type: 'remote', url: `https://b.example.internal/mcp?key=${key}` },
    c: { type: 'local', command: ['C:\\t\\s.exe', key] },
    d: { type: 'local', command: ['npx', 'some-server'] },
    A: { type: 'remote', url: 'https://a2.example.internal/mcp' },
    위키: { type: 'remote', url: 'https://w.example.internal/mcp' },
    e: { type: 'remote', url: 'https://e.example.internal/mcp', oauth: { clientId: 'team-client' } }
  } });
  assert.ok(!JSON.stringify(r).includes(key));
  assert.deepEqual(r.mcp.map((m) => m.id), ['a', 'e']);
  assert.deepEqual(r.mcp[0].secretHeaders, ['X-Team']);
  assert.deepEqual(r.mcp[1].auth, { type: 'oauth', clientId: 'team-client' });
  assert.deepEqual(r.skipped.map((s) => s.id), ['b', 'c', 'd', 'a', '위키']);
});
