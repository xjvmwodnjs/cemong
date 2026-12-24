'use strict';
// T-010 후속 수정(가 항목): safeSegment, SSE 한도, stdio 역압·트리 종료, batch, 400 폴백, GET 재연결, 이어 받기, list 마감
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { safeSegment } = require('../app/main/integrations/schema');
const { callApi } = require('../app/main/integrations/httpApi');
const { createMcpClient } = require('../app/main/integrations/mcpClient');

const fixture = path.join(__dirname, 'fixtures/integration-stdio.js');
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const sendJson = (res, value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
async function jsonRequest(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body);
}
async function server(t, handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return 'http://127.0.0.1:' + srv.address().port;
}
async function poll(check, tries = 80, step = 25) {
  for (let i = 0; i < tries; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, step));
  }
  assert.ok(check());
}

test('가-1 safeSegment는 decodeURIComponent 실패와 이중 인코딩된 .., /, \\를 거부한다', async (t) => {
  for (const bad of [
    '', '.', '..', '%ZZ', 'foo%2', '%E0%A4%A', '100%25',
    '%2e%2e', '%252e%252e', '%252E%252E', '%252f', 'a%252fb', 'a%25%32%66b',
    '%255c', 'a%255cb', 'a/b', 'a\\b', '%2F', '%2Fadmin', 'a%2F%2Fb'
  ]) {
    assert.equal(safeSegment(bad), false, '거부되어야 함: ' + bad);
  }
  for (const good of ['issue-1', 'A%2FB', '%ED%95%9C%EA%B8%80']) {
    assert.equal(safeSegment(good), true, '허용되어야 함: ' + good);
  }
  const origin = await server(t, (_req, res) => res.end('{}'));
  const entry = { baseUrl: origin + '/api', auth: { type: 'none' } };
  const tool = { method: 'GET', path: '/items/{id}' };
  for (const badId of ['a%2fb', '%2e%2e', 'a%5cb', '100%']) {
    await assert.rejects(callApi({ fetch, entry, tool, args: { id: badId } }));
  }
});

