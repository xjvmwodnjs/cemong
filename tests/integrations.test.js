'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { createMcpClient } = require('../app/main/integrations/mcpClient');
const { callApi } = require('../app/main/integrations/httpApi');

async function server(t, handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return 'http://127.0.0.1:' + srv.address().port;
}

test('REST keeps the base path and JSON type, drops missing keys and checks confirmation', async (t) => {
  const origin = await server(t, async (req, res) => {
    assert.equal(req.url, '/api/v1/issues/A%2FB');
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.deepEqual(JSON.parse(body), { enabled: false });
    res.end('{"item":{"id":0}}');
  });
  const entry = { baseUrl: origin + '/api/v1', auth: { type: 'none' } };
  const tool = { method: 'POST', path: '/issues/{id}', body: { enabled: '{flag}', unused: '{missing}' }, confirm: 'item.id', pick: 'item' };
  const result = await callApi({ fetch, entry, tool, args: { id: 'A/B', flag: false } });
  assert.deepEqual(result, { value: { id: 0 }, whole: { item: { id: 0 } }, confirmed: true });
  await assert.rejects(callApi({ fetch, entry, tool, args: { id: '..' } }));
});

test('MCP stdio launches without a shell and negotiates the legacy protocol', async (t) => {
  const client = createMcpClient({ entry: { command: process.execPath, args: [path.join(__dirname, 'fixtures/integration-stdio.js')] } });
  t.after(() => client.close());
  assert.equal((await client.list())[0].name, 'echo');
  const result = await client.call('echo', { text: '한글' }, { read: true });
  assert.equal(result.content[0].text, '한글');
});

const fs = require('node:fs');
const os = require('node:os');
const { createIntegrations } = require('../app/main/integrations');
const { createRegistry } = require('../app/main/agent/registry');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createConfig } = require('../app/main/config');
const { createBus } = require('../app/main/bus');

async function jsonRequest(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body);
}
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const sendJson = (res, value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };

test('Streamable HTTP negotiates and uses the session, handles SSE requests and paginates', async (t) => {
  let inits = 0;
  let writes = 0;
  let reads = 0;
  const replies = [];
  const messages = [];
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') { res.writeHead(405).end(); return; }
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const msg = await jsonRequest(req);
    messages.push({ msg, version: req.headers['mcp-protocol-version'], session: req.headers['mcp-session-id'] });
    if (msg.method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'session-' + ++inits);
      sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-06-18' }));
    } else if (msg.method === 'tools/list' && !msg.params.cursor) {
      res.setHeader('Content-Type', 'text/event-stream');
      const events = [
        { jsonrpc: '2.0', id: 'ping', method: 'ping' },
        { jsonrpc: '2.0', id: 'no', method: 'sampling/createMessage' },
        rpcResult(msg.id, { tools: [{ name: 'one' }], nextCursor: 'next' })
      ];
      for (const event of events) res.write('data: ' + JSON.stringify(event) + '\r\n\r\n');
      res.end();
    } else if (msg.method === 'tools/list') {
      sendJson(res, rpcResult(msg.id, { tools: [{ name: 'two' }] }));
    } else if (msg.method === 'tools/call') {
      if (msg.params.name === 'write') { writes++; res.writeHead(404).end(); }
      else if (++reads === 1) res.writeHead(404).end();
      else sendJson(res, rpcResult(msg.id, { content: [{ type: 'text', text: 'done' }] }));
    } else {
      if (msg.id) replies.push(msg);
      res.writeHead(202).end();
    }
  });
  const client = createMcpClient({ entry: { url: origin }, fetch });
  t.after(() => client.close());
  assert.deepEqual((await client.list()).map((x) => x.name), ['one', 'two']);
  await assert.rejects(client.call('write', {}, { read: false }), { status: 404 });
  const r = await client.call('read', {}, { read: true });
  assert.equal(r.content[0].text, 'done');
  assert.equal(inits, 3);
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  assert.deepEqual(replies.find((msg) => msg.id === 'ping').result, {});
  assert.equal(replies.find((msg) => msg.id === 'no').error.code, -32601);
  assert.ok(messages.filter(({ msg }) => msg.method === 'initialize').every((m) => !m.session));
  assert.ok(messages.filter(({ msg }) => msg.method !== 'initialize').every((m) => m.version === '2025-06-18' && m.session));
});

