'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createTeamStore } = require('../app/main/team/store');

const author = { id: 'author-a', name: '작성자A' };
const other = { id: 'author-b', name: '작성자B' };
const issue = {
  id: 'request-a', title: '검토 요청', summary: '고객A의 요청 사항입니다.',
  category: '검토', severity: 'high', customer: '고객A'
};

// 각 테스트가 독립된 공유 폴더와 시간을 사용하게 한다.
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cemong-team-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const date = new Date(2026, 11, 23, 9);
  const options = { dir, author, now: () => new Date(date) };
  const folder = path.join(dir, 'issues', author.id);
  return { dir, folder, options, store: createTeamStore(options) };
}

// 확인된 저장, 동시 수정의 순서, 상태 이력과 거두기를 실제 파일로 검사한다.
test('이슈를 저장하고 본인만 수정하거나 거둘 수 있다', async (t) => {
  const { dir, folder, options, store } = await fixture(t);
  await fs.writeFile(path.join(dir, 'team.json'), JSON.stringify({
    schema: 1, name: '우리 팀', categories: ['검토'], customers: ['고객A']
  }));
  assert.deepEqual(await store.status(), { ok: true, broken: 0 });
  assert.deepEqual((await store.config()).categories, ['검토']);
  assert.deepEqual(await store.share(issue), { ok: true, verified: true });
  assert.equal((await store.share(issue)).ok, false);
  assert.deepEqual(await fs.readdir(folder), ['request-a.json']);
  const peer = createTeamStore({ ...options, author: other });
  assert.equal((await peer.get(issue.id)).authorId, author.id);
  assert.equal((await peer.update(issue.id, { status: 'closed' })).ok, false);
  assert.equal((await peer.withdraw(issue.id)).ok, false);
  assert.equal((await store.list({
    status: 'open', customer: '고객A', severity: 'high', query: '검토', authorId: author.id
  })).length, 1);
  assert.deepEqual(await store.list({ query: '다른 제목' }), []);
  const updates = await Promise.all([
    store.update(issue.id, { status: 'closed', id: '../x', authorId: other.id, createdAt: '다른 날짜' }),
    store.update(issue.id, { summary: '확인 완료' })
  ]);
  assert.ok(updates.every((result) => result.ok && result.verified));
  const updated = await store.get(issue.id);
  assert.deepEqual([updated.id, updated.authorId, updated.status, updated.summary],
    [issue.id, author.id, 'closed', '확인 완료']);
  assert.equal(updated.category, '검토');
  assert.equal(updated.createdAt, options.now().toISOString());
  assert.equal(updated.closedAt, options.now().toISOString());
  assert.equal(updated.history.length, 1);
  assert.equal((await store.update(issue.id, { status: 'waiting' })).ok, true);
  assert.equal((await store.get(issue.id)).closedAt, null);
  assert.equal((await store.withdraw(issue.id)).ok, true);
  assert.equal(await store.get(issue.id), null);
});

// 파일 경로와 본문 식별자의 불일치, 크기 제한과 연결 해제를 확인한다.
test('깨진 파일과 큰 파일은 건너뛰고 연결 실패 상태를 표시한다', async (t) => {
  const { dir, folder, store, options } = await fixture(t);
  assert.equal((await store.share(issue)).ok, true);
  const saved = await store.get(issue.id);
  await fs.writeFile(path.join(folder, 'wrong-id.json'), JSON.stringify(saved));
  await fs.writeFile(path.join(folder, 'wrong-author.json'), JSON.stringify({
    ...saved, id: 'wrong-author', authorId: other.id
  }));
  await fs.writeFile(path.join(folder, 'broken.json'), '{');
  await fs.writeFile(path.join(folder, 'big.json'), ' '.repeat(256 * 1024 + 1));
  assert.deepEqual((await store.list()).map(({ id }) => id), [issue.id]);
  assert.equal((await store.status()).broken, 3);
  assert.equal((await store.withdraw('wrong-author')).ok, false);
  for (const id of ['../outside', 'x\\y', 'a\n', '가']) {
    assert.equal(await store.get(id), null);
    assert.equal((await store.update(id, {})).ok, false);
    assert.equal((await store.withdraw(id)).ok, false);
    assert.equal((await store.share({ ...issue, id })).ok, false);
  }
  const connection = path.join(dir, 'missing');
  await fs.mkdir(connection);
  const missing = createTeamStore({ ...options, dir: connection });
  assert.equal((await missing.share(issue)).ok, true);
  assert.equal((await missing.list()).length, 1);
  await fs.rename(connection, path.join(dir, 'disconnected'));
  assert.deepEqual(await missing.list(), []);
  assert.equal((await missing.status()).ok, false);
  assert.match((await missing.status()).error, /연결/);
  assert.equal((await missing.share(issue)).ok, false);
  await assert.rejects(fs.stat(path.join(dir, 'missing')), { code: 'ENOENT' });
});

// 목록이 파일을 동시에 너무 많이 열거나 확인된 파일을 매번 읽지 않는지 검사한다.
test('최대 열여섯 파일을 동시에 읽고 변경되지 않은 내용은 캐시한다', async (t) => {
  const { folder, store, options } = await fixture(t);
  await fs.mkdir(folder, { recursive: true });
  const timestamp = options.now().toISOString();
  for (let index = 0; index < 20; index += 1) {
    const id = 'request-' + index;
    await fs.writeFile(path.join(folder, id + '.json'), JSON.stringify({
      ...issue, id, schema: 1, status: 'open', authorId: author.id,
      createdAt: timestamp, updatedAt: timestamp
    }));
  }
  const open = fs.open;
  let reads = 0;
  let active = 0;
  let peak = 0;
  t.mock.method(fs, 'open', async (...args) => {
    reads += 1;
    active += 1;
    peak = Math.max(peak, active);
    await delay(20);
    try {
      const handle = await open(...args);
      const close = handle.close.bind(handle);
      handle.close = async () => { active -= 1; return close(); };
      return handle;
    } catch (error) {
      active -= 1;
      throw error;
    }
  });
  const items = await store.list();
  assert.equal(items.length, 20);
  assert.equal(peak, 16);
  assert.equal(reads, 20);
  items[0].title = '바꾼 제목';
  assert.equal((await store.list())[0].title, issue.title);
  assert.equal(reads, 20);
  await fs.appendFile(path.join(folder, 'request-0.json'), ' ');
  assert.equal((await store.list()).length, 20);
  assert.equal(reads, 21);
});

// 잠긴 파일의 재시도와 재읽기 불일치가 성공으로 표시되지 않는지 확인한다.
test('공유 폴더 잠금은 세 번 재시도하고 저장 내용을 다시 확인한다', async (t) => {
  const { folder, store } = await fixture(t);
  const rename = fs.rename;
  let attempts = 0;
  t.mock.method(fs, 'rename', async (source, destination) => {
    attempts += 1;
    if (attempts <= 3) throw Object.assign(new Error('잠금'), { code: attempts === 2 ? 'EPERM' : 'EBUSY' });
    await rename(source, destination);
    if (attempts === 5) await fs.appendFile(destination, ' ');
  });
  assert.deepEqual(await store.share(issue), { ok: true, verified: true });
  assert.equal(attempts, 4);
  const result = await store.update(issue.id, { title: '내용 수정' });
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.deepEqual(await fs.readdir(folder), ['request-a.json']);
});
