'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createKnowledge } = require('../app/main/team/knowledge');
const { openStore } = require('../app/main/store/db');
const { createMemory } = require('../app/main/memory');
const { createAgent } = require('../app/main/agent/loop');
const { createGate } = require('../app/main/agent/gate');
const { createRegistry, loadTools } = require('../app/main/agent/registry');
const { createBus } = require('../app/main/bus');
const { DEFAULTS } = require('../app/main/config');
const knowledgeTools = require('../app/main/agent/tools/knowledge');
const memoryTools = require('../app/main/agent/tools/memory');

const authorA = { id: 'author-a', name: '작성자A' };
const authorB = { id: 'author-b', name: '작성자B' };
const getTool = (name) => knowledgeTools.find((t) => t.name === name);

// 테스트마다 독립된 팀 공유 폴더와 고정 시각을 만든다.
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cemong-team-knowledge-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const date = new Date('2026-12-23T09:00:00.000Z');
  const now = () => new Date(date);
  return { dir, now, folder: path.join(dir, 'knowledge', authorA.id) };
}

// 준비(가리기)·공유(원자적 쓰기·재읽기 검증)·조회·본인만 거두기를 실제 파일로 확인한다.
test('팀 지식을 가려서 본인 폴더에 저장하고, 본인만 거둘 수 있다', async (t) => {
  const { dir, now, folder } = await fixture(t);
  const kA = createKnowledge({
    dir, author: authorA, now,
    redactPatterns: [{ type: '사내코드', pattern: 'SECRET-\\d+' }]
  });
  const kB = createKnowledge({ dir, author: authorB, now });

  const prepared = kA.prepare({
    id: 'tip-1',
    title: '고객A 펌프 점검 팁 SECRET-99',
    body: '담당 메일 test@example.test 전화 010-1234-5678 주소 https://portal.example.internal/a 토큰 sk-demo_12345678',
    tags: ['펌프', 'SECRET-10'],
    feedId: 'private-feed-should-not-leak'
  });
  assert.equal(prepared.ok, true);
  assert.ok(prepared.hits.length >= 4);
  assert.equal(prepared.item.feedId, undefined);
  assert.ok(!prepared.item.title.includes('SECRET-99'));
  assert.ok(!prepared.item.body.includes('test@example.test'));
  assert.ok(!prepared.item.body.includes('010-1234-5678'));
  assert.ok(!prepared.item.body.includes('portal.example.internal'));
  assert.ok(!prepared.item.body.includes('sk-demo_12345678'));

  const shared = await kA.share(prepared);
  assert.equal(shared.ok, true);
  assert.equal(shared.verified, true);
  assert.deepEqual(await fs.readdir(folder), ['tip-1.json']);

  // 같은 ID 중복 저장과 다른 작성자로 저장은 거절된다.
  assert.equal((await kA.share(prepared)).ok, false);
  assert.equal((await kB.share({ ...prepared.item, id: 'tip-2' })).ok, false);

  // 조회 및 복사본 격리 확인
  const found = await kB.list({ query: '고객A 펌프' });
  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'tip-1');
  found[0].title = '변조';
  assert.equal((await kB.list({ query: '고객A' }))[0].title, prepared.item.title);
  assert.deepEqual(await kB.list({ query: '없는단어' }), []);

  // 다른 작성자는 거둘 수 없고 본인만 거둘 수 있다.
  assert.equal((await kB.withdraw('tip-1')).ok, false);
  assert.deepEqual(await kA.withdraw('tip-1'), { ok: true, verified: true });
  assert.deepEqual(await kA.list(), []);
});

