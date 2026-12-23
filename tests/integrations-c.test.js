'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: tick } = require('node:timers/promises');
const { createIntegrations } = require('../app/main/integrations');
const { loadConnections, hash } = require('../app/main/integrations/schema');
const { safeTools } = require('../app/main/integrations/format');
const { validateArgs } = require('../app/main/agent/registry');
const { createOpenCodeEngine } = require('../app/main/opencode/engine');
const { createConfig, DEFAULTS } = require('../app/main/config');

function temp(t, cleanup = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-t014-'));
  t.after(async () => {
    await cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function manager(t, data, fetch, secrets = { getNamed: () => '' }) {
  const dir = temp(t);
  const team = path.join(dir, 'team.json');
  const file = path.join(dir, 'mine.json');
  const save = () => fs.writeFileSync(team, JSON.stringify(data));
  save();
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const integrations = createIntegrations({ file, teamFiles: [team], config, secrets, fetch });
  t.after(() => integrations.close());
  return { integrations, save, load: () => loadConnections([team], file) };
}

const api = (extra = {}) => ({
  id: 'api', baseUrl: 'https://example.test/v1',
  tools: [{ name: 'lookup', description: 'Lookup', risk: 'read', path: '/items' }],
  ...extra
});

test('API test 경로가 비읽기 도구의 고정 경로나 경로 변수와 겹치면 설정 오류를 낸다', (t) => {
  const definitions = [
    ['fixed', '/items/%73tatus', '/items/status', 'write'],
    ['variable', '/items/status', '/items/{id}', 'external'],
    ['embedded', '/items/i-42.json', '/items/i-{id}.json', 'off'],
    ['read', '/items/status', '/items/{id}', 'read'],
    ['different', '/items/status/ready', '/items/{id}', 'write']
  ];
  const { integrations, load } = manager(t, { api: definitions.map(([id, check, path, risk]) =>
    api({ id, test: check, tools: [{ name: 'tool', description: 'Tool', path, risk }] })) },
  () => assert.fail('No request expected'));
  assert.deepEqual([...load().entries.keys()], ['read', 'different']);
  assert.equal(integrations.list().errors.filter((msg) => /test.*tool.*겹쳐/.test(msg)).length, 3);
});

test('목록과 warmUp은 실패한 API 자동 확인을 반복하지 않고 수동 확인은 다시 시도한다', async (t) => {
  let calls = 0;
  const { integrations } = manager(t, { api: [api({ test: '/health' })] }, async () => {
    calls++;
    return new Response(null, { status: 503 });
  });
  const clock = t.mock.method(Date, 'now', () => 1000);
  integrations.list();
  await Promise.all([integrations.warmUp(), integrations.warmUp()]);
  assert.equal(integrations.list().items[0].status, 'error');
  clock.mock.mockImplementation(() => 5000);
  await integrations.warmUp();
  integrations.list();
  assert.equal(calls, 1);
  assert.equal((await integrations.test('api')).ok, false);
  assert.equal(calls, 2);
});

function testSecrets(file) {
  // 키트에는 node_modules가 없으므로 electron 모듈 이름 자체를 가짜로 이어 준다.
  const Module = require('node:module');
  const key = 'electron-test-stub';
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (name, ...rest) { return name === 'electron' ? key : resolve.call(this, name, ...rest); };
  const previous = require.cache[key];
  require.cache[key] = { exports: { safeStorage: {
    encryptString: (text) => Buffer.from(text),
    decryptString: (data) => data.toString(),
    isEncryptionAvailable: () => true
  } } };
  try {
    return require('../app/main/secrets').createSecrets(file);
  } finally {
    Module._resolveFilename = resolve;
    if (previous) require.cache[key] = previous;
    else delete require.cache[key];
  }
}

test('비밀값은 정규화한 전체 주소와 stdio 명령·인자에 묶인다', async (t) => {
  const secretStore = testSecrets(path.join(temp(t), 'secrets'));
  const remoteApi = api({ baseUrl: 'https://EXAMPLE.test:443/old/../v1', auth: { type: 'bearer' } });
  const remoteMcp = { id: 'remote', url: 'https://example.test/mcp/one', auth: { type: 'bearer' } };
  const stdio = { id: 'stdio', command: 'mcp.exe', args: ['one'], secretEnv: ['TOKEN'] };
  const calls = [];
  const { integrations, save, load } = manager(t, { api: [remoteApi], mcp: [remoteMcp, stdio] }, async (url, options) => {
    calls.push([url, options.headers.Authorization]);
    return new Response(null);
  }, secretStore);
  let entries = load().entries;
  secretStore.setNamed('api:Authorization', entries.get('api').binding, 'secret-one');
  secretStore.setNamed('remote:Authorization', entries.get('remote').binding, 'secret-two');
  secretStore.setNamed('stdio:TOKEN', entries.get('stdio').binding, 'secret-three');
  remoteApi.baseUrl = 'https://example.test/v1';
  save();
  assert.equal((await integrations.test('api')).ok, true);
  assert.deepEqual(calls, [['https://example.test/v1', 'Bearer secret-one']]);
  remoteApi.baseUrl = 'https://example.test/v2';
  remoteMcp.url = 'https://example.test/mcp/two';
  stdio.args = ['two'];
  save();
  await integrations.reload();
  entries = load().entries;
  assert.equal(secretStore.getNamed('stdio:TOKEN', entries.get('stdio').binding), '');
  const message = '주소가 바뀌어서 비밀값을 다시 넣어 줘';
  for (const item of integrations.list().items) {
    assert.equal(item.hasSecret, false);
    assert.equal(item.error, message);
    assert.deepEqual(await integrations.test(item.id), { ok: false, error: message });
  }
  await integrations.warmUp();
  assert.equal(calls.length, 1);
  assert.equal((await integrations.setSecret('api', 'secret-new')).ok, true);
  assert.equal((await integrations.test('api')).ok, true);
  assert.deepEqual(calls.at(-1), ['https://example.test/v2', 'Bearer secret-new']);
});

test('옛 SSE endpoint와 Basic 비밀값의 원문·인코딩을 도구 결과에서 가린다', async (t) => {
  const raw = '%6cocal%2btoken';
  const decoded = 'local+token';
  const basic = 'example-user:example+password';
  const encoded = encodeURIComponent(basic);
  const base64 = Buffer.from(basic).toString('base64');
  const leaks = [raw, decoded, basic, encoded, base64];
  const send = (channel, value) => channel.enqueue(Buffer.from(value));
  let channel;
  const secretStore = testSecrets(path.join(temp(t), 'secrets'));
  const { integrations, load } = manager(t, { mcp: [{
    id: 'legacy', url: 'https://example.test/mcp', tools: { echo: 'read' }, auth: { type: 'basic' }
  }] }, async (url, options) => {
    assert.equal(options.headers.Authorization, 'Basic ' + base64);
    if (options.method === 'GET') {
      return new Response(new ReadableStream({
        start(controller) {
          channel = controller;
          options.signal.addEventListener('abort', () => controller.close(), { once: true });
          send(channel, 'event: endpoint\ndata: /messages?session=' + raw + '&short=abc\n\n');
        }
      }), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (new URL(url).pathname === '/mcp') return new Response(null, { status: 405 });
    const msg = JSON.parse(options.body);
    const result = {
      initialize: { protocolVersion: '2024-11-05' },
      'tools/list': { tools: [{ name: 'echo', description: raw + ' ' + decoded, inputSchema: { type: 'object' } }] },
      'tools/call': { content: [{ type: 'text', text: [...leaks, 'abc'].join(' | ') }] }
    }[msg.method];
    if (msg.id !== undefined) send(channel, 'data: ' + JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n\n');
    return new Response(null, { status: 202 });
  }, secretStore);
  secretStore.setNamed('legacy:Authorization', load().entries.get('legacy').binding, basic);
  await integrations.warmUp();
  const tool = integrations.get('mcp_legacy_echo');
  assert.equal(tool.description, '[가림] [가림]');
  const result = await tool.run({}, {});
  assert.equal(result.ok, true);
  assert.match(result.data, /\[가림\]( \| \[가림\]){4} \| abc/);
  for (const value of leaks) assert.ok(!result.data.includes(value));
});

function engine(t, { run, reap = async () => {}, specs = () => [], make, mode = 'cli' }) {
  const config = structuredClone(DEFAULTS);
  Object.assign(config.opencode, { model: 'company/model', allowedProviders: ['company'], transport: mode, maxCallsPerMinute: 0 });
  const instance = createOpenCodeEngine({
    getConfig: () => config, registry: { specs }, dir: temp(t, () => instance.close()), locate: () => 'opencode.exe', reap,
    run: run || (async () => ({ out: '2.0.0' })), transports: { cli: make, server: make }
  });
  return instance;
}

const chat = (engine) => engine.chat({ messages: [{ content: '테스트' }] });

test('버전 조회나 이전 프로세스 정리 중 close하면 새 MCP 리스너나 실행기를 열지 않는다', { timeout: 5000 }, async (t) => {
  for (const step of ['version', 'reap']) {
    const entered = Promise.withResolvers();
    const gate = Promise.withResolvers();
    const pause = async () => { entered.resolve(); await gate.promise; };
    const instance = engine(t, {
      run: async () => { if (step === 'version') await pause(); return { out: '2.0.0' }; },
      reap: async () => { if (step === 'reap') await pause(); },
      make: () => assert.fail('Transport must not start')
    });
    const request = assert.rejects(chat(instance), { kind: 'closed' });
    await entered.promise;
    let closed = false;
    const closing = instance.close().then(() => { closed = true; });
    await tick();
    gate.resolve();
    assert.equal(closed, false);
    await Promise.all([closing, request]);
  }
});

test('close는 시작 중인 CLI와 MCP 리스너를 모두 정리할 때까지 기다린다', { timeout: 5000 }, async (t) => {
  const entered = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let live = false;
  const instance = engine(t, {
    make: ({ env }) => ({
      async start() {
        entered.resolve(JSON.parse(env.OPENCODE_CONFIG_CONTENT).mcp.cemong.url);
        await gate.promise;
        live = true;
      },
      async close() { live = false; },
      prompt: () => assert.fail('Prompt must not run')
    })
  });
  const request = assert.rejects(chat(instance), { kind: 'closed' });
  const url = await entered.promise;
  let closed = false;
  const closing = instance.close().then(() => { closed = true; });
  await tick();
  gate.resolve();
  assert.equal(closed, false);
  await Promise.all([closing, request]);
  assert.equal(live, false);
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(1000) }));
});

test('MCP listen 완료 전에 close해도 실행기를 만들지 않고 리스너를 정리한다', { timeout: 5000 }, async (t) => {
  const createServer = http.createServer;
  let instance;
  let listener;
  let closing;
  t.mock.method(http, 'createServer', (...args) => {
    listener = createServer(...args);
    const listen = listener.listen;
    listener.listen = (...options) => {
      const result = listen.apply(listener, options);
      closing = instance.close();
      return result;
    };
    return listener;
  });
  instance = engine(t, { make: () => assert.fail('Transport must not start') });
  await assert.rejects(chat(instance), { kind: 'closed' });
  await closing;
  assert.equal(listener.listening, false);
});

test('도구와 schema 배열 순서만 바뀌면 목록 해시와 엔진 실행기가 유지된다', async (t) => {
  const parameters = {
    type: 'object', required: ['x', 'y'],
    properties: { x: { type: ['string', 'null'], enum: ['a', 'b'] } }
  };
  const tools = [{ name: 'z', inputSchema: parameters }, { name: 'a', inputSchema: { type: 'object' } }];
  const toSpecs = (entries) => entries.map(({ name, inputSchema }) => ({ function: { name, parameters: inputSchema } }));
  const before = hash(safeTools({ tools: {} }, tools, []).tools);
  let starts = 0;
  const instance = engine(t, {
    specs: () => toSpecs(tools),
    make: () => ({
      alive: () => true,
      async start() { starts++; },
      async prompt() { return { sessionId: 'session', text: 'ok' }; },
      async remove() {},
      async close() {}
    })
  });
  await chat(instance);
  tools.reverse();
  parameters.required.reverse();
  parameters.properties.x.type.reverse();
  parameters.properties.x.enum.reverse();
  assert.equal(hash(safeTools({ tools: {} }, tools, []).tools), before);
  await chat(instance);
  assert.equal(starts, 1);
  parameters.properties.x.enum.push('c');
  assert.notEqual(hash(safeTools({ tools: {} }, tools, []).tools), before);
  await chat(instance);
  assert.equal(starts, 2);
});

test('소수 timeoutSec을 반올림해서 API 확인과 호출에 전달한다', async (t) => {
  const timeout = t.mock.method(AbortSignal, 'timeout');
  const { integrations } = manager(t, { api: [api({ timeoutSec: 1.0006 })] }, async () => new Response('{}'));
  assert.equal((await integrations.test('api')).ok, true);
  assert.equal((await integrations.get('api_api_lookup').run({}, {})).ok, true);
  assert.deepEqual(timeout.mock.calls.map(({ arguments: args }) => args), [[1001], [1001]]);
});

test('properties를 생략한 객체도 required를 검사하고 제공한 값은 보존한다', () => {
  const schema = { type: 'object', required: ['id', 'toString'] };
  assert.deepEqual(validateArgs(schema, '{}'), { ok: false, error: 'id 값이 필요해' });
  assert.deepEqual(validateArgs(schema, '{"id":0}'), { ok: false, error: 'toString 값이 필요해' });
  const args = { id: 0, toString: false, extra: 'keep' };
  assert.deepEqual(validateArgs(schema, args), { ok: true, args });
});

test('붙여 넣은 비밀값 안내는 비밀값을 넣고 나면 사라진다', () => {
  const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const { createIntegrations } = require('../app/main/integrations');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-notice-'));
  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, JSON.stringify({ mcp: { wiki: { type: 'remote', url: 'https://mcp.example.internal/mcp', headers: { Authorization: 'Bearer {env:WIKI_TOKEN}' } } } }));
  const saved = new Map();
  const secrets = { getNamed: (k) => saved.get(k) || '', hasNamed: (k) => saved.has(k), setNamed: (k, v) => { saved.set(k, v); return { ok: true }; }, hasNamedAtDifferentBinding: () => false };
  const integrations = createIntegrations({
    file, secrets, fetch: async () => { throw new Error('부르면 안 됨'); },
    config: { get: () => ({ capabilities: { connections: true }, connections: { disabled: [], enabledMine: [], allowedHosts: [] } }), set() {}, policy: () => ({}) }
  });
  try {
    assert.equal(integrations.list().errors.length, 1);
    integrations.setSecret('wiki', 'practice-value-123');
    assert.deepEqual(integrations.list().errors, []);
  } finally { integrations.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('비밀값 파일이 깨져도 새 비밀값을 저장할 수 있고, 깨진 파일은 따로 남는다', () => {
  const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-secret-'));
  try {
    const file = path.join(dir, 'secret.bin');
    assert.equal(testSecrets(file).setNamed('a', 'https://a.example.internal', 'value-12345').ok, true);
    const named = fs.readdirSync(dir).find((n) => n !== 'secret.bin');
    fs.writeFileSync(path.join(dir, named), '깨진 내용');
    const secrets = testSecrets(file);
    assert.equal(secrets.setNamed('b', 'https://b.example.internal', 'value-67890').ok, true);
    assert.equal(secrets.getNamed('b', 'https://b.example.internal'), 'value-67890');
    assert.ok(fs.existsSync(path.join(dir, named + '.broken')));
    secrets.clearAll();
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