test('가-2 MCP SSE는 줄·이벤트 누적 크기가 LIMIT을 넘으면 본문을 취소하고 invalid로 거절한다', async () => {
  const makeClient = (makeBody) => {
    let cancelled = false;
    const fakeFetch = async (_url, options) => {
      const msg = JSON.parse(options.body);
      if (msg.method === 'initialize') {
        return new Response(JSON.stringify(rpcResult(msg.id, { protocolVersion: '2025-11-25' })), {
          status: 200, headers: { 'content-type': 'application/json' }
        });
      }
      if (msg.method === 'notifications/initialized') return new Response('', { status: 202 });
      const body = new ReadableStream({
        start(ctrl) { makeBody(ctrl, msg.id); },
        cancel() { cancelled = true; }
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    const client = createMcpClient({ entry: { url: 'http://127.0.0.1:1/mcp' }, fetch: fakeFetch, sseLimit: 256 });
    return { client, isCancelled: () => cancelled };
  };

  // 한 줄이 한도를 넘는 경우
  const longLine = makeClient((ctrl) => { ctrl.enqueue(Buffer.from('data: ' + 'x'.repeat(400))); });
  await assert.rejects(longLine.client.list(), /MCP 응답 형식을 확인해 줘/);
  assert.equal(longLine.isCancelled(), true);
  longLine.client.close();

  // 여러 data 줄을 합친 한 이벤트가 한도를 넘는 경우
  const longEvent = makeClient((ctrl) => {
    for (let i = 0; i < 6; i += 1) ctrl.enqueue(Buffer.from('data: ' + 'y'.repeat(60) + '\n'));
    ctrl.enqueue(Buffer.from('\n'));
    ctrl.close();
  });
  await assert.rejects(longEvent.client.list(), /MCP 응답 형식을 확인해 줘/);
  assert.equal(longEvent.isCancelled(), true);
  longEvent.client.close();

  // 각 이벤트가 한도 이하라면 스트림 전체 합이 한도를 넘어도 정상 처리한다
  const manySmall = makeClient((ctrl, id) => {
    for (let i = 0; i < 5; i += 1) {
      ctrl.enqueue(Buffer.from('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { pad: 'z'.repeat(80) } }) + '\n\n'));
    }
    ctrl.enqueue(Buffer.from('data: ' + JSON.stringify(rpcResult(id, { tools: [{ name: 'ok' }] })) + '\n\n'));
    ctrl.close();
  });
  assert.equal((await manySmall.client.list())[0].name, 'ok');
  manySmall.client.close();
});

test('가-3 stdio 쓰기 역압: 제한 시간 안에 drain되면 성공하고, 넘기면 연결을 폐기한다', { timeout: 8000 }, async (t) => {
  const big = 'a'.repeat(300 * 1024);
  const okClient = createMcpClient({
    entry: { command: process.execPath, args: [fixture, 'slow-drain'] },
    connectTimeoutMs: 2000, callTimeoutMs: 3000, drainTimeoutMs: 2000
  });
  t.after(() => okClient.close());
  const res = await okClient.call('echo', { text: big }, { read: true });
  assert.equal(res.content[0].text, 'len:' + big.length);

  let disconnectedCount = 0;
  const stuck = createMcpClient({
    entry: { command: process.execPath, args: [fixture, 'block'] },
    connectTimeoutMs: 1500, callTimeoutMs: 1500, drainTimeoutMs: 150,
    onDisconnect: () => { disconnectedCount += 1; }
  });
  t.after(() => stuck.close());
  await assert.rejects(stuck.call('echo', { text: big }, { read: true }));
  assert.ok(disconnectedCount >= 1, '시간 초과된 막힌 stdio 연결은 즉시 폐기되어야 한다');
  // 폐기 직후 백오프 동안 막힌 연결에 추가로 쌓이지 않고 바로 거절된다.
  await assert.rejects(stuck.call('echo', { text: 'next' }, { read: true }), /MCP 연결이 끊겼어/);
});

test('가-4 JSON-RPC 배열(batch)은 2025-03-26 이하에서만 분배하고 SSE 완료 판정도 배열 안을 본다', async (t) => {
  const replies = [];
  let version = '2025-03-26';
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') { res.writeHead(405).end(); return; }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') return sendJson(res, rpcResult(msg.id, { protocolVersion: version }));
    if (msg.method === 'tools/list') {
      res.setHeader('Content-Type', 'text/event-stream');
      const batch = [
        { jsonrpc: '2.0', id: 'batch-ping', method: 'ping' },
        rpcResult(msg.id, { tools: [{ name: 'batched' }] })
      ];
      res.write('data: ' + JSON.stringify(batch) + '\n\n');
      res.end();
      return;
    }
    if (msg.id) replies.push(msg);
    res.writeHead(202).end();
  });

  const c202503 = createMcpClient({ entry: { url: origin }, fetch });
  t.after(() => c202503.close());
  assert.deepEqual((await c202503.list()).map((x) => x.name), ['batched']);
  await poll(() => replies.some((m) => m.id === 'batch-ping'));
  assert.deepEqual(replies.find((m) => m.id === 'batch-ping').result, {});

  // 2025-06-18 이상에서는 batch 배열을 거부한다.
  version = '2025-06-18';
  const c202506 = createMcpClient({ entry: { url: origin }, fetch });
  t.after(() => c202506.close());
  await assert.rejects(c202506.list(), /MCP 응답 형식을 확인해 줘/);
});

test('가-5 초기화 POST가 400을 돌려줘도 옛 HTTP+SSE로 넘어간다', async (t) => {
  let stream;
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') {
      stream = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: endpoint\ndata: /rpc\n\n');
    } else if (req.url === '/sse') {
      res.writeHead(400).end();
    } else {
      const msg = await jsonRequest(req);
      if (msg.method === 'initialize') stream.write('data: ' + JSON.stringify(rpcResult(msg.id, { protocolVersion: '2024-11-05' })) + '\n\n');
      if (msg.method === 'tools/list') stream.write('data: ' + JSON.stringify(rpcResult(msg.id, { tools: [{ name: 'from_400' }] })) + '\n\n');
      res.writeHead(202).end();
    }
  });
  const client = createMcpClient({ entry: { url: origin + '/sse' }, fetch });
  t.after(() => client.close());
  assert.equal((await client.list())[0].name, 'from_400');
});

test('가-6 알림용 GET 스트림은 Last-Event-ID로 점점 늘려 재연결하고 405 종료·세션 404 재초기화를 처리한다', { timeout: 6000 }, async (t) => {
  const getTimes = [];
  const lastIds = [];
  let inits = 0;
  let changed = 0;
  let getCount = 0;
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') {
      getCount += 1;
      getTimes.push(Date.now());
      lastIds.push(req.headers['last-event-id'] || '');
      if (getCount === 1) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('id: evt-1\ndata: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n\n');
        res.end(); // 첫 스트림 종료 → 재연결 유도
      } else if (getCount === 2) {
        res.writeHead(503).end(); // 두 번째 실패 → 백오프 증가 유도
      } else if (getCount === 3) {
        res.writeHead(404).end(); // 세션 만료 → 재초기화 유도
      } else {
        res.writeHead(405).end(); // 새 세션에서는 405 → 조용히 종료
      }
      return;
    }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'sid-' + ++inits);
      return sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-11-25' }));
    }
    if (msg.method === 'tools/list') return sendJson(res, rpcResult(msg.id, { tools: [] }));
    res.writeHead(202).end();
  });

  const client = createMcpClient({
    entry: { url: origin }, fetch,
    listenBaseMs: 30, listenMaxMs: 120,
    onToolsChanged: () => { changed += 1; }
  });
  t.after(() => client.close());
  await client.list();
  await poll(() => inits >= 2 && getCount >= 4);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(getCount, 4, '405 응답 뒤에는 더 이상 재연결하지 않아야 한다');
  assert.equal(changed, 1);
  assert.equal(lastIds[1], 'evt-1');
  assert.equal(lastIds[2], 'evt-1');
  // 첫 간격은 PC가 바쁘면 얼마든지 길어지므로 서로 비교하지 않는다. 두 번째는 기본 30ms의 두 배를 기다려야 한다.
  assert.ok(getTimes[2] - getTimes[1] >= 55, '재연결 간격이 늘어나야 한다');
});

