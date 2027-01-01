'use strict';
// CE몽의 기본 두뇌. 사용자가 로그인해 둔 OpenCode를 빌려 쓰고, 도구와 승인은 CE몽이 쥔다.
// 로그인 정보는 읽지도, 옮기지도 않는다. OpenCode 프로그램이 스스로 쓴다.
const fs = require('node:fs');
const { trackRetired, KEEP } = require('./retired');
const path = require('node:path');
const { createTurn, emptyAnswer } = require('../agent/turn'); const { readOutside, readMarks } = require('../agent/approve');
const { prefetch } = require('../agent/prefetch');
const { pickHistory, carriesTaint, clip, recallFor } = require('../agent/loop');
const { createVault } = require('../privacy/vault');
const { buildPersona, buildContext } = require('../llm/persona');
const { find, exec, versionOf } = require('./locate');
const { AGENT, TEXT_AGENT, checkModel, buildInlineConfig, buildEnv } = require('./settings');
const { createMcpServer } = require('./mcpServer');
const { createCliTransport } = require('./cli');
const { createServerTransport, reapOrphan } = require('./server');
const { createPacer } = require('./pacer');
const { EngineError, TEXT } = require('./errors');
const { watchAnswer } = require('./patience');
const { orAbort } = require('./abort');
const { createModelTools } = require('./models');
const { canonicalTools, hash } = require('../integrations/schema');

const MAX_TOOL_CALLS = 16;
const MAX_FOLDER_CALLS = 60; // 폴더를 맡았을 때. 찾고, 읽고, 고치고, 시험하는 일은 단계가 많다
const TOO_MANY = 4;          // 다 썼다고 알려 준 뒤에도 이만큼 더 부르면 멈춘다. AI만 헛되이 부르게 된다
const RESULT_LIMIT = 12000;
const TURNS_PER_SESSION = 20; // 이보다 길어지면 새 세션에 최근 대화만 옮긴다. 길수록 느리고 한도를 많이 쓴다.
const COOL_MS = 60000;

