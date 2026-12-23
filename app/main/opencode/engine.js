'use strict';
// CE몽의 기본 두뇌. 사용자가 로그인해 둔 OpenCode를 빌려 쓰고, 도구와 승인은 CE몽이 쥔다.
// 로그인 정보는 읽지도, 옮기지도 않는다. OpenCode 프로그램이 스스로 쓴다.
const fs = require('node:fs');
const path = require('node:path');
const { createTurn } = require('../agent/turn');
const { pickHistory, clip } = require('../agent/loop');
const { buildPersona, buildContext } = require('../llm/persona');
const { find, exec, parseVersion } = require('./locate');
const { AGENT, TEXT_AGENT, checkModel, buildInlineConfig, buildEnv } = require('./settings');
const { createMcpServer } = require('./mcpServer');
const { createCliTransport } = require('./cli');
const { createServerTransport, reapOrphan } = require('./server');
const { createPacer } = require('./pacer');
const { EngineError, classify, TEXT } = require('./errors');

const MAX_TOOL_CALLS = 16;
const RESULT_LIMIT = 12000;
const TURNS_PER_SESSION = 20; // 이보다 길어지면 새 세션에 최근 대화만 옮긴다. 길수록 느리고 한도를 많이 쓴다.
const COOL_MS = 60000;