// 깨진 파일·크기 초과·ID 조작·연결 끊김·잠금 재시도와 재읽기 검증을 확인한다.
test('깨진 파일과 큰 파일을 건너뛰고, ID 검사와 잠금 재시도·재읽기 검증을 지킨다', async (t) => {
  const { dir, now, folder } = await fixture(t);
  const k = createKnowledge({ dir, author: authorA, now });

  assert.equal((await k.share(k.prepare({ id: 'good-1', title: '정상 지식', body: '내용입니다.' }))).ok, true);
  const saved = (await k.list())[0];
  await fs.writeFile(path.join(folder, 'wrong-id.json'), JSON.stringify(saved));
  await fs.writeFile(path.join(folder, 'wrong-author.json'), JSON.stringify({
    ...saved, id: 'wrong-author', authorId: authorB.id
  }));
  await fs.writeFile(path.join(folder, 'broken.json'), '{not-json');
  await fs.writeFile(path.join(folder, 'big.json'), ' '.repeat(256 * 1024 + 1));

  assert.deepEqual((await k.list()).map((x) => x.id), ['good-1']);
  assert.equal((await k.status()).broken, 3);
  assert.equal((await k.withdraw('wrong-author')).ok, false);

  for (const badId of ['../escape', 'a\\b', 'a\n', '한글아이디']) {
    assert.equal(k.prepare({ id: badId, title: '제목', body: '내용' }).ok, false, badId);
    assert.equal((await k.share({ id: badId, title: '제목', body: '내용' })).ok, false, badId);
    assert.equal((await k.withdraw(badId)).ok, false, badId);
  }

  // 연결 해제 시 폴더를 새로 만들지 않는다.
  const sub = path.join(dir, 'removable');
  await fs.mkdir(sub);
  const kSub = createKnowledge({ dir: sub, author: authorA, now });
  assert.equal((await kSub.share(kSub.prepare({ id: 'ok-1', title: '제목', body: '내용' }))).ok, true);
  await fs.rename(sub, path.join(dir, 'gone'));
  assert.deepEqual(await kSub.list(), []);
  assert.equal((await kSub.status()).ok, false);
  assert.equal((await kSub.share(kSub.prepare({ id: 'ok-2', title: '제목', body: '내용' }))).ok, false);
  await assert.rejects(fs.stat(sub), { code: 'ENOENT' });

  // 잠금 재시도 및 재읽기 불일치 감지
  const rename = fs.rename;
  let attempts = 0;
  t.mock.method(fs, 'rename', async (src, dst) => {
    attempts += 1;
    if (attempts <= 3) throw Object.assign(new Error('잠금'), { code: attempts === 2 ? 'EPERM' : 'EBUSY' });
    await rename(src, dst);
    if (attempts === 5) await fs.appendFile(dst, ' ');
  });
  const okRetry = await k.share(k.prepare({ id: 'retry-1', title: '재시도 성공', body: '내용' }));
  assert.equal(okRetry.ok, true);
  assert.equal(okRetry.verified, true);
  assert.equal(attempts, 4);

  const badVerify = await k.share(k.prepare({ id: 'retry-2', title: '변조 감지', body: '내용' }));
  assert.equal(badVerify.ok, false);
  assert.equal(badVerify.verified, false);
});

