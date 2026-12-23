'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { performance, monitorEventLoopDelay } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { createTeamStore } = require('../app/main/team/store');
const { createKnowledge } = require('../app/main/team/knowledge');
const { buildOverview } = require('../app/main/team/report');

async function makeTemp(t, prefix = 'cemong-scale-') {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

// 자식 프로세스를 띄워 실제 여러 PC가 동시에 공유 폴더에 쓰는 상황을 재현한다.
function runWorker(code, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', code], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', reject);
    child.on('close', (status) => {
      if (status !== 0) reject(new Error(`worker exit ${status}: ${err || out}`));
      else resolve(out.trim());
    });
  });
}

test('120명 규모(총 5,000건) 다중 프로세스 동시 쓰기, 목록·현황 속도 및 이벤트 루프 응답성 측정', async (t) => {
  const dir = await makeTemp(t, 'cemong-120-');
  await fsp.writeFile(path.join(dir, 'team.json'), JSON.stringify({
    schema: 1,
    name: '120명 팀',
    categories: ['기술문의', '일정', '품질', '요청', '기타'],
    customers: ['고객A', '고객B', '고객C', '고객D', '고객E']
  }));

  // 10개 프로세스가 120명 작성자(프로세스당 12명)를 나눠 총 5,000건 이슈 + 240건 팀 지식을 동시에 쓴다.
  const WORKER_COUNT = 10;
  const TOTAL_AUTHORS = 120;
  const TOTAL_ISSUES = 5000;
  const workerScript = `
    const { createTeamStore } = require('./app/main/team/store');
    const { createKnowledge } = require('./app/main/team/knowledge');
    (async () => {
      const dir = process.env.TEAM_DIR;
      const startAuthor = Number(process.env.START_AUTHOR);
      const authorCount = Number(process.env.AUTHOR_COUNT);
      const startSeq = Number(process.env.START_SEQ);
      const issueCount = Number(process.env.ISSUE_COUNT);
      const customers = ['고객A', '고객B', '고객C', '고객D', '고객E'];
      const cats = ['기술문의', '일정', '품질', '요청', '기타'];
      const sevs = ['high', 'mid', 'low'];
      const statuses = ['open', 'waiting', 'closed'];
      const baseMs = Date.parse('2026-12-01T00:00:00.000Z');
      const stores = Array.from({ length: authorCount }, (_, i) => {
        const idx = startAuthor + i;
        const author = { id: 'user-' + String(idx).padStart(3, '0'), name: '팀원' + idx };
        return {
          idx,
          issue: createTeamStore({ dir, author, now: () => new Date(baseMs + idx * 60000) }),
          know: createKnowledge({ dir, author, now: () => new Date(baseMs + idx * 60000) })
        };
      });
      // 작성자별로 나눠 동시 쓰기(실제 120명이 동시에 올리는 환경 재현)
      let ok = 0;
      let kOk = 0;
      const tasks = stores.map(async (s, slot) => {
        for (let j = slot; j < issueCount; j += authorCount) {
          const seq = startSeq + j;
          const r = await s.issue.share({
            id: 'iss-' + seq,
            title: '고객 문의 점검 #' + seq,
            summary: '고객 현황 확인 및 대응 내역 #' + seq,
            customer: customers[seq % customers.length],
            project: '과제-' + (seq % 10),
            category: cats[seq % cats.length],
            severity: sevs[seq % sevs.length],
            status: statuses[seq % statuses.length],
            nextAction: seq % 3 === 0 ? '' : '담당 확인 후 회신',
            tags: ['tag-' + (seq % 20)]
          });
          if (!r.ok || !r.verified) throw new Error('share failed: ' + r.error);
          ok += 1;
        }
        for (let k = 0; k < 2; k += 1) {
          const kr = await s.know.share(s.know.prepare({
            id: 'tip-' + s.idx + '-' + k,
            title: '팀 노하우 #' + s.idx + '-' + k,
            body: '고객A 설비 점검 절차 및 주의사항 안내 #' + s.idx + '-' + k,
            tags: ['점검', '절차']
          }));
          if (!kr.ok || !kr.verified) throw new Error('knowledge share failed: ' + kr.error);
          kOk += 1;
        }
      });
      await Promise.all(tasks);
      console.log(JSON.stringify({ ok, kOk }));
    })().catch((e) => { console.error(e); process.exit(1); });
  `;

  const tWriteStart = performance.now();
  const perWorker = TOTAL_ISSUES / WORKER_COUNT;
  const authorsPerWorker = TOTAL_AUTHORS / WORKER_COUNT;
  const outputs = await Promise.all(
    Array.from({ length: WORKER_COUNT }, (_, w) => runWorker(workerScript, {
      TEAM_DIR: dir,
      START_AUTHOR: String(w * authorsPerWorker),
      AUTHOR_COUNT: String(authorsPerWorker),
      START_SEQ: String(w * perWorker),
      ISSUE_COUNT: String(perWorker)
    }))
  );
  const writeMs = Math.round(performance.now() - tWriteStart);
  const totals = outputs.map((s) => JSON.parse(s));
  assert.equal(totals.reduce((sum, x) => sum + x.ok, 0), TOTAL_ISSUES);
  assert.equal(totals.reduce((sum, x) => sum + x.kOk, 0), TOTAL_AUTHORS * 2);

  // 저장 형식과 임시 파일 잔여 없음 확인
  const authorFolders = fs.readdirSync(path.join(dir, 'issues'));
  assert.equal(authorFolders.length, TOTAL_AUTHORS);
  const sampleFiles = fs.readdirSync(path.join(dir, 'issues', authorFolders[0]));
  assert.equal(sampleFiles.some((n) => n.endsWith('.tmp')), false);
  const sampleJson = JSON.parse(fs.readFileSync(path.join(dir, 'issues', authorFolders[0], sampleFiles[0]), 'utf8'));
  assert.equal(sampleJson.schema, 1);

  // 목록·현황 속도 및 이벤트 루프 최대 지연 측정
  const reader = createTeamStore({ dir, author: { id: 'reader-001', name: '조회자' } });
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();

  const tCold = performance.now();
  const coldList = await reader.list({});
  const coldMs = Math.round(performance.now() - tCold);
  assert.equal(coldList.length, TOTAL_ISSUES);

  const tStatus = performance.now();
  const st = await reader.status();
  const statusMs = Math.round(performance.now() - tStatus);
  assert.deepEqual(st, { ok: true, broken: 0 });

  const tWarm = performance.now();
  const warmList = await reader.list({ customer: '고객A', query: '점검' });
  const warmMs = Math.round(performance.now() - tWarm);
  assert.equal(warmList.length, TOTAL_ISSUES / 5);

  const tPage = performance.now();
  const page = await reader.list({ limit: 50, offset: 100 });
  const pageMs = Math.round(performance.now() - tPage);
  assert.equal(page.length, 50);

  const tOverview = performance.now();
  const overview = buildOverview(coldList, { now: new Date('2026-12-23T09:00:00.000Z') });
  const overviewMs = Math.round(performance.now() - tOverview);
  assert.equal(overview.byCustomer.length, 5);

  loop.disable();
  const maxLagMs = Math.round(loop.max / 1e6);

  // 팀 지식 120명 동시 쓰기 결과 조회 속도 확인
  const kReader = createKnowledge({ dir, author: { id: 'reader-001', name: '조회자' } });
  const tKnowCold = performance.now();
  const kList = await kReader.list({ query: '고객A' });
  const knowColdMs = Math.round(performance.now() - tKnowCold);
  assert.equal(kList.length, TOTAL_AUTHORS * 2);
  assert.deepEqual(await kReader.status(), { ok: true, broken: 0 });

  console.log(
    `[scale-120] write5000=${writeMs}ms coldList=${coldMs}ms warmSearch=${warmMs}ms `
    + `status=${statusMs}ms page50=${pageMs}ms overview=${overviewMs}ms `
    + `know240=${knowColdMs}ms maxEventLoopLag=${maxLagMs}ms`
  );
  // 5,000건 캐시 조회와 현황 집계는 메인 화면이 멈추지 않을 수준이어야 한다.
  assert.ok(warmMs < 5000, `warm list too slow: ${warmMs}ms`);
  assert.ok(overviewMs < 1000, `overview too slow: ${overviewMs}ms`);
});