function createOpenCodeEngine({ usual = () => 0, onTimed = () => {}, onReady = () => {}, getConfig, registry, gate, store, bus, packs, baseCtx, dir, instant, now = () => new Date(), locate = find, run: runCommand = exec, transports = { cli: createCliTransport, server: createServerTransport }, reap = reapOrphan, inline = {} }) {
  const work = path.join(dir, 'opencode');       // 빈 폴더에서 돌려 다른 프로젝트의 지침이나 파일이 섞이지 않게 한다
  // 이름을 opencode.json으로 두면 OpenCode가 자기 설정으로 읽어 버린다.
  const stateFile = path.join(dir, 'engine-state.json');
  const sessions = new Map();                     // CE몽 대화 → {id, turns}
  const { stale, inherited, failedRemoves, retire, drop, failed } = trackRetired();
  const pacer = createPacer({ getLimit: () => getConfig().opencode.maxCallsPerMinute });
  const vault = baseCtx?.vault || createVault();
  let [transport, signature] = [null, ''];
  let starting = null;
  let warming = null;
  let retryPrepareAt = 0;
  let timing = { readyMs: 0, firstTextMs: 0, totalMs: 0, toolCalls: 0 };
  let current = null;                             // 진행 중인 대화 {turn, ctx, sessionId, send, waiting}
  let running = null;
  let queue = Promise.resolve();
  let cleaned = false;
  let opening = null;
  let closed = false;
  let closing = null;
  let active = 0;                                 // 답을 기다리는 요청 수
  let sweeping = false;

  const mcp = createMcpServer({
    listTools: () => registry.specs().map(({ function: f }) => ({ name: f.name, description: f.description, inputSchema: f.parameters })),
    // 도구는 한 번에 하나씩. 승인 카드가 겹치거나 "본 것"과 "하는 것"이 섞이지 않게 한다.
    // 도착한 순간의 대화에 묶는다. 줄 서 있다가 다음 대화에서 실행되면 안 된다.
    onCall: (call) => { const owner = current; const job = queue.then(() => callTool(call, owner)); queue = job.catch(() => {}); return job; }
  });

  async function callTool({ name, arguments: args, sessionId, signal }, c) {
    // 진행 중인 대화가 부른 것이 아니면 거절한다. 다른 세션이 몰래 도구를 쓰는 길을 막는다.
    const other = sessionId && (c?.sessionId ? sessionId !== c.sessionId : stale.has(sessionId));
    if (!c || c !== current || c.agent !== AGENT || other || signal.aborted) return { ok: false, verified: false, summary: '지금은 이 도구를 쓸 수 없다.' };
    const outer = c.ctx.signal;
    c.ctx.signal = AbortSignal.any([outer, signal]);
    c.waiting += 1;
    try {
      if (c.turn.spent?.() >= c.most() + TOO_MANY) { c.halt?.(new EngineError(emptyAnswer(true), 'steps')); return { ok: false, verified: false, summary: '끝낼 것.' }; }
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
    const ids = [...new Set([...stale, ...[...sessions.values()].map((s) => s.id), current?.sessionId].filter(Boolean))]; // 답을 받는 중인 것도 적는다. 갑자기 꺼져도 다음에 지운다
    try { fs.writeFileSync(stateFile, JSON.stringify({ server: transport?.handle?.() || null, sessions: ids.slice(-KEEP) }), { mode: 0o600 }); } catch (e) { console.error('[opencode]', e.message); }
  }

  // 설치 위치와 버전만 본다. AI를 부르지 않는다.
  async function inspect() {
    const cfg = getConfig().opencode;
    const exe = locate(cfg.path);
    if (!exe) return { ok: false, error: cfg.path ? '설정한 위치에 OpenCode가 없어. 다시 골라줘.' : '이 PC에서 OpenCode를 못 찾았어. 설치했다면 설정에서 위치를 알려줘.' };
    const version = await versionOf(exe, runCommand);
    if (!version) return { ok: false, exe, error: 'OpenCode가 버전을 알려주지 않아. 한 번 직접 열어봐 줄래?' };
    return { ok: true, exe, version: version.text, major: version.major };
  }

  function checkClosed() {
    if (closed) throw new EngineError('CE몽이 꺼지는 중이야.', 'closed');
  }

  async function ensure() {
    while (starting) {
      await starting.catch(() => {});
      checkClosed();
    }
    checkClosed();
    const cfg = structuredClone(getConfig().opencode);
    const persona = buildPersona(getConfig(), packs, undefined, registry.level?.());
    const specs = canonicalTools(registry.specs().map(({ function: f }) => ({ name: f.name, description: f.description, parameters: f.parameters })));
    const tools = specs.map((s) => s.name);
    const model = checkModel(cfg);
    if (!model.ok) throw new EngineError(model.error, 'setup');
    // 서버 방식은 물을 때마다 모델을 함께 보낸다. 모델만 바꿨으면 다시 켜지 않는다
    const sign = (kind) => hash([cfg.path, kind === 'cli' ? cfg.model : '', cfg.imageModel, cfg.allowedProviders, cfg.transport, persona, specs]);
    if (transport?.alive() && signature === sign(transport.kind)) return transport;
    if (transport?.alive() && active > 1) throw new EngineError('설정이 바뀌었어. 지금 하던 일이 끝나면 다시 해줘!', 'busy'); // 다른 답을 끊지 않는다
    starting = Promise.resolve().then(async () => {
      checkClosed();
      const changed = signature && signature !== sign(transport?.kind);
      if (transport) { await transport.close(); transport = null; checkClosed(); }
      if (changed) retireAll(); // 예전 지침으로 만든 세션을 이어 쓰지 않는다
      const found = await inspect();
      checkClosed();
      if (!found.ok) throw new EngineError(found.error, 'missing');
      fs.mkdirSync(work, { recursive: true });
      if (!cleaned) { // 지난번에 남은 것 치우기
        cleaned = true;
        const old = readState();
        await reap(old.server);
        checkClosed();
        for (const id of old.sessions || []) retire(id, true);
      }
      if (cfg.transport === 'server' && found.major < 2) throw new EngineError(`이 OpenCode(${found.version})는 실시간 방식을 못 써. 설정에서 연결 방식을 "자동"으로 바꿔줘.`, 'server');
      const endpoint = await mcp.start();
      checkClosed();
      const env = buildEnv({ ...buildInlineConfig({ ...cfg, persona, tools, mcp: endpoint, major: found.major }), ...inline }); // inline은 착륙 점검이 가짜 AI를 끼울 때만 쓴다
      const options = { exe: found.exe, env, cwd: work, major: found.major, model: cfg.model };
      let made = null;
      try {
        if (cfg.transport === 'server' || (cfg.transport === 'auto' && found.major >= 2)) {
          made = opening = transports.server(options);
          try { await made.start(); } catch (e) {
            checkClosed();
            console.error('[opencode] server', e.message);
            const failed = made;
            made = opening = null;
            await failed.close();
            checkClosed();
            if (cfg.transport === 'server') throw new EngineError('OpenCode 서버를 켜지 못했어. 설정에서 연결 방식을 "자동"으로 바꿔줘.', 'server');
          }
          checkClosed();
        }
        if (!made) {
          made = opening = transports.cli(options);
          await made.start();
          checkClosed();
        }
      } catch (e) {
        await made?.close();
        throw e;
      }
      transport = made;
      signature = sign(made.kind);
      saveState();
      sweep(); void onReady();
      return made;
    }).finally(() => { starting = null; opening = null; });
    return starting;
  }

  function prepare() {
    if (closed || Date.now() < retryPrepareAt) return Promise.resolve({ ok: false });
    if (running || active) return Promise.resolve({ ok: true });
    if (!warming) warming = ensure().then(() => ({ ok: true }), () => {
      retryPrepareAt = Date.now() + 30000;
      return { ok: false };
    }).finally(() => { warming = null; });
    return warming;
  }

  function retireAll() { for (const s of sessions.values()) retire(s.id); sessions.clear(); }

  // 대화 내용이 OpenCode 기록에 쌓이지 않게 다 쓴 세션을 지운다. 세 번 실패하면 다음에 켤 때 다시 한다.
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      for (const id of stale) {
        if (!transport?.alive()) break;
        if ((failedRemoves.get(id) || 0) >= 3) { if (inherited.has(id)) drop(id); continue; } // 두 번 켜는 동안 못 지웠으면 이미 없는 것이다
        try { await transport.remove(id); drop(id); } catch { failed(id); }
      }
    } finally { sweeping = false; }
    if (!closed) saveState();
  }

  // 실제로 한 번 묻고 답을 받는다. 오래 조용하면(도구 대기 제외) 멈춘다.
  async function ask(p) {
    active += 1;
    try { return await askNow(p); } finally { active -= 1; }
  }
  function checkCool() {
    const cool = pacer.coolLeft(getConfig().opencode.model);
    if (cool) throw new EngineError(`${TEXT.limit} (${Math.ceil(cool / 1000)}초 뒤)`, 'limit');
  }
  async function askNow({ agent, compose, controller, slot }) {
    checkCool();
    const t = await orAbort(ensure(), controller.signal);
    if (slot.timing) slot.timing.readyMs = Math.round(performance.now() - slot.started);
    checkClosed();
    await pacer.slot(controller.signal, (ms) => slot.send({ type: 'waiting', message: waitText(ms) }));
    checkClosed();
    checkCool(); // 기다리는 사이 다른 요청이 한도에 걸렸을 수 있다
    if (!t.alive()) throw new EngineError('OpenCode와 연결이 끊겼어. 다시 한번 말해줘!', 'lost');
    const { sessionId, text, ...picture } = compose(); // picture: 그림을 보여 줄 때만 { files, model }
    slot.active = Date.now();
    const inner = new AbortController();
    const signal = AbortSignal.any([controller.signal, inner.signal]);
    slot.halt = (e) => inner.abort(e); const model = picture.model || getConfig().opencode.model;
    const watch = watchAnswer({ slot, pacer, halt: slot.halt, quietMs: Math.round(getConfig().opencode.timeoutSec * 1000), usualMs: usual(model) });
    try {
      return await t.prompt({
        agent, sessionId, signal, ...picture, model, text: vault.hideText(text), // 사내 AI로 나가는 글은 모두 여기서 개인정보를 가린다
        onEvent(e) {
          slot.active = Date.now();
          if (e.sessionId && slot.sessionId !== e.sessionId) { slot.sessionId = e.sessionId; saveState(); }
          if (e.type === 'step') pacer.count();
          if (e.type === 'retry') watch.retry(e);
          slot.onEvent?.(e);
        }
      });
    } catch (e) {
      if (e.kind === 'limit') pacer.cool(COOL_MS, model);
      throw e;
    } finally { watch.close(); }
  }

  async function run({ text, session = 'main', send, feedIds, clip: copied, screen, unattended = false, watched = false, outside = false }) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: '무슨 말인지 한마디만 적어줘!' };
    if (running) return { ok: false, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    const controller = new AbortController();
    running = controller;
    const config = getConfig();
    const ctx = { ...baseCtx, session, unattended, watched, tainted: outside, asked: outside ? '' : clean, screen: screen && !outside ? { handle: screen } : null, signal: controller.signal, now };
    const most = () => (ctx.folder?.active() || ctx.papers?.job(session) ? MAX_FOLDER_CALLS : registry.get('screen_do') ? MAX_TOOL_CALLS * 3 : MAX_TOOL_CALLS);
    const turn = createTurn({ registry, gate, bus, send, ctx, maxCalls: most });
    let known = null; let failedKind = ''; const model = getConfig().opencode.model;
    const started = performance.now();
    const measured = { readyMs: 0, firstTextMs: 0, totalMs: 0, toolCalls: 0 };
    let firstText = false;
    const slot = { agent: AGENT, turn, most, ctx, send, sessionId: null, waiting: 0, calls: 0, active: Date.now(), started, timing: measured };
    slot.onEvent = (e) => {
      if (e.type === 'reasoning') { bus.emit('reasoning_started'); send({ type: 'reasoning' }); }
      else if (e.type === 'delta') {
        if (!firstText && e.text) { firstText = true; measured.firstTextMs = Math.round(performance.now() - started); }
        send(e);
      }
    };
    try {
      const local = copied ? null : await instant?.run({ text, session, feedIds, signal: controller.signal, send: (event) => {
        if (event.type === 'final') measured.firstTextMs = Math.round(performance.now() - started);
        if (event.type === 'tool' && event.status === 'running') slot.calls += 1;
        send(event);
      } });
      if (local) return local;
      controller.signal.throwIfAborted();
      current = slot; void ensure().catch(() => {}); // 자료를 모으는 동안 OpenCode를 켜 둔다
      send({ type: 'start', session, text: clean });
      bus.emit('reasoning_started');
      const budget = config.llm.maxContextChars;
      const rows = store.chat.list({ session, limit: 40 });
      // OpenCode에 아직 전하지 못한 말(바로 답한 것)은 몇 개든 마지막으로 전한 곳 뒤부터 모두 살핀다.
      const lastSent = sessions.get(session)?.lastMessageId;
      const missed = lastSent ? store.chat.list({ session, after: lastSent, limit: 400 }) : [];
      const [got, folder] = await Promise.all([prefetch({ store, config, text: clean, feedIds, clip: copied, ctx }), unattended || outside ? null : ctx.folder?.context()]);
      let attached = got;
      controller.signal.throwIfAborted();
      store.chat.append({ session, role: 'user', content: clean });
      const caps = config.capabilities;
      const context = buildContext({
        config, now: now(),
        memories: caps.memory ? recallFor(baseCtx, store, clean) : [],
        openTodos: caps.todo ? store.todos.list({ status: 'open' }) : []
      });
      // 이어 쓸 세션이 있는지는 OpenCode가 준비된 뒤에 정한다. 설정이 바뀌면 옛 세션은 버려진다.
      const compose = () => {
        known = sessions.get(session) || null; if (known && known.model !== getConfig().opencode.model) { retire(known.id); sessions.delete(session); known = null; } // 모델을 바꿨다. 새 세션에 지난 대화를 옮긴다
        if (getConfig().capabilities.feed !== true) attached = { ...attached, context: attached.pasted, sources: [] };
        const historyBudget = Math.floor((budget - attached.context.length) * 0.3);
        slot.sessionId = known?.id || null;
        const unsent = known ? missed : rows;
        const history = pickHistory(unsent, historyBudget);
        for (const from of [...(attached.context.length ? ['?'] : []), ...(known?.tainted === true ? known.from || ['?'] : []), ...carriesTaint(unsent, historyBudget), ...(folder?.outside === true ? ['folder'] : [])]) readOutside(ctx, from);
        const text = [
          `<참고>\n${context}\n</참고>`,
          history.length ? `<지난 대화>\n${history.map((m) => `${m.role === 'user' ? '사용자' : 'CE몽'}: ${m.content}`).join('\n')}\n</지난 대화>` : '',
          folder ? (known?.folder === folder.root ? folder.brief : folder.full) : '', unattended || outside ? '' : ctx.papers?.brief(session),
          [attached.guide, attached.context].filter(Boolean).join('\n\n'),
          clip(clean, Math.floor((budget - attached.context.length) * 0.5))
        ].filter(Boolean).join('\n\n');
        return { sessionId: known?.id, text };
      };
      const reply = await ask({ agent: AGENT, compose, controller, slot });
      controller.signal.throwIfAborted();
      const turns = (known?.turns || 0) + 1;
      const content = reply.text.trim() || emptyAnswer(turn.spent?.() >= most() - 1);
      const details = turn.details(attached.sources);
      const saved = store.chat.append({ session, role: 'assistant', content, extra: { ...details, ...readMarks(ctx) } });
      if (turns >= TURNS_PER_SESSION) { sessions.delete(session); retire(reply.sessionId); sweep(); }
      else sessions.set(session, { id: reply.sessionId, turns, model: getConfig().opencode.model, lastMessageId: saved?.id, ...readMarks(ctx), folder: folder?.root });
      saveState();
      send({ type: 'final', content, ...details, ...(saved?.extra?.views && { views: saved.extra.views }) });
      bus.emit(turn.succeeded() ? 'action_completed_verified' : 'idle');
      return { ok: true, content };
    } catch (e) {
      // 중간에 끊긴 세션은 이어 쓰지 않는다. 다음에는 저장된 대화로 새로 시작한다.
      // 보내지 못한 말도 저장된 대화에는 있으므로 다음에 함께 전해진다.
      for (const id of [sessions.get(session)?.id, known?.id, e?.sessionId]) if (id) retire(id);
      sessions.delete(session);
      if (transport?.alive()) sweep(); else saveState();
      if (controller.signal.aborted) { send({ type: 'stopped' }); bus.emit('idle'); return { ok: true, stopped: true }; }
      if (e.name !== 'LlmError') console.error('[opencode]', e);
      const message = e.name === 'LlmError' ? e.message : TEXT.other;
      failedKind = e.kind || 'other'; send({ type: 'error', message, kind: failedKind });
      bus.emit('task_failed');
      return { ok: false, error: message };
    } finally {
      controller.abort(new Error('finished')); // 늦게 도착한 승인이나 도구가 실행되지 않게 닫는다
      timing = { ...measured, totalMs: Math.round(performance.now() - started), toolCalls: slot.calls };
      if (firstText || failedKind) onTimed({ model, ok: !failedKind, kind: failedKind, firstMs: Math.max(0, timing.firstTextMs - timing.readyMs), totalMs: timing.totalMs });
      current = null;
      running = null;
    }
  }
  const fastModel = () => { const { fastModel: m, allowedProviders } = getConfig().opencode; return m && transport?.kind !== 'cli' && checkModel({ model: m, allowedProviders }).ok ? m : ''; };
  // 도구 없이 글만 정리할 때(팀 이슈 초안 등). 기존 LLM 클라이언트와 같은 모양이다. turn을 주면 도구 부르기를 그쪽이 받는다(모델 맞추기).
  async function chat({ messages, signal, turn, files, model, quick = false }) {
    const slot = { agent: turn ? AGENT : TEXT_AGENT, turn, most: () => MAX_TOOL_CALLS, ctx: { signal: signal || new AbortController().signal }, send() {}, waiting: 0, calls: 0 };
    if (turn) current = slot;
    const text = messages.map((m) => m.content).join('\n\n');
    const reply = await ask({ agent: slot.agent, compose: () => ({ text, ...(files ? { files, model } : quick && !turn && fastModel() ? { model: fastModel() } : {}) }), controller: { signal: slot.ctx.signal }, slot })
      .catch((e) => { if (e?.sessionId) retire(e.sessionId); throw e; }).finally(() => { if (current === slot) current = null; });
    retire(reply.sessionId);
    sweep();
    return { content: reply.text.trim(), reasoning: '', toolCalls: [], finishReason: reply.finish, usage: null };
  }

  // 파일 하나를 OpenCode에게 읽어 달라고 한다(ingest/sealed.js). 답을 받는 중이면 지금 켜져 있는 것을 그대로 쓴다. 다시 켜면 그 답이 끊긴다. 아니면 지금 설정에 맞춘다.
  async function openFile(file, options) {
    const t = active && transport?.alive() ? transport : await orAbort(ensure(), options.signal);
    if (!t.read) throw new EngineError('이 OpenCode에는 파일을 읽어 주는 기능이 없어. 2.x인지, 설정의 연결 방식이 "자동"인지 봐 줘.', 'server');
    return t.read(file, options);
  }

  return {
    run, chat, inspect, prepare, openFile, ...createModelTools({ getConfig, inspect, run: runCommand, chat, ensure }),
    lastTiming: () => ({ ...timing }),
    stop() { const was = Boolean(running); running?.abort(new Error('stopped')); return was; },
    busy: () => Boolean(running),
    forget(session) { const s = sessions.get(session); sessions.delete(session); if (s) { retire(s.id); if (transport?.alive()) sweep(); else saveState(); } },
    // 전체 삭제용. OpenCode 기록에 남은 대화까지 지운다. 꺼져 있으면 잠깐 켜는데, 켜기만 하고 AI는 부르지 않는다.
    async forgetAll() {
      retireAll();
      failedRemoves.clear();
      if (cleaned) saveState();
      if (!stale.size && !readState().sessions?.length) return;
      retryPrepareAt = 0;
      if (transport?.alive()) await sweep(); else await prepare();
    },
    stats: () => ({ ...pacer.stats(), via: transport?.kind || null }),
    serverPid: () => transport?.handle?.().pid || null,
    close() {
      if (closing) return closing;
      closed = true;
      running?.abort(new Error('stopped'));
      saveState(); // 끄다가 실패해도 다음에 치울 수 있게 먼저 적어 둔다
      const pending = opening;
      closing = (async () => {
        const interrupt = Promise.resolve().then(() => pending?.close());
        // 시작 도중 닫기 요청을 놓친 실행기도 시작이 끝날 때 다시 정리한다.
        // 시작이 어딘가에서 막혀도 종료는 끝나야 하므로 3초까지만 기다린다. 늦게 깨어난 시작은 checkClosed가 정리한다.
        let timer;
        await Promise.race([Promise.allSettled([starting, interrupt]), new Promise((r) => { timer = setTimeout(r, 3000); })]);
        clearTimeout(timer);
        const live = transport;
        transport = null;
        await Promise.allSettled([mcp.stop(), Promise.resolve().then(() => live?.close())]);
      })();
      return closing;
    }
  };
}
module.exports = { createOpenCodeEngine, MAX_TOOL_CALLS };