test('가-7 응답 전 SSE 종료 시 id가 있으면 GET+Last-Event-ID로 이어 받고, 실패하거나 id가 없어도 쓰기 도구는 재호출하지 않는다', { timeout: 6000 }, async (t) => {
  const posts = new Map();
  const resumeIds = [];
  let pendingId = null;
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') {
      const lid = req.headers['last-event-id'];
      if (!lid) { res.writeHead(405).end(); return; }
      resumeIds.push(lid);
      if (lid === 'ok-write' || lid === 'ok-read') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('id: done\ndata: ' + JSON.stringify(rpcResult(pendingId, { content: [{ type: 'text', text: 'resumed:' + lid }] })) + '\n\n');
        res.end();
      } else if (lid === 'hang-write') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.flushHeaders();
      } else {
        res.writeHead(500).end();
      }
      return;
    }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') return sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-11-25' }));
    if (msg.method === 'tools/call') {
      const name = msg.params.name;
      posts.set(name, (posts.get(name) || 0) + 1);
      pendingId = msg.id;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (name !== 'no-id-write') res.write('id: ' + name + '\ndata:\n\n');
      res.end(); // 도구 응답 전에 SSE 종료
      return;
    }
    res.writeHead(202).end();
  });

  const client = createMcpClient({ entry: { url: origin }, fetch, connectTimeoutMs: 1000, callTimeoutMs: 250 });
  t.after(() => client.close());

  const resumedWrite = await client.call('ok-write', {}, { read: false });
  assert.equal(resumedWrite.content[0].text, 'resumed:ok-write');
  assert.equal(posts.get('ok-write'), 1);

  const resumedRead = await client.call('ok-read', {}, { read: true });
  assert.equal(resumedRead.content[0].text, 'resumed:ok-read');
  assert.equal(posts.get('ok-read'), 1);

  await assert.rejects(client.call('fail-write', {}, { read: false }), /실행됐는지 확인이 안 돼\. 그쪽 화면에서 먼저 확인해 줘/);
  assert.equal(posts.get('fail-write'), 1);

  await assert.rejects(client.call('no-id-write', {}, { read: false }), /실행됐는지 확인이 안 돼\. 그쪽 화면에서 먼저 확인해 줘/);
  assert.equal(posts.get('no-id-write'), 1);

  const started = Date.now();
  await assert.rejects(client.call('hang-write', {}, { read: false }), /실행됐는지 확인이 안 돼\. 그쪽 화면에서 먼저 확인해 줘/);
  assert.ok(Date.now() - started < 1000, '이어 받기도 원래 제한 시간 안에서 끝나야 한다');
  assert.equal(posts.get('hang-write'), 1);
  assert.deepEqual(resumeIds, ['ok-write', 'ok-read', 'fail-write', 'hang-write']);
});

test('가-8 list() 전체에 절대 마감 시간이 적용된다', { timeout: 5000 }, async (t) => {
  let page = 0;
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') { res.writeHead(405).end(); return; }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') return sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-11-25' }));
    if (msg.method === 'tools/list') {
      await new Promise((r) => setTimeout(r, 70));
      page += 1;
      return sendJson(res, rpcResult(msg.id, { tools: [{ name: 't' + page }], nextCursor: 'c' + page }));
    }
    res.writeHead(202).end();
  });
  const client = createMcpClient({ entry: { url: origin }, fetch, connectTimeoutMs: 500, listTimeoutMs: 160 });
  t.after(() => client.close());
  await assert.rejects(client.list(), { name: 'TimeoutError' });
  assert.ok(page < 10, '페이지가 끝나기 전에 전체 마감으로 중단되어야 한다');
});

test('가-9 stdio 정상 종료 시 부모와 손자 프로세스를 함께 끝낸다', { timeout: 30000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-tree-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pidFile = path.join(dir, 'pids.json');
  const client = createMcpClient({ entry: { command: process.execPath, args: [fixture, 'grandchild', pidFile] } });
  assert.equal((await client.list())[0].name, 'echo');
  const { parent, grandchild } = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.equal(alive(parent), true);
  assert.equal(alive(grandchild), true);
  client.close();
  await poll(() => !alive(parent) && !alive(grandchild), 500, 40);
  assert.equal(alive(parent), false);
  assert.equal(alive(grandchild), false);
});