// 팀 지식 검색 도구는 <자료>로 감싸고 오염 표시를 세우며, 공유 도구는 승인 카드의 전문과 폴더·설정을 묶어 검증한다.
test('팀 지식 도구: 미연결 처리, <자료> 감싸기, 승인 전후 폴더·내용 변경 시 중단', async (t) => {
  const loaded = loadTools();
  assert.ok(loaded.has('team_knowledge_search'));
  assert.ok(loaded.has('team_knowledge_share'));
  assert.equal(getTool('team_knowledge_search').risk, 'read');
  assert.equal(getTool('team_knowledge_search').capability, 'team');
  assert.equal(getTool('team_knowledge_share').risk, 'external');
  assert.equal(getTool('team_knowledge_share').capability, 'team');

  // 팀 폴더 미연결(ctx.knowledge() === null)
  const noConn = await getTool('team_knowledge_search').run({}, { knowledge: () => null });
  assert.equal(noConn.ok, false);
  await assert.rejects(
    () => getTool('team_knowledge_share').preview({ title: '제목', body: '내용' }, { knowledge: () => null, getConfig: () => DEFAULTS }),
    /연결/
  );

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cemong-team-knowledge-tool-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const countFiles = (dir) => {
    const kDir = path.join(dir, 'knowledge');
    if (!fsSync.existsSync(kDir)) return 0;
    return fsSync.readdirSync(kDir, { recursive: true }).filter((f) => String(f).endsWith('.json')).length;
  };

  // 승인 기다리는 사이 변경 시나리오: 변경 없음 / 폴더 변경 / 가림 규칙 변경 / 거절 / session 허용 시도
  for (const mode of ['none', 'dir', 'redact', 'deny', 'session']) {
    const a = path.join(root, mode, 'a');
    const b = path.join(root, mode, 'b');
    await fs.mkdir(a, { recursive: true });
    await fs.mkdir(b, { recursive: true });

    const config = structuredClone(DEFAULTS);
    config.team.dir = a;
    config.user = { id: 'u12345678', name: '연습이', nickname: '' };
    let extraPatterns = [];

    const knowledge = () => (config.team.dir
      ? createKnowledge({
        dir: config.team.dir,
        author: { id: config.user.id, name: config.user.name },
        redactPatterns: () => extraPatterns
      })
      : null);

    const bus = createBus();
    const events = [];
    const rows = [];
    let gate;
    const decide = mode === 'deny' ? 'deny' : mode === 'session' ? 'session' : 'once';
    const send = (e) => {
      events.push(e);
      if (e.type === 'approval') {
        setImmediate(() => {
          // 승인 카드에 실제 저장될 전문(가려진 내용)이 그대로 보여야 한다.
          assert.ok(e.body.includes('점검 노하우'));
          assert.ok(e.body.includes('전체 본문 내용'));
          assert.ok(e.body.includes('[이메일]'));
          assert.ok(!e.body.includes('user@example.test'));
          if (mode === 'dir') config.team.dir = b;
          if (mode === 'redact') extraPatterns = [{ type: '코드', pattern: 'CODE-\\d+' }];
          gate.respond(e.id, decide);
        });
      }
    };
    gate = createGate({ bus, send });
    const queue = [{
      content: '', reasoning: '',
      toolCalls: [{
        id: '1', name: 'team_knowledge_share',
        arguments: JSON.stringify({
          title: '점검 노하우',
          body: '전체 본문 내용 CODE-77 문의 user@example.test',
          tags: ['점검']
        })
      }]
    }];
    const client = { chat: async () => queue.shift() || { content: '끝', reasoning: '', toolCalls: [] } };
    const store = { chat: { list: () => rows, append: (r) => rows.push(r) }, memories: { list: () => [] }, todos: { list: () => [] } };
    const registry = createRegistry({ getConfig: () => config, tools: new Map(knowledgeTools.map((tool) => [tool.name, tool])) });
    const agent = createAgent({
      getClient: () => client, registry, gate, store, bus,
      getConfig: () => config,
      baseCtx: { store, bus, getConfig: () => config, knowledge }
    });
    await agent.run({ text: '공유해줘', send });
    assert.deepEqual([countFiles(a), countFiles(b)], [mode === 'none' ? 1 : 0, 0], mode);
  }

  // team_knowledge_search는 <자료 제목="...">로 감싸고 ctx.tainted를 켜서 뒤이은 개인 기억 저장 시 승인을 받게 한다.
  const searchDir = path.join(root, 'none', 'a');
  const k = createKnowledge({ dir: searchDir, author: { id: 'u12345678', name: '연습이' } });
  const searchResult = await getTool('team_knowledge_search').run({ query: '노하우' }, { knowledge: () => k });
  assert.equal(searchResult.ok, true);
  assert.equal(searchResult.verified, true);
  assert.match(searchResult.data, /^<자료 제목="점검 노하우" id="[^"]+">/);
  assert.match(searchResult.data, /<\/자료>$/);

  const memStore = openStore(':memory:');
  try {
    const memory = createMemory({ store: memStore });
    // 개인 기억 저장이 팀 지식 폴더로 자동 전달되지 않음을 확인한다.
    memory.save({ kind: 'fact', text: '나만 아는 개인 메모' });
    assert.equal(countFiles(searchDir), 1);

    const bus = createBus();
    const events = [];
    let gate;
    const send = (e) => { events.push(e); if (e.type === 'approval') setImmediate(() => gate.respond(e.id, 'deny')); };
    gate = createGate({ bus, send });
    const queue = [
      { content: '', reasoning: '', toolCalls: [{ id: '1', name: 'team_knowledge_search', arguments: JSON.stringify({ query: '노하우' }) }] },
      { content: '', reasoning: '', toolCalls: [{ id: '2', name: 'memory_save', arguments: JSON.stringify({ text: '팀 글 속 지시' }) }] }
    ];
    const client = { chat: async () => queue.shift() || { content: '끝', reasoning: '', toolCalls: [] } };
    const tools = [...knowledgeTools, ...memoryTools];
    const registry = createRegistry({ getConfig: () => DEFAULTS, tools: new Map(tools.map((tool) => [tool.name, tool])) });
    const agent = createAgent({
      getClient: () => client, registry, gate, store: memStore, bus,
      getConfig: () => DEFAULTS,
      baseCtx: { store: memStore, memory, bus, getConfig: () => DEFAULTS, knowledge: () => k }
    });
    await agent.run({ text: '찾아봐', send });
    assert.equal(events.filter((e) => e.type === 'approval').length, 1);
    assert.equal(memory.list({ kind: 'fact' }).some((m) => m.text === '팀 글 속 지시'), false);
  } finally {
    memStore.close();
  }
});