test('공유 폴더 지연·끊김 후 복구 시 캐시를 유지하고, 쓰다 만 파일·임시 파일을 안전하게 건너뛴다', async (t) => {
  const dir = await makeTemp(t, 'cemong-resil-');
  const shareDir = path.join(dir, 'share');
  const offlineDir = path.join(dir, 'share-offline');
  await fsp.mkdir(shareDir);

  const author = { id: 'author-a', name: '작성자A' };
  const store = createTeamStore({ dir: shareDir, author });
  const know = createKnowledge({ dir: shareDir, author });

  for (let i = 0; i < 10; i += 1) {
    assert.equal((await store.share({
      id: `item-${i}`, title: `제목 ${i}`, summary: `요약 ${i}`, customer: '고객A'
    })).ok, true);
    assert.equal((await know.share(know.prepare({
      id: `k-${i}`, title: `지식 ${i}`, body: `내용 ${i}`
    }))).ok, true);
  }

  // 쓰다 만 JSON 파일, 0바이트 파일, 임시(.tmp) 파일 배치
  const iFolder = path.join(shareDir, 'issues', author.id);
  const kFolder = path.join(shareDir, 'knowledge', author.id);
  await fsp.writeFile(path.join(iFolder, 'half.json'), '{"schema":1,"id":"half"');
  await fsp.writeFile(path.join(iFolder, 'empty.json'), '');
  await fsp.writeFile(path.join(iFolder, '.writing-in-progress.tmp'), '{"partial');
  await fsp.writeFile(path.join(kFolder, 'half.json'), '{"schema":1,"id":"half"');
  await fsp.writeFile(path.join(kFolder, '.writing-in-progress.tmp'), '{');

  // 1차 스캔: 정상 10건, 깨진 파일만 broken에 집계(.tmp는 무시)
  assert.equal((await store.list()).length, 10);
  assert.deepEqual(await store.status(), { ok: true, broken: 2 });
  assert.equal((await know.list()).length, 10);
  assert.deepEqual(await know.status(), { ok: true, broken: 1 });

  // 느린 공유 폴더에서 동시 호출(status + list)이 스캔 1회로 합쳐지는지 확인
  const origLstat = fsp.lstat;
  let openCount = 0;
  const origOpen = fsp.open;
  t.mock.method(fsp, 'open', async (...args) => {
    openCount += 1;
    return origOpen(...args);
  });
  t.mock.method(fsp, 'lstat', async (...args) => {
    await delay(5);
    return origLstat(...args);
  });
  const [stSlow, listSlow] = await Promise.all([store.status(), store.list()]);
  assert.equal(stSlow.ok, true);
  assert.equal(listSlow.length, 10);
  assert.equal(openCount, 0); // 이미 캐시된 파일이므로 재읽기 0건

  // 공유 폴더 끊김 → 복구 시 캐시를 버리지 않고 재읽기 없이 바로 복구된다.
  await fsp.rename(shareDir, offlineDir);
  assert.equal((await store.status()).ok, false);
  assert.deepEqual(await store.list(), []);
  assert.equal((await know.status()).ok, false);
  assert.deepEqual(await know.list(), []);

  await fsp.rename(offlineDir, shareDir);
  assert.deepEqual(await store.status(), { ok: true, broken: 2 });
  assert.equal((await store.list()).length, 10);
  assert.deepEqual(await know.status(), { ok: true, broken: 1 });
  assert.equal((await know.list()).length, 10);
  // 연결 복구 뒤에도 변경되지 않은 20개 파일은 캐시 재사용(open 0회)
  assert.equal(openCount, 0);
});

