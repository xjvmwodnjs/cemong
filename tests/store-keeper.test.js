'use strict';
// 자료 파일 지킴이: 켤 때마다 전체를 훑지 않되, 조금이라도 이상하면 반드시 훑는지 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openSafeStore, listBackups } = require('../app/main/store/open');
const { trusted, sealFile } = require('../app/main/store/keeper');

const DAY = 86400000;
function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-keeper-'));
  const stores = []; // 폴더를 지우기 전에 연 것을 모두 닫는다
  t.after(() => { for (const s of stores) s.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  return { file: path.join(dir, 'cemong.db'), backups: path.join(dir, 'backups'), keep(opened) { stores.push(opened.store); return opened; } };
}
const fill = (store, n = 40) => { for (let i = 0; i < n; i += 1) store.feeds.add({ title: `점검 ${i}`, text: `선폭 ${i}nm 기록 `.repeat(200) }); };

test('잘 닫은 그대로면 믿고, 하나라도 다르면 켤 때 전체를 훑는다', (t) => {
  const { file } = home(t);
  assert.equal(trusted(file, Date.now()), 0, '파일이 없으면 믿지 않는다');
  const a = openSafeStore(file); fill(a.store, 3); a.store.close();
  const at = Date.now();
  assert.ok(trusted(file, at) > 0);
  assert.equal(trusted(file, at + 15 * DAY), 0, '전체 확인이 너무 밀렸다');
  assert.equal(trusted(file, at - DAY), 0, '시계가 거꾸로 갔다');
  fs.writeFileSync(`${file}-wal`, 'x');
  assert.equal(trusted(file, at), 0, '덜 옮긴 기록이 있다');
  fs.rmSync(`${file}-wal`);
  const seal = fs.readFileSync(sealFile(file), 'utf8');
  fs.writeFileSync(sealFile(file), '{"size":');
  assert.equal(trusted(file, at), 0, '표가 깨졌다');
  fs.writeFileSync(sealFile(file), seal);
  assert.ok(trusted(file, at) > 0);
  fs.utimesSync(file, new Date(at - 5000), new Date(at - 5000));
  assert.equal(trusted(file, at), 0, '누가 파일을 건드렸다');
});

test('켜져 있는 동안 남긴 표는 그 뒤에 아무것도 쓰지 않았을 때만 믿는다', (t) => {
  const { file, keep } = home(t);
  const a = keep(openSafeStore(file));
  fill(a.store, 3);
  assert.equal(trusted(file, Date.now()), 0);
  assert.equal(a.keeper.seal(), true);
  assert.ok(trusted(file, Date.now()) > 0, '여기서 갑자기 꺼져도 다음에 빨리 켜진다');
  a.store.todos.add({ title: '새로 적은 일' });
  assert.equal(trusted(file, Date.now()), 0, '표를 남긴 뒤에 썼으면 다시 훑는다');
});

test('뒤에서 백업을 하루 한 번 만들고, 만들다 만 파일은 치운다', async (t) => {
  const { file, backups, keep } = home(t);
  const a = keep(openSafeStore(file));
  fill(a.store, 5);
  fs.mkdirSync(backups); fs.writeFileSync(path.join(backups, '.cemong-2026-01-01-abcd1234.tmp.db'), '만들다 만 것');
  const first = await a.keeper.tidy();
  assert.equal(first.ok, true);
  assert.deepEqual(fs.readdirSync(backups), [path.basename(first.path)]);
  assert.equal((await a.keeper.tidy()).skipped, true);
  const copy = openSafeStore(first.path);
  assert.equal(copy.store.feeds.list().length, 5);
  copy.store.close();
});

test('뒤에서 손상을 찾으면 한 번 알리고, 다음에 켤 때 백업으로 고친다', async (t) => {
  const { file, backups } = home(t);
  const a = openSafeStore(file); fill(a.store); assert.equal(a.backup().ok, true); a.store.close();
  const { mtime, size } = fs.statSync(file);
  const fd = fs.openSync(file, 'r+');
  fs.writeSync(fd, Buffer.alloc(8192, 0xff), 0, 8192, Math.floor(size / 8192) * 4096); // 가운데를 깨고 시각은 그대로 둔다
  fs.closeSync(fd);
  fs.utimesSync(file, mtime, mtime);
  const seal = JSON.parse(fs.readFileSync(sealFile(file), 'utf8'));
  fs.writeFileSync(sealFile(file), JSON.stringify({ ...seal, mtimeMs: fs.statSync(file).mtimeMs }));
  let told = 0;
  const b = openSafeStore(file, { onBroken: () => { told += 1; } });
  assert.equal(b.recovered, null, '크기와 시각이 같아 켤 때는 모른다');
  const r = await b.keeper.tidy({ force: true });
  assert.deepEqual([r.ok, r.corrupt, told], [false, true, 1]);
  await b.keeper.tidy({ force: true });
  assert.equal(told, 1);
  b.store.close();
  assert.equal(fs.existsSync(sealFile(file)), false, '깨진 파일에는 표를 남기지 않는다');
  const c = openSafeStore(file);
  assert.equal(c.recovered, 'backup');
  assert.equal(c.store.feeds.list({ limit: 100 }).length, 40);
  c.store.close();
  assert.equal(listBackups(backups).length, 1);
});

test('백업을 만드는 중에 모두 지우면 지우기 전 글이 백업으로 남지 않는다', async (t) => {
  const { file, backups, keep } = home(t);
  const a = keep(openSafeStore(file));
  fill(a.store);
  const running = a.keeper.tidy({ force: true });
  a.store.wipe();
  assert.equal(await a.cleanArtifacts(), true);
  await running;
  assert.equal(fs.existsSync(backups), false);
  assert.equal(a.store.feeds.list().length, 0);
});