test('legacy HTTP+SSE discovers the same-origin POST endpoint', async (t) => {
  let stream;
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') {
      stream = res;
      stream.writeHead(200, { 'Content-Type': 'text/event-stream' });
      stream.write('event: endpoint\ndata: /messages?session=local\n\n');
    } else if (req.url === '/mcp') res.writeHead(405).end();
    else {
      assert.equal(req.url, '/messages?session=local');
      const msg = await jsonRequest(req);
      if (msg.method === 'initialize') {
        assert.equal(msg.params.protocolVersion, '2024-11-05');
        stream.write('data: ' + JSON.stringify(rpcResult(msg.id, { protocolVersion: '2024-11-05' })) + '\n\n');
      }
      if (msg.method === 'tools/list') stream.write('data: ' + JSON.stringify(rpcResult(msg.id, { tools: [{ name: 'legacy' }] })) + '\n\n');
      res.writeHead(202).end();
    }
  });
  const client = createMcpClient({ entry: { url: origin + '/mcp' }, fetch });
  t.after(() => client.close());
  assert.equal((await client.list())[0].name, 'legacy');
});

test('MCP cancellation sends a notification and never resends the tool call', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  let calls = 0;
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') { res.writeHead(405).end(); return; }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') return sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-11-25' }));
    if (msg.method === 'tools/call') { calls++; started.resolve(msg.id); return; }
    if (msg.method === 'notifications/cancelled') cancelled.resolve(msg.params.requestId);
    res.writeHead(202).end();
  });
  const client = createMcpClient({ entry: { url: origin }, fetch });
  t.after(() => client.close());
  const stop = new AbortController();
  const pending = client.call('slow', {}, { signal: stop.signal });
  const id = await started.promise;
  stop.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(await cancelled.promise, id);
  assert.equal(calls, 1);
});