test('이름 충돌(같은 ID·대소문자 별칭)과 시계가 틀린 PC(미래·과거·역행)를 안전하게 처리한다', async (t) => {
  const dir = await makeTemp(t, 'cemong-edge-');

  // 1. 서로 다른 작성자가 같은 ID로 공유해도 각자 폴더에 분리 보관된다.
  const storeA = createTeamStore({ dir, author: { id: 'author-a', name: '작성자A' }, now: () => new Date('2026-12-23T10:00:00.000Z') });
  const storeB = createTeamStore({ dir, author: { id: 'author-b', name: '작성자B' }, now: () => new Date('2026-12-23T10:00:00.000Z') });
  assert.equal((await storeA.share({ id: 'same-id', title: 'A의 이슈', summary: 'A 내용' })).ok, true);
  assert.equal((await storeB.share({ id: 'same-id', title: 'B의 이슈', summary: 'B 내용' })).ok, true);
  const all = await storeA.list();
  assert.equal(all.length, 2);
  assert.equal((await storeA.get('same-id')).authorId, 'author-a');
  assert.equal((await storeB.get('same-id')).authorId, 'author-b');

  // 2. Windows 대소문자만 다른 작성자 ID는 기존 폴더에 덮어쓰지 못하고 거절된다.
  if (process.platform === 'win32') {
    const storeUpper = createTeamStore({ dir, author: { id: 'AUTHOR-A', name: '대문자' } });
    const clash = await storeUpper.share({ id: 'clash-1', title: '충돌', summary: '내용' });
    assert.equal(clash.ok, false);
  }

  // 3. 시계가 틀린 PC: 미래 시각(+1일), 과거 시각(-1일), 수정 시 시계 역행(-2시간)
  const futureStore = createTeamStore({
    dir,
    author: { id: 'pc-future', name: '미래PC' },
    now: () => new Date('2026-12-24T12:00:00.000Z')
  });
  const pastStore = createTeamStore({
    dir,
    author: { id: 'pc-past', name: '과거PC' },
    now: () => new Date('2026-12-22T08:00:00.000Z')
  });
  assert.equal((await futureStore.share({ id: 'skew-f', title: '미래 이슈', summary: '시계 빠름' })).ok, true);
  assert.equal((await pastStore.share({ id: 'skew-p', title: '과거 이슈', summary: '시계 느림' })).ok, true);

  let clock = new Date('2026-12-23T15:00:00.000Z');
  const jumpStore = createTeamStore({ dir, author: { id: 'pc-jump', name: '역행PC' }, now: () => new Date(clock) });
  assert.equal((await jumpStore.share({ id: 'jump-1', title: '초기 제목', summary: '초기 내용' })).ok, true);
  // PC 시계가 2시간 뒤로 간 상태에서 수정해도 updatedAt이 기존 시각보다 과거로 가지 않는다.
  clock = new Date('2026-12-23T13:00:00.000Z');
  assert.equal((await jumpStore.update('jump-1', { title: '수정 제목' })).ok, true);
  const jumped = await jumpStore.get('jump-1');
  assert.equal(jumped.title, '수정 제목');
  assert.ok(Date.parse(jumped.updatedAt) >= Date.parse(jumped.createdAt));

  // 파일 mtime이 과거로 바뀌고 크기가 같아도 캐시가 무효화되어 새 내용을 읽는다.
  const targetFile = path.join(dir, 'issues', 'pc-jump', 'jump-1.json');
  const beforeList = await storeA.list();
  assert.equal(beforeList.find((x) => x.id === 'jump-1').title, '수정 제목');
  const raw = await fsp.readFile(targetFile, 'utf8');
  const replaced = raw.replace('수정 제목', '변경 제목'); // 같은 바이트 길이
  assert.equal(Buffer.byteLength(replaced), Buffer.byteLength(raw));
  await fsp.writeFile(targetFile, replaced, 'utf8');
  const oldTime = new Date('2026-01-01T00:00:00.000Z');
  await fsp.utimes(targetFile, oldTime, oldTime);
  const afterList = await storeA.list();
  assert.equal(afterList.find((x) => x.id === 'jump-1').title, '변경 제목');
});