function createOpenCodeEngine({ getConfig, registry, gate, store, bus, baseCtx, dir, now = () => new Date(), locate = find, run: runCommand = exec, transports = { cli: createCliTransport, server: createServerTransport }, reap = reapOrphan }) {
  const work = path.join(dir, 'opencode');       // 빈 폴더에서 돌려 다른 프로젝트의 지침이나 파일이 섞이지 않게 한다
  // 이름을 opencode.json으로 두면 OpenCode가 자기 설정으로 읽어 버린다.
  const stateFile = path.join(dir, 'engine-state.json');
  const sessions = new Map();                     // CE몽 대화 → {id, turns}
  const stale = new Set();                        // 지울 OpenCode 세션
  const pacer = createPacer({ getLimit: () => getConfig().opencode.maxCallsPerMinute });
  let transport = null;
  let signature = '';
  let starting = null;
  let current = null;                             // 진행 중인 대화 {turn, ctx, sessionId, send, waiting}
  let running = null;
  let queue = Promise.resolve();
  let cleaned = false;

  const mcp = createMcpServer({
    listTools: () => registry.specs().map(({ function: f }) => ({ name: f.name, description: f.description, inputSchema: f.parameters })),
    // 도구는 한 번에 하나씩. 승인 카드가 겹치거나 "본 것"과 "하는 것"이 섞이지 않게 한다.
    onCall: (call) => { const job = queue.then(() => callTool(call)); queue = job.catch(() => {}); return job; }
  });

  async function callTool({ name, arguments: args, sessionId, signal }) {
    const c = current;
    // 진행 중인 대화가 부른 것이 아니면 거절한다. 다른 세션이 몰래 도구를 쓰는 길을 막는다.
    if (!c || c.agent !== AGENT || (sessionId && c.sessionId && sessionId !== c.sessionId)) return { ok: false, verified: false, summary: '지금은 이 도구를 쓸 수 없다.' };
    const outer = c.ctx.signal;
    c.ctx.signal = AbortSignal.any([outer, signal]);
    c.waiting += 1;
    try {
      const result = await c.turn.call({ id: `oc_${c.calls += 1}`, name, arguments: JSON.stringify(args) });
      // 결과를 돌려주면 곧바로 다음 호출이 나간다. 한도에 가까우면 여기서 숨을 고른다.
      await pacer.slot(c.ctx.signal, (ms) => c.send({ type: 'waiting', message: waitText(ms) }));
      bus.emit('reasoning_started');
      return clip(JSON.stringify(result), RESULT_LIMIT);
    } finally { c.waiting -= 1; c.ctx.signal = outer; c.active = Date.now(); }
  }
  const waitText = (ms) => `사내 AI 차례 기다리는 중... (${Math.max(1, Math.ceil(ms / 1000))}초)`;

  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  function saveState() {
    const ids = [...stale, ...[...sessions.values()].map((s) => s.id)];
    try { fs.writeFileSync(stateFile, JSON.stringify({ server: transport?.handle?.() || null, sessions: ids.slice(-200) }), { mode: 0o600 }); } catch (e) { console.error('[opencode]', e.message); }
  }

  // 설치 위치와 버전만 본다. AI를 부르지 않는다.
  async function inspect() {
    const cfg = getConfig().opencode;
    const exe = locate(cfg.path);
    if (!exe) return { ok: false, error: cfg.path ? '설정한 위치에 OpenCode가 없어. 다시 골라줘.' : '이 PC에서 OpenCode를 못 찾았어. 설치했다면 설정에서 위치를 알려줘.' };
    const version = parseVersion((await runCommand(exe, ['--version'], { timeoutMs: 20000 })).out);
    if (!version) return { ok: false, exe, error: 'OpenCode가 버전을 알려주지 않아. 한 번 직접 열어봐 줄래?' };
    return { ok: true, exe, version: version.text, major: version.major };
  }

  async function ensure() {
    const cfg = getConfig().opencode;
    const model = checkModel(cfg);
    if (!model.ok) throw new EngineError(model.error, 'setup');
    const next = JSON.stringify([cfg.path, cfg.model, cfg.allowedProviders, cfg.transport, buildPersona(getConfig()), registry.specs().map((s) => s.function.name)]);
    if (transport?.alive() && signature === next) return transport;
    starting ||= (async () => {
      if (transport) await transport.close();
      transport = null;
      const found = await inspect();
      if (!found.ok) throw new EngineError(found.error, 'missing');
      fs.mkdirSync(work, { recursive: true });
      if (!cleaned) { // 지난번에 남은 것 치우기
        cleaned = true;
        const old = readState();
        await reap(old.server);
        for (const id of old.sessions || []) stale.add(id);
      }
      const env = buildEnv(buildInlineConfig({ ...cfg, persona: buildPersona(getConfig()), mcp: await mcp.start() }));
      if (cfg.transport === 'server' && found.major < 2) throw new EngineError(`이 OpenCode(${found.version})는 실시간 방식을 못 써. 설정에서 연결 방식을 "자동"으로 바꿔줘.`, 'server');
      const options = { exe: found.exe, env, cwd: work, major: found.major, model: cfg.model };
      let made = null;
      if (cfg.transport === 'server' || (cfg.transport === 'auto' && found.major >= 2)) {
        made = transports.server(options);
        try { await made.start(); } catch (e) {
          console.error('[opencode] server', e.message);
          await made.close();
          made = null;
          if (cfg.transport === 'server') throw new EngineError('OpenCode 서버를 켜지 못했어. 설정에서 연결 방식을 "자동"으로 바꿔줘.', 'server');
        }
      }
      if (!made) { made = transports.cli(options); await made.start(); }
      transport = made;
      signature = next;
      saveState();
      sweep();
      return made;
    })().finally(() => { starting = null; });
    return starting;
  }

  // 대화 내용이 OpenCode 기록에 쌓이지 않게 다 쓴 세션을 지운다. 실패하면 다음에 다시 한다.
  async function sweep() {
    for (const id of [...stale]) {
      try { await transport.remove(id); } catch { /* 이미 없을 수 있다 */ }
      stale.delete(id);
    }
    saveState();
  }

  // 실제로 한 번 묻고 답을 받는다. 오래 조용하면(도구 대기 제외) 멈춘다.
  async function ask({ agent, sessionId, text, controller, slot }) {
    const cool = pacer.coolLeft();
    if (cool) throw new EngineError(`${TEXT.limit} (${Math.ceil(cool / 1000)}초 뒤)`, 'limit');
    const t = await ensure();
    controller.signal.throwIfAborted();
    await pacer.slot(controller.signal, (ms) => slot.send({ type: 'waiting', message: waitText(ms) }));
    slot.active = Date.now();
    const quietMs = getConfig().opencode.timeoutSec * 1000;
    const inner = new AbortController();
    const signal = AbortSignal.any([controller.signal, inner.signal]);
    const watch = setInterval(() => { if (!slot.waiting && Date.now() - slot.active > quietMs) inner.abort(new EngineError('답이 너무 오래 걸려서 멈췄어. 질문을 조금 줄여볼까?', 'timeout')); }, 1000);
    try {
      return await t.prompt({
        agent, sessionId, text, signal,
        onEvent(e) {
          slot.active = Date.now();
          if (e.sessionId) slot.sessionId = e.sessionId;
          if (e.type === 'step') pacer.count();
          if (e.type === 'retry') {
            pacer.count();
            const why = classify(e.raw);
            if (why === 'auth' || why === 'model') return; // 기다려도 안 풀린다. 곧 오류로 끝난다.
            const limited = why === 'limit';
            const wait = Number.isFinite(e.at) ? e.at - Date.now() : 0;
            if (limited && (e.attempt > 3 || wait > 90000)) inner.abort(new EngineError(TEXT.limit, 'limit'));
            else slot.send({ type: 'waiting', message: limited ? '사내 AI가 붐벼서 차례를 기다리고 있어...' : '연결이 잠깐 끊겨서 다시 해보는 중이야...' });
          }
          slot.onEvent?.(e);
        }
      });
    } catch (e) {
      if (e.kind === 'limit') pacer.cool(COOL_MS);
      throw e;
    } finally { clearInterval(watch); }
  }

  async function run({ text, session = 'main', send }) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: '무슨 말인지 한마디만 적어줘!' };
    if (running) return { ok: false, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    const controller = new AbortController();
    running = controller;
    const config = getConfig();
    const ctx = { ...baseCtx, session, signal: controller.signal, now };
    const turn = createTurn({ registry, gate, bus, send, ctx, maxCalls: MAX_TOOL_CALLS });
    const known = sessions.get(session);
    const slot = { agent: AGENT, turn, ctx, send, sessionId: known?.id || null, waiting: 0, calls: 0, active: Date.now() };
    slot.onEvent = (e) => {
      if (e.type === 'reasoning') { bus.emit('reasoning_started'); send({ type: 'reasoning' }); }
      else if (e.type === 'delta') send(e);
    };
    current = slot;
    send({ type: 'start', session });
    bus.emit('reasoning_started');
    try {
      const budget = config.llm.maxContextChars;
      const history = known ? [] : pickHistory(store.chat.list({ session, limit: 40 }), Math.floor(budget * 0.3));
      store.chat.append({ session, role: 'user', content: clean });
      const caps = config.capabilities;
      const context = buildContext({
        config, now: now(),
        memories: caps.memory ? recall(clean) : [],
        openTodos: caps.todo ? store.todos.list({ status: 'open' }) : []
      });
      const prompt = [
        `<참고>\n${context}\n</참고>`,
        history.length ? `<지난 대화>\n${history.map((m) => `${m.role === 'user' ? '사용자' : 'CE몽'}: ${m.content}`).join('\n')}\n</지난 대화>` : '',
        clip(clean, Math.floor(budget * 0.5))
      ].filter(Boolean).join('\n\n');
      const reply = await ask({ agent: AGENT, sessionId: known?.id, text: prompt, controller, slot });
      controller.signal.throwIfAborted();
      const turns = (known?.turns || 0) + 1;
      if (turns >= TURNS_PER_SESSION) { sessions.delete(session); stale.add(reply.sessionId); sweep(); } else sessions.set(session, { id: reply.sessionId, turns });
      saveState();
      const content = reply.text.trim() || '음, 답을 못 만들었어. 조금 다르게 물어봐 줄래?';
      store.chat.append({ session, role: 'assistant', content });
      send({ type: 'final', content });
      bus.emit(turn.succeeded() ? 'action_completed_verified' : 'idle');
      return { ok: true, content };
    } catch (e) {
      // 중간에 끊긴 세션은 이어 쓰지 않는다. 다음에는 저장된 대화로 새로 시작한다.
      sessions.delete(session);
      for (const id of [known?.id, e?.sessionId]) if (id) stale.add(id);
      if (transport?.alive()) sweep(); else saveState();
      if (controller.signal.aborted) { send({ type: 'stopped' }); bus.emit('idle'); return { ok: true, stopped: true }; }
      if (e.name !== 'LlmError') console.error('[opencode]', e);
      const message = e.name === 'LlmError' ? e.message : TEXT.other;
      send({ type: 'error', message });
      bus.emit('task_failed');
      return { ok: false, error: message };
    } finally {
      controller.abort(new Error('finished')); // 늦게 도착한 승인이나 도구가 실행되지 않게 닫는다
      current = null;
      running = null;
    }
  }

  // 지금 말과 관련 있는 기억만 넣는다. 기억 층이 없으면 최근 기억을 쓴다.
  const recall = (text) => (baseCtx.memory ? baseCtx.memory.recall({ text }).map((t) => ({ text: t })) : store.memories.list({}));

  // 도구 없이 글만 정리할 때(팀 이슈 초안 등). 기존 LLM 클라이언트와 같은 모양이다.
  async function chat({ messages, signal }) {
    const controller = new AbortController();
    const slot = { agent: TEXT_AGENT, send() {}, waiting: 0 };
    const text = messages.map((m) => m.content).join('\n\n');
    const reply = await ask({ agent: TEXT_AGENT, text, controller: { signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal }, slot })
      .catch((e) => { if (e?.sessionId) stale.add(e.sessionId); throw e; });
    stale.add(reply.sessionId);
    sweep();
    return { content: reply.text.trim(), reasoning: '', toolCalls: [], finishReason: reply.finish, usage: null };
  }

  return {
    run, chat, inspect,
    stop() { const was = Boolean(running); running?.abort(new Error('stopped')); return was; },
    busy: () => Boolean(running),
    forget(session) { const s = sessions.get(session); sessions.delete(session); if (s) { stale.add(s.id); if (transport?.alive()) sweep(); else saveState(); } },
    // 로그인된 모델 이름만 묻는다. AI를 부르지 않는다.
    async models() {
      const found = await inspect();
      if (!found.ok) return found;
      const { out } = await runCommand(found.exe, ['models', ...(found.major >= 2 ? ['--standalone'] : [])], { timeoutMs: 30000 });
      const items = [...new Set(out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.@-]+\/\S+$/.test(l)))].slice(0, 500);
      return items.length ? { ok: true, items } : { ok: false, error: '쓸 수 있는 모델이 안 보여. OpenCode에 로그인했는지 확인해 줘.' };
    },
    async test() {
      try {
        const r = await chat({ messages: [{ content: '연결 확인이야. "안녕"이라고만 답해줘.' }] });
        return r.content ? { ok: true, message: `연결됐어! ${getConfig().opencode.model} (${transport.kind === 'server' ? '실시간' : '명령줄'} 방식)` } : { ok: false, error: '연결은 됐는데 빈 답이 왔어. 모델을 확인해 줘.' };
      } catch (e) { return { ok: false, error: e.name === 'LlmError' ? e.message : TEXT.other }; }
    },
    stats: () => ({ ...pacer.stats(), via: transport?.kind || null }),
    async close() { running?.abort(new Error('stopped')); saveState(); await Promise.allSettled([transport?.close(), mcp.stop()]); transport = null; }
  };
}
module.exports = { createOpenCodeEngine, MAX_TOOL_CALLS };
