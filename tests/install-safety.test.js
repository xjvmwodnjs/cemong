'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { installAtomic, checkDataCompatibility, buildSelfRollbackScript } = require('../app/main/install');

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-install-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('업데이트해도 새 배포본에 없는 팀 정책·연결 파일은 이어 쓰고, 있으면 새것을 쓴다', async (t) => {
  const d = temp(t); const from = path.join(d, 'from'); const to = path.join(d, 'to');
  fs.mkdirSync(from); fs.mkdirSync(to);
  fs.writeFileSync(path.join(from, 'connections.json'), 'new');
  fs.writeFileSync(path.join(to, 'connections.json'), 'old');
  fs.writeFileSync(path.join(to, 'policy.json'), '{"locked":{}}');
  const r = await installAtomic({ from, to, requireManifest: false });
  assert.equal(r.ok, true, r.error);
  assert.equal(fs.readFileSync(path.join(to, 'policy.json'), 'utf8'), '{"locked":{}}');
  assert.equal(fs.readFileSync(path.join(to, 'connections.json'), 'utf8'), 'new');
});

test('손상된 데이터는 업데이트를 막지 않고, 머리글이 더 새 버전이면 막는다', (t) => {
  const d = temp(t); const file = path.join(d, 'cemong.db');
  fs.writeFileSync(file, 'not a database'.repeat(50));
  assert.equal(checkDataCompatibility({ dataDir: d, targetSchemaVersion: 2 }).compatible, true);
  fs.rmSync(file);
  const db = new DatabaseSync(file); db.exec('CREATE TABLE a(b); PRAGMA user_version=9;'); db.close();
  const raw = fs.readFileSync(file); raw.fill(255, 100, raw.length); fs.writeFileSync(file, raw);
  assert.equal(checkDataCompatibility({ dataDir: d, targetSchemaVersion: 2 }).compatible, false);
});

test('되돌리기 배치는 막혀도 남은 버전을 다시 켠다', () => {
  const lines = buildSelfRollbackScript({ to: 'C:\\a', prev: 'C:\\a.prev', discard: 'C:\\a.old', pid: 1, exe: 'C:\\a\\CEmong.exe' }).split('\r\n');
  assert.ok(lines.indexOf(':cleanup') < lines.findIndex((l) => l.startsWith('if exist "%EXE%" start')));
});
