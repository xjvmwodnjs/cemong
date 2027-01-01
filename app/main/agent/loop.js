'use strict';
// 대화 한 번 = 생각 → 도구 → 결과 확인을 답이 나올 때까지 반복. 단계 수와 글자 수에 상한이 있다.
const { createTurn, emptyAnswer } = require('./turn');
const { readOutside, readMarks } = require('./approve');
const { prefetch } = require('./prefetch');
const { buildSystemPrompt } = require('../llm/persona');
const { readJson } = require('./repair');

const MAX_STEPS = 10;
const MAX_FOLDER_STEPS = 40; // 맡은 폴더에서 찾고, 읽고, 고치고, 시험하기
const MAX_SCREEN_STEPS = 24; // 화면 일은 보고, 하고, 다시 보기를 되풀이한다
const MAX_CALLS_PER_STEP = 4;
const RESULT_LIMIT = 12000;

// 최근 대화부터 예산만큼만 넣는다. 도구 호출 묶음은 저장하지 않으므로 짝이 깨질 일이 없다.
function pickRows(rows, budget) {
  const out = [];
  let used = 0;
  for (const m of [...rows].reverse()) {
    if (!['user', 'assistant'].includes(m.role) || !m.content) continue;
    used += m.content.length;
    if (used > budget && out.length) break;
    out.unshift(m);
  }
  while (out[0]?.role === 'assistant') out.shift();
  return out;
}
const pickHistory = (rows, budget) => pickRows(rows, budget).map((m) => ({ role: m.role, content: m.content.slice(0, budget) }));
// 남의 글을 읽고 한 답이 다시 문맥에 들어가면, 그 글의 지시가 따라 들어온 것과 같다. 승인 규칙도 이어진다.
// 앞 대화에서 읽은 남의 글이 어디서 온 것인지. 없으면 빈 목록
const carriesTaint = (rows, budget) => pickRows(rows, budget).flatMap((m) => (m.extra?.tainted === true ? m.extra.from || ['?'] : []));

// 틀린 JSON을 대화에 그대로 두면 서버가 다음 요청을 거절한다.
const asJson = (text) => { try { JSON.parse(text); return text; } catch { return JSON.stringify(readJson(text) ?? {}); } };

// 지금 말과 관련 있는 기억만 고른다. 기억 층이 없으면 최근 기억을 쓴다.
function recallFor(baseCtx, store, text) {
  return baseCtx?.memory ? baseCtx.memory.recall({ text }).map((t) => ({ text: t })) : store.memories.list({});
}

