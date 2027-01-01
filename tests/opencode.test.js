'use strict';
// OpenCode 연결부. 진짜 OpenCode나 AI 없이, 가짜 통로로 규칙이 지켜지는지 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createMcpServer } = require('../app/main/opencode/mcpServer');
const { createOpenCodeEngine } = require('../app/main/opencode/engine');
const { createCliTransport, parseLine } = require('../app/main/opencode/cli');
const { reapOrphan } = require('../app/main/opencode/server');
const { createPacer } = require('../app/main/opencode/pacer');
const { checkModel, buildInlineConfig, buildEnv } = require('../app/main/opencode/settings');
const { classify, EngineError } = require('../app/main/opencode/errors');
const { createGate } = require('../app/main/agent/gate');
const { createBus } = require('../app/main/bus');
const { openStore } = require('../app/main/store/db');
const { DEFAULTS } = require('../app/main/config');

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(check) { for (let i = 0; i < 400; i += 1) { if (check()) return; await tick(); } throw new Error('기다리던 일이 안 일어났다'); }

// 도구 하나짜리 엔진. script가 가짜 모델 노릇을 하고, 도구는 진짜처럼 MCP로 부른다.
function setup(t, { script, major = 2, serverFails = false, startGate = null, removeFails = 0, edit = () => {}, decide = 'once' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-oc-test-'));
  const store = openStore(':memory:');
  const config = structuredClone(DEFAULTS);
  Object.assign(config.opencode, { model: 'company/glm', allowedProviders: ['company'] });
  edit(config);
  const log = { events: [], runs: [], prompts: [], removed: [], attempted: [], closed: 0, made: [], env: null };
  const bus = createBus();
  let gate;
  const send = (e) => { log.events.push(e); if (e.type === 'approval' && decide) setTimeout(() => gate.respond(e.id, decide), 5); };
  gate = createGate({ bus, send });
  const tool = { name: 'send_it', label: '보내기', risk: 'external', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, run: async (a) => { log.runs.push(a.text); return { ok: true, verified: true, summary: '보냈어' }; } };
  const registry = { get: (n) => (n === tool.name ? tool : null), specs: () => [{ function: tool }] };
  let n = 0;
  const factory = (kind) => (o) => {
    log.made.push(kind);
    log.env = o.env;
    let live = true;
    return {
      kind, alive: () => live,
      async start() { if (startGate) await startGate; if (kind === 'server' && serverFails) throw new Error('no'); },
      async prompt(p) {
        const sessionId = p.sessionId || `ses_${n += 1}`;
        log.prompts.push({ ...p, sessionId: p.sessionId, given: sessionId });
        p.onEvent({ type: 'session', sessionId });
        p.onEvent({ type: 'step' });
        const mcp = JSON.parse(o.env.OPENCODE_CONFIG_CONTENT).mcp.cemong;
        const call = (args, session = sessionId) => fetch(mcp.url, { method: 'POST', headers: { ...mcp.headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_it', arguments: args, _meta: { 'ai.opencode/sessionID': session } } }) }).then((r) => r.text());
        const aborted = new Promise((_, reject) => { p.signal.addEventListener('abort', () => reject(Object.assign(p.signal.reason, { sessionId })), { once: true }); });
        aborted.catch(() => {});
        const text = await Promise.race([script({ call, ...p }), aborted]);
        return { sessionId, text: text || '응!', finish: 'stop' };
      },
      async remove(id) { log.attempted.push(id); if (removeFails > 0) { removeFails -= 1; throw new Error('busy'); } log.removed.push(id); },
      async close() { live = false; log.closed += 1; }
    };
  };
  const engine = createOpenCodeEngine({
    getConfig: () => config, registry, gate, store, bus, baseCtx: { store }, dir,
    locate: () => 'opencode.exe', run: async () => ({ out: `${major}.0.0` }), reap: async () => false,
    transports: { cli: factory('cli'), server: factory('server') }
  });
  t.after(async () => { await engine.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { engine, log, send, config, store, dir, gate };
}

test('도구 서버: 암호표가 없거나 웹 페이지에서 온 요청은 거절한다', async (t) => {
  let calls = 0;
  const mcp = createMcpServer({ listTools: () => [{ name: 'a' }], onCall: async () => { calls += 1; return 'ok'; } });
  t.after(() => mcp.stop());
  const { url, token } = await mcp.start();
  const post = (headers, body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'a' } }) => fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal(new URL(url).hostname, '127.0.0.1');
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ authorization: 'Bearer x' })).status, 401);
  assert.equal((await post({ authorization: `Bearer ${token}`, origin: 'https://evil.example' })).status, 403);
  assert.equal(calls, 0);
  const good = await post({ authorization: `Bearer ${token}` });
  assert.match(await good.text(), /"text":"ok"/);
  const list = await post({ authorization: `Bearer ${token}` }, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual((await list.json()).result.tools, [{ name: 'a' }]);
});

test('승인하면 한 번 실행하고, 거절하면 실행하지 않는다', async (t) => {
  const yes = setup(t, { script: async ({ call }) => { assert.match(await call({ text: '가' }), /보냈어/); return '보냈어!'; } });
  assert.deepEqual(await yes.engine.run({ text: '보내줘', send: yes.send }), { ok: true, content: '보냈어!' });
  assert.deepEqual(yes.log.runs, ['가']);
  const no = setup(t, { decide: 'deny', script: async ({ call }) => { assert.match(await call({ text: '가' }), /denied/); return '안 했어.'; } });
  await no.engine.run({ text: '보내줘', send: no.send });
  assert.deepEqual(no.log.runs, []);
});

test('진행 중인 대화가 아니면 도구를 못 쓴다', async (t) => {
  let late;
  const s = setup(t, { script: async ({ call }) => { late = call; assert.match(await call({ text: '남' }, 'ses_other'), /쓸 수 없다/); return '응'; } });
  await s.engine.run({ text: '안녕', send: s.send });
  assert.match(await late({ text: '늦음' }), /쓸 수 없다/); // 대화가 끝난 뒤
  let inText;
  const w = setup(t, { script: async ({ call }) => { inText = await call({ text: '글' }); return '정리'; } });
  await w.engine.chat({ messages: [{ content: '정리해줘' }] }); // 글 정리용은 도구가 없다
  assert.match(inText, /쓸 수 없다/);
  assert.deepEqual([...s.log.runs, ...w.log.runs], []);
});

test('승인을 기다리다 멈추면 실행되지 않고, 그 세션은 버린다', async (t) => {
  const s = setup(t, { decide: null, script: async ({ call }) => { await call({ text: '가' }); return '응'; } });
  const job = s.engine.run({ text: '보내줘', send: s.send });
  await until(() => s.log.events.some((e) => e.type === 'approval'));
  const card = s.log.events.find((e) => e.type === 'approval');
  assert.equal(s.engine.stop(), true);
  assert.deepEqual(await job, { ok: true, stopped: true });
  assert.equal(s.gate.respond(card.id, 'once'), false); // 늦게 눌러도 소용없다
  await until(() => s.log.removed.length);
  assert.deepEqual([s.log.runs, s.log.removed, s.engine.busy()], [[], ['ses_1'], false]);
});

test('한도에 걸리면 잠시 아예 부르지 않는다', async (t) => {
  const s = setup(t, { script: async () => { throw new EngineError('한도', 'limit'); } });
  await s.engine.run({ text: '하나', send: s.send });
  const second = await s.engine.run({ text: '둘', send: s.send });
  assert.match(second.error, /초 뒤/);
  assert.equal(s.log.prompts.length, 1);
  assert.ok(s.engine.stats().coolMs > 50000);
});

test('다시 부르기가 한도 때문에 반복되면 끊는다', async (t) => {
  const s = setup(t, { script: async ({ onEvent }) => { for (let i = 2; i < 9; i += 1) onEvent({ type: 'retry', attempt: i, raw: 'Rate limit exceeded' }); await tick(500); return '늦은 답'; } });
  const r = await s.engine.run({ text: '안녕', send: s.send });
  assert.equal(r.ok, false);
  assert.match(r.error, /한도/);
});

test('허용하지 않은 AI는 OpenCode를 켜지도 않는다', async (t) => {
  const s = setup(t, { script: async () => '응', edit: (c) => { c.opencode.model = 'other/free'; } });
  assert.equal((await s.engine.run({ text: '안녕', send: s.send })).ok, false);
  await assert.rejects(s.engine.chat({ messages: [{ content: '정리' }] }));
  assert.deepEqual(s.log.made, []);
  assert.equal(checkModel({ model: 'company/a/b', allowedProviders: ['company'] }).modelID, 'a/b');
  for (const model of ['', '/x', 'x/', 'x']) assert.equal(checkModel({ model, allowedProviders: ['x'] }).ok, false);
});

test('연결 방식: 2.x는 서버, 실패하거나 1.x면 명령줄로 간다', async (t) => {
  const made = async (o) => { const s = setup(t, { script: async () => '응', ...o }); const r = await s.engine.run({ text: '안녕', send: s.send }); return [r.ok, ...s.log.made]; };
  assert.deepEqual(await made({}), [true, 'server']);
  assert.deepEqual(await made({ serverFails: true }), [true, 'server', 'cli']);
  assert.deepEqual(await made({ major: 1 }), [true, 'cli']);
  assert.deepEqual(await made({ major: 1, edit: (c) => { c.opencode.transport = 'server'; } }), [false]);
});

test('같은 세션을 이어 쓰다가 20번이 되면 새로 바꾸고 옛것은 지운다', async (t) => {
  const s = setup(t, { script: async () => '응' });
  for (let i = 0; i < 21; i += 1) await s.engine.run({ text: `말 ${i}`, send: s.send });
  const ids = s.log.prompts.map((p) => p.sessionId);
  assert.equal(ids[0], undefined);
  assert.equal(ids[19], 'ses_1');
  assert.equal(ids[20], undefined);
  assert.match(s.log.prompts[20].text, /지난 대화/); // 새 세션에는 최근 대화를 옮겨 준다
  assert.doesNotMatch(s.log.prompts[5].text, /지난 대화/);
  await until(() => s.log.removed.includes('ses_1'));
});

test('OpenCode에 주는 설정: 기본 도구는 끄고, 상태 파일은 설정으로 오해받지 않는다', async (t) => {
  const c = buildInlineConfig({ model: 'company/glm', allowedProviders: ['company', 'extra'], persona: 'p', mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, tools: ['todo_add'] });
  assert.deepEqual(c.enabled_providers, ['company', 'extra']); // 허용된 곳은 모두 켜 두어, 모델만 바꿀 때 다시 켜지 않는다
  assert.deepEqual(buildInlineConfig({ model: 'company/glm', imageModel: 'other/eye', allowedProviders: ['company'], persona: 'p', mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' } }).enabled_providers, ['company']); // 허용 안 된 곳은 적혀 있어도 안 켠다
  assert.equal(c.share, 'disabled');
  assert.deepEqual(c.agent.cemong.permission, { '*': 'deny', skill: 'deny', cemong_todo_add: 'allow' }); // 이름이 비슷한 남의 도구가 끼지 못한다
  assert.deepEqual(Object.values(c.agent.cemong_text.permission), ['deny', 'deny']);
  // 2.x: 개인 지침·스킬이 섞이거나, 사용자의 다른 MCP가 덩달아 켜지거나, 몰래 AI를 더 부르지 않는다
  for (const id of ['config.instruction', 'skill', 'warming']) assert.ok(c.plugins.includes(`-opencode.${id}`), id);
  assert.deepEqual(c.policies.filter((p) => p.action === 'mcp.use'), [{ action: 'mcp.use', resource: '*', effect: 'deny' }, { action: 'mcp.use', resource: 'cemong', effect: 'allow' }]);
  assert.equal(c.compaction.background, false);
  const old = buildInlineConfig({ model: 'company/glm', allowedProviders: ['company'], persona: 'p', mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, major: 1 });
  assert.deepEqual([old.plugins, old.policies, old.compaction], [undefined, undefined, undefined]); // 1.x는 모르는 칸이다
  const env = buildEnv(c, {}, { PWD: '/x', OPENCODE_PASSWORD: 'mine', OPENCODE_SERVER_USERNAME: 'me', OPENCODE_PERMISSION: '{"*":"allow"}', NO_PROXY: 'a' });
  assert.deepEqual([env.PWD, env.OPENCODE_PASSWORD, env.OPENCODE_SERVER_USERNAME], [undefined, undefined, undefined]);
  assert.equal(env.OPENCODE_PERMISSION, undefined);
  assert.equal(env.NO_PROXY, 'a,127.0.0.1,localhost');
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
  const s = setup(t, { script: async () => '응' });
  await s.engine.run({ text: '안녕', send: s.send });
  assert.deepEqual(fs.readdirSync(s.dir).filter((f) => /^opencode\.jsonc?$/.test(f)), []);
});

test('앞 대화에서 줄 서 있던 도구는 다음 대화에서 실행되지 않는다', async (t) => {
  let first = true;
  const s = setup(t, { decide: null, script: async ({ call }) => {
    if (!first) { await tick(60); return '둘째'; }
    first = false;
    const a = call({ text: '하나' });
    await until(() => s.log.events.some((e) => e.type === 'approval'));
    call({ text: '줄 서기' }).catch(() => {});
    await a;
    return '첫째';
  } });
  const job = s.engine.run({ text: '첫째', send: s.send });
  await until(() => s.log.events.some((e) => e.type === 'approval'));
  await tick(40);
  s.engine.stop();
  await job;
  await s.engine.run({ text: '둘째', send: s.send });
  assert.equal(s.log.events.filter((e) => e.type === 'approval').length, 1);
  assert.deepEqual(s.log.runs, []);
});

test('답하는 중에 설정이 바뀌면 그 답을 끊지 않고, 다음부터 새 설정과 새 세션을 쓴다', async (t) => {
  let release;
  const s = setup(t, { script: async ({ agent }) => { if (agent === 'cemong' && !release) await new Promise((r) => { release = r; }); return '응'; } });
  const job = s.engine.run({ text: '하나', send: s.send });
  await until(() => release);
  Object.assign(s.config.opencode, { model: 'second/m', allowedProviders: ['second'] });
  await assert.rejects(s.engine.chat({ messages: [{ content: '정리' }] }), { kind: 'busy' });
  assert.equal(s.log.closed, 0);
  release();
  assert.equal((await job).ok, true);
  await s.engine.run({ text: '둘', send: s.send });
  assert.equal(s.log.closed, 1);
  assert.equal(s.log.prompts.at(-1).sessionId, undefined);
  assert.equal(JSON.parse(s.log.env.OPENCODE_CONFIG_CONTENT).model, 'second/m');
});

test('켜는 중에 멈추거나 앱을 꺼도 묻지 않고, 켜던 것도 닫는다', async (t) => {
  let open;
  const s = setup(t, { script: async () => '응', startGate: new Promise((r) => { open = r; }) });
  const job = s.engine.run({ text: '안녕', send: s.send });
  await until(() => s.log.made.length);
  s.engine.stop();
  assert.deepEqual(await job, { ok: true, stopped: true });
  await s.engine.close();
  open();
  await tick(20);
  assert.ok(s.log.closed >= 1);
  assert.equal(s.log.prompts.length, 0);
  assert.equal((await s.engine.run({ text: '또', send: s.send })).ok, false);
});

test('세션을 못 지우면 잊지 않고 다시 지운다', async (t) => {
  const s = setup(t, { script: async () => '응', removeFails: 1 });
  await s.engine.chat({ messages: [{ content: '하나' }] });
  await tick(20);
  assert.deepEqual(s.log.removed, []);
  assert.match(fs.readFileSync(path.join(s.dir, 'engine-state.json'), 'utf8'), /ses_1/);
  await s.engine.chat({ messages: [{ content: '둘' }] });
  await until(() => s.log.removed.length === 2);
});

test('전체 삭제: 켜져 있으면 바로, 꺼져 있으면 켜서라도 OpenCode에 남은 대화를 지운다', async (t) => {
  const s = setup(t, { script: async () => '응' });
  await s.engine.run({ text: '안녕', send: s.send });
  await s.engine.forgetAll();
  assert.deepEqual(s.log.removed, ['ses_1']);

  const off = setup(t, { script: async () => '응' });
  await off.engine.forgetAll();
  assert.deepEqual(off.log.made, [], '남은 대화가 없으면 켜지 않는다');
  fs.writeFileSync(path.join(off.dir, 'engine-state.json'), JSON.stringify({ server: null, sessions: ['ses_old'] }));
  await off.engine.forgetAll();
  await until(() => off.log.removed.includes('ses_old'));
  assert.equal(off.log.prompts.length, 0, 'AI는 부르지 않는다');
  await until(() => !fs.readFileSync(path.join(off.dir, 'engine-state.json'), 'utf8').includes('ses_old'));
});

// 가짜 opencode 실행 파일
function fakeRun(lines, { code = 0, stderr = '' } = {}) {
  const seen = {};
  const spawn = (exe, args) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() });
    seen.args = args;
    let input = '';
    child.stdin.on('data', (d) => { input += d; });
    child.stdin.on('end', async () => {
      seen.input = input;
      child.stderr.write(stderr);
      for (const l of lines) child.stdout.write(`${typeof l === 'string' ? l : JSON.stringify(l)}\n`);
      await tick();
      child.emit('close', code);
    });
    return child;
  };
  return { spawn, seen };
}
const cli = (f, major) => createCliTransport({ exe: 'x', env: {}, cwd: '.', major, model: 'company/glm', spawn: f.spawn, kill() {} });

test('명령줄 방식: 내 말은 명령 인자가 아니라 입력으로 보내고, 마지막 단계의 글을 답으로 쓴다', async () => {
  const f = fakeRun([{ type: 'step_start', sessionID: 's1' }, { type: 'text', part: { text: '찾아볼게' } }, 'garbage', { type: 'step_finish', part: { reason: 'tool-calls' } }, { type: 'step_start' }, { type: 'text', part: { text: '찾았어!' } }]);
  const r = await cli(f, 2).prompt({ agent: 'cemong', text: '비밀 이야기', onEvent() {} });
  assert.deepEqual([r.sessionId, r.text, f.seen.input], ['s1', '찾았어!', '비밀 이야기']);
  assert.ok(!f.seen.args.join(' ').includes('비밀'));
  assert.ok(f.seen.args.includes('--standalone'));
  assert.equal(parseLine('x'), null);
});

test('명령줄 방식 1.x: 기록에만 남는 원인과 한도 반복을 알아챈다', async () => {
  const retry = 'level=ERROR message="stream error" error.error="AI_APICallError: Rate limit exceeded"\n';
  const events = [];
  const limited = fakeRun([{ type: 'error', error: { name: 'UnknownError', data: { message: 'Unexpected server error' } } }], { code: 1, stderr: retry + retry });
  await assert.rejects(cli(limited, 1).prompt({ agent: 'a', text: 't', onEvent: (e) => events.push(e) }), { kind: 'limit' });
  assert.deepEqual(events.filter((e) => e.type === 'retry').map((e) => e.attempt), [2, 3]);
  assert.ok(!limited.seen.args.includes('--standalone'));
  await assert.rejects(cli(fakeRun([], { code: 1, stderr: 'Error: Configuration is invalid at C:\\x' }), 1).prompt({ agent: 'a', text: 't', onEvent() {} }), { kind: 'config' });
  await assert.rejects(cli(fakeRun([]), 2).prompt({ agent: 'a', text: 't', onEvent() {} }), { kind: 'other' }); // 빈 답을 성공으로 보지 않는다
});

test('오류 구분', () => {
  const cases = { limit: '429 Too Many Requests', auth: '401 Unauthorized', model: 'ProviderModelNotFoundError: Model not found: a/b', context: 'context length exceeded', other: 'boom' };
  for (const [kind, text] of Object.entries(cases)) assert.equal(classify(text), kind);
});

test('1분 횟수를 다 쓰면 자리가 날 때까지 기다린다', async () => {
  let now = 1000000;
  const waits = [];
  const p = createPacer({ getLimit: () => 2, now: () => now, sleep: async (ms) => { waits.push(ms); now += ms; } });
  p.count(); now += 10000; p.count();
  await p.slot();
  assert.deepEqual(waits, [50050]);
  assert.equal(p.stats().lastMinute, 1);
});

test('남은 서버 끄기: 그때의 암호로 답하는 것만 끈다', async () => {
  const killed = [];
  const saved = { pid: 123, url: 'http://127.0.0.1:5000', password: 'pw' };
  const reap = (s, open, own) => reapOrphan(s, { fetch: async (_u, o) => ({ status: o.headers.authorization ? own : open }), killPid: (p) => killed.push(p) });
  assert.equal(await reap(saved, 401, 401), false); // 다른 OpenCode
  assert.equal(await reap(saved, 200, 200), false); // 암호 없는 다른 프로그램
  assert.equal(await reap({ ...saved, url: 'http://10.0.0.1:5000' }, 401, 200), false);
  assert.equal(await reap(null, 401, 200), false);
  assert.deepEqual(killed, []);
  assert.equal(await reap(saved, 401, 200), true);
  assert.deepEqual(killed, [123]);
});

test('세션을 계속 못 지우면 최근 200개만 다시 지우려고 한다', async (t) => {
  const s = setup(t, { script: async () => '응', removeFails: 1000 });
  const ids = Array.from({ length: 205 }, (_, i) => 'ses_' + (i + 1));
  fs.writeFileSync(path.join(s.dir, 'engine-state.json'), JSON.stringify({ sessions: ids }));
  await s.engine.forgetAll();
  await until(() => s.log.attempted.length >= 200);
  assert.deepEqual(s.log.attempted.slice(0, 200), ids.slice(-200));
});

test('모델만 바꾸면 OpenCode를 다시 켜지 않고, 새 모델에 지난 대화를 옮겨 이어 간다', async (t) => {
  let config;
  const s = setup(t, { script: async () => '응', edit: (c) => { config = c; c.opencode.fastModel = 'company/quick'; } });
  await s.engine.run({ text: '첫 말이야', send: s.send });
  config.opencode.model = 'company/other';
  await s.engine.run({ text: '이어서 해 줘', send: s.send });
  assert.deepEqual(s.log.made, ['server']);
  assert.equal(s.log.closed, 0);
  assert.deepEqual(s.log.prompts.map((p) => p.model), ['company/glm', 'company/other']);
  assert.equal(s.log.prompts[1].sessionId ?? null, null); // 옛 모델의 세션을 이어 쓰지 않는다
  assert.match(s.log.prompts[1].text, /지난 대화/);
  await s.engine.chat({ messages: [{ content: '정리해 줘' }], quick: true });
  await s.engine.chat({ messages: [{ content: '안녕' }] });
  assert.deepEqual(s.log.prompts.slice(2).map((p) => p.model), ['company/quick', 'company/other']);
});