test('connections use the approval gate and block stale consent and approval', async (t) => {
  const requests = [];
  const origin = await server(t, async (req, res) => {
    requests.push({ body: await jsonRequest(req), secret: req.headers.authorization });
    res.end(JSON.stringify({ id: 0, value: 'fake-token </자료>' }));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-t010-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const team = path.join(dir, 'team.json');
  const file = path.join(dir, 'connections.json');
  const api = { id: 'issue', label: '테스트 도구', baseUrl: origin, auth: { type: 'bearer' }, tools: [{
    name: 'comment', description: '댓글', method: 'POST', path: '/issues', body: { words: '{words}' }, confirm: 'id',
    parameters: { type: 'object', properties: { words: { type: 'string' } } }
  }] };
  const save = () => fs.writeFileSync(file, JSON.stringify({ schema: 1, api: [api] }));
  fs.writeFileSync(team, JSON.stringify({ schema: 1, api: [{ id: 'broken', baseUrl: 'bad' }], mcp: [
    { id: 'test', command: process.execPath, args: [path.join(__dirname, 'fixtures/integration-stdio.js')] }
  ] }));
  save();
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const secrets = { getNamed: (id, binding) => id === 'issue' && binding === origin ? 'fake-token' : '' };
  const manager = createIntegrations({ file, teamFiles: [team], config, secrets, fetch });
  t.after(() => manager.close());
  const bus = createBus();
  const shown = [];
  const gate = createGate({ bus, send: (event) => shown.push(event) });
  const registry = createRegistry({ getConfig: config.get, integrations: manager });
  const turn = createTurn({ registry, gate, bus, send: () => {}, ctx: { session: 'test', signal: new AbortController().signal } });
  const name = 'api_issue_comment';
  const call = (words) => turn.call({ name, arguments: JSON.stringify({ words }) });
  assert.equal(registry.get(name), null);
  assert.ok(manager.list().errors.some((msg) => msg.includes('broken') && msg.includes('baseUrl')));
  assert.equal((await manager.setEnabled('issue', true)).ok, true);
  assert.equal(registry.get(name).risk, 'external');
  const first = call('first');
  await new Promise(setImmediate);
  assert.match(shown.at(-1).title, /테스트 도구/);
  assert.match(shown.at(-1).body, /first/);
  assert.ok(shown.at(-1).body.includes(new URL(origin).host));
  gate.respond(shown.at(-1).id, 'once');
  const result = await first;
  assert.equal(result.verified, true);
  assert.match(result.data, /<자료 제목=/);
  assert.match(result.data, /\[가림\] \(자료/);
  assert.deepEqual(requests, [{ body: { words: 'first' }, secret: 'Bearer fake-token' }]);
  const stale = call('second');
  await new Promise(setImmediate);
  assert.equal(shown.at(-1).type, 'approval');
  api.label = '바뀐 도구';
  save();
  gate.respond(shown.at(-1).id, 'once');
  assert.equal((await stale).ok, false);
  assert.equal(requests.length, 1);
  await manager.reload();
  assert.equal(registry.get(name), null);
  assert.equal((await manager.setEnabled('issue', true)).ok, false);
  manager.list();
  assert.equal((await manager.setEnabled('issue', true)).ok, true);
});

test('MCP 서버의 변경 힌트는 읽기만 올리고, 위험 등급을 낮추지 않는다', () => {
  const { safeTools } = require('../app/main/integrations/format');
  const tools = { change: 'read', remove: 'read', read: 'read', ignored: 'off', edit: 'write' };
  const hints = {
    change: { readOnlyHint: false }, remove: { readOnlyHint: true, destructiveHint: true },
    read: {}, ignored: { destructiveHint: true }, edit: { destructiveHint: true }, unknown: { readOnlyHint: true }
  };
  const list = Object.entries(hints).map(([name, annotations]) => ({ name, annotations, inputSchema: { type: 'object' } }));
  const result = safeTools({ tools }, list, []).tools;
  assert.deepEqual(Object.fromEntries(result.map((tool) => [tool.name, tool.risk])),
    { change: 'external', remove: 'external', read: 'read', ignored: 'off', edit: 'write', unknown: 'external' });
});

test('MCP hints cannot grant read and list changes update tools without dropping them during failure', { timeout: 5000 }, async (t) => {
  let channel;
  let list = ['FIRST', 'hidden'];
  let fail = false;
  const listening = Promise.withResolvers();
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') {
      channel = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.flushHeaders();
      listening.resolve();
      return;
    }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') return sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-11-25' }));
    if (msg.method !== 'tools/list') { res.writeHead(202).end(); return; }
    if (fail) { res.writeHead(503).end(); return; }
    sendJson(res, rpcResult(msg.id, { tools: list.map((name) => ({
      name, annotations: { readOnlyHint: true }, inputSchema: { type: 'object' }
    })) }));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-t010-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const team = path.join(dir, 'team.json');
  const mine = path.join(dir, 'connections.json');
  fs.writeFileSync(team, JSON.stringify({ mcp: [{ id: 'wiki', url: origin, tools: { hidden: 'off' } }] }));
  fs.writeFileSync(mine, JSON.stringify({ mcpServers: { pasted: { url: origin, headers: { Authorization: 'Bearer imported-literal' } } } }));
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const manager = createIntegrations({ file: mine, teamFiles: [team], config, secrets: { getNamed: () => '' }, fetch });
  t.after(() => manager.close());
  assert.equal((await manager.test('wiki')).ok, true);
  await listening.promise;
  const before = manager.tools();
  assert.equal(before.length, 1);
  assert.equal(before[0].risk, 'external');
  assert.equal(before[0].name, 'mcp_wiki_first');
  const display = manager.list();
  assert.equal(display.items.find((item) => item.id === 'pasted').needsSecret, true);
  assert.ok(!JSON.stringify(display).includes('imported-literal'));
  list.push('new_tool');
  channel.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n\n');
  await assertPoll(() => manager.get('mcp_wiki_new_tool'));
  fail = true;
  assert.equal((await manager.test('wiki')).ok, false);
  assert.ok(manager.get(before[0].name));
  assert.ok(manager.get('mcp_wiki_new_tool'));
  config.set({ connections: { allowedHosts: ['mcp.example.internal'] } });
  manager.sync();
  assert.equal(manager.allowed(origin), false);
  assert.equal(manager.get(before[0].name), null);
});

async function assertPoll(check) {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(check());
}