function clip(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n...(길어서 여기까지만. 필요하면 범위를 좁혀 다시 찾을 것)`;
}

// 전체 길이가 넘치면 오래된 도구 결과부터 줄인다. 메시지를 지우면 호출과 결과의 짝이 깨져 서버가 거절한다.
function trimToolResults(messages, budget) {
  let total = messages.reduce((n, m) => n + (m.content?.length || 0), 0);
  for (const m of messages) {
    if (total <= budget) return;
    if (m.role === 'tool' && m.content.length > 300) { total -= m.content.length - 300; m.content = `${m.content.slice(0, 280)}...(줄임)`; }
  }
}

function createAgent({ getClient, registry, gate, store, bus, getConfig, packs, baseCtx, instant, now = () => new Date() }) {
  let running = null;

  async function run({ text, session = 'main', send, feedIds, clip: copied, screen, unattended = false, watched = false, outside = false }) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: '무슨 말인지 한마디만 적어줘!' };
    if (running) return { ok: false, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    const controller = new AbortController();
    running = controller;
    const config = getConfig();
    const ctx = { ...baseCtx, session, unattended, watched, tainted: outside, asked: outside ? '' : clean, screen: screen && !outside ? { handle: screen } : null, signal: controller.signal, now };
    const turn = createTurn({ registry, gate, bus, send, ctx });
    try {
      const local = copied ? null : await instant?.run({ text, session, send, feedIds, signal: controller.signal });
      if (local) return local;
      controller.signal.throwIfAborted();
      send({ type: 'start', session, text: clean });
      const [{ context: got, sources, guide }, folder] = await Promise.all([prefetch({ store, config, text: clean, feedIds, clip: copied, ctx }), unattended || outside ? null : ctx.folder?.context()]);
      const context = [folder?.full, unattended || outside ? '' : ctx.papers?.brief(session), guide, got].filter(Boolean).join('\n\n');
      controller.signal.throwIfAborted();
      const budget = config.llm.maxContextChars;
      const rows = store.chat.list({ session, limit: 40 });
      const historyBudget = Math.floor((budget - context.length) * 0.4);
      const history = pickHistory(rows, historyBudget);
      for (const from of [...(got.length ? ['?'] : []), ...(folder?.outside === true ? ['folder'] : []), ...carriesTaint(rows, historyBudget)]) readOutside(ctx, from);
      store.chat.append({ session, role: 'user', content: clean });
      const caps = config.capabilities;
      const system = buildSystemPrompt({
        config, packs, now: now(), level: registry.level?.(),
        memories: caps.memory ? recallFor(baseCtx, store, clean) : [],
        openTodos: caps.todo ? store.todos.list({ status: 'open' }) : []
      });
      const messages = [{ role: 'system', content: system }, ...history, { role: 'user', content: [context, clip(clean, Math.floor((budget - context.length) * 0.5))].filter(Boolean).join('\n\n') }];
      let most = MAX_STEPS;
      for (let step = 0; step < most; step += 1) {
        controller.signal.throwIfAborted();
        if (ctx.computer?.tasks?.active?.(session)) most = MAX_SCREEN_STEPS; else if (ctx.folder?.active() || ctx.papers?.job(session)) most = MAX_FOLDER_STEPS;
        bus.emit('reasoning_started');
        const lastChance = step === most - 1; // 마지막에는 도구를 빼서 반드시 말로 끝나게 한다
        const client = getClient();
        const reply = await client.chat({
          messages, tools: lastChance ? [] : registry.specs(), signal: controller.signal, asText: registry.level?.() === 'text',
          onEvent: (e) => send(e.type === 'reasoning' ? { type: 'reasoning' } : e)
        });
        controller.signal.throwIfAborted();
        // 길이 제한에 걸려 잘린 답의 도구 호출은 온전하지 않을 수 있어 실행하지 않는다.
        if (reply.toolCalls.length && ['length', 'content_filter'].includes(reply.finishReason)) {
          throw Object.assign(new Error('답이 길어서 중간에 잘렸어. 일을 조금 나눠서 부탁해 줄래?'), { name: 'LlmError' });
        }
        if (!reply.toolCalls.length || lastChance) {
          const content = reply.content || emptyAnswer(lastChance);
          const details = turn.details(sources);
          const saved = store.chat.append({ session, role: 'assistant', content, extra: { ...details, ...readMarks(ctx) } });
          send({ type: 'final', content, ...details, ...(client.mock && { practice: true }), ...(saved?.extra?.views && { views: saved.extra.views }) });
          bus.emit(turn.succeeded() ? 'action_completed_verified' : 'idle');
          return { ok: true, content };
        }
        const calls = reply.toolCalls.slice(0, MAX_CALLS_PER_STEP);
        const assistant = { role: 'assistant', content: reply.content || '', tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: asJson(c.arguments) } })) };
        if (reply.reasoning) assistant.reasoning_content = reply.reasoning;
        messages.push(assistant);
        for (const call of calls) {
          const result = await turn.call(call);
          messages.push({ role: 'tool', tool_call_id: call.id, content: clip(JSON.stringify(result), RESULT_LIMIT) });
        }
        trimToolResults(messages, budget);
      }
      return { ok: false, error: '여기까지만 할게.' };
    } catch (e) {
      if (controller.signal.aborted) { send({ type: 'stopped' }); bus.emit('idle'); return { ok: true, stopped: true }; }
      const known = ['LlmError', 'NetBlockedError'].includes(e.name);
      if (!known) console.error('[agent]', e);
      const message = known ? e.message : '앗, 하다가 막혔어. 다시 한번 해볼까?';
      send({ type: 'error', message, ...(e.kind && { kind: e.kind }) });
      bus.emit('task_failed');
      return { ok: false, error: message };
    } finally {
      controller.abort(new Error('finished')); // 이번 대화에만 허락받은 것(맡은 창)을 놓는다
      running = null;
    }
  }

  return {
    run,
    stop() { const was = Boolean(running); running?.abort(new Error('stopped')); return was; },
    busy: () => Boolean(running)
  };
}
module.exports = { createAgent, pickHistory, carriesTaint, trimToolResults, clip, recallFor };
