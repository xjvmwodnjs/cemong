'use strict';
// 대화 한 번 = 생각 → 도구 → 결과 확인을 답이 나올 때까지 반복. 단계 수와 글자 수에 상한이 있다.
const { validateArgs } = require('./registry');
const { buildSystemPrompt } = require('../llm/persona');

const MAX_STEPS = 10;
const MAX_CALLS_PER_STEP = 4;
const RESULT_LIMIT = 12000;

// 최근 대화부터 예산만큼만 넣는다. 도구 호출 묶음은 저장하지 않으므로 짝이 깨질 일이 없다.
function pickHistory(rows, budget) {
  const out = [];
  let used = 0;
  for (const m of [...rows].reverse()) {
    if (!['user', 'assistant'].includes(m.role) || !m.content) continue;
    used += m.content.length;
    if (used > budget && out.length) break;
    out.unshift({ role: m.role, content: m.content.slice(0, budget) });
  }
  while (out[0]?.role === 'assistant') out.shift();
  return out;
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

function createAgent({ getClient, registry, gate, store, bus, getConfig, baseCtx, now = () => new Date() }) {
  let running = null;

  async function runTool(call, ctx, send, seen) {
    const tool = registry.get(call.name);
    const report = (status, summary) => send({ type: 'tool', callId: call.id, name: call.name, label: tool?.label || call.name, status, summary });
    if (!tool) return { ok: false, verified: false, summary: call.name === '_invalid' ? '도구 형식이 잘못됐어. JSON을 고쳐 다시 불러줘.' : `${call.name} 도구는 없거나 꺼져 있어.` };
    const checked = validateArgs(tool.parameters, call.arguments);
    if (!checked.ok) { report('failed', checked.error); return { ok: false, verified: false, invalid: true, summary: checked.error }; }
    // 같은 도구를 같은 값으로 세 번 부르면 헛돌고 있는 것이다.
    const key = `${call.name}:${JSON.stringify(checked.args)}`;
    seen.set(key, (seen.get(key) || 0) + 1);
    if (seen.get(key) > 2) return { ok: false, verified: false, summary: '같은 일을 이미 해봤어. 다른 방법을 쓰거나 지금까지의 결과로 답할 것.' };
    ctx.approved = null;
    try {
      if (!(await gate.ask(tool, checked.args, ctx))) {
        report('denied', '안 하기로 했어');
        return { ok: false, verified: false, denied: true, summary: '사용자가 하지 말라고 했다. 다시 시도하지 말 것.' };
      }
      ctx.signal.throwIfAborted();
      bus.emit(tool.pose === 'guide' ? 'guidance_started' : 'tool_started', { name: tool.name });
      report('running');
      const r = await tool.run(checked.args, ctx);
      const result = { ok: r.ok === true, verified: r.verified === true, summary: r.summary || '', data: r.data };
      // 메일, 창, 팀 글처럼 남이 쓴 내용이 들어왔는지 기억한다.
      if (result.data && (['team', 'window'].includes(tool.capability) || String(result.data).includes('<자료'))) ctx.tainted = true;
      report(!result.ok ? 'failed' : result.verified ? 'done' : 'sent', result.summary);
      return result;
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      console.error('[tool]', tool.name, e);
      report('failed', '하다가 막혔어');
      return { ok: false, verified: false, summary: `실행 중 오류: ${String(e.message).slice(0, 200)}` };
    }
  }

  async function run({ text, session = 'main', send }) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: '무슨 말인지 한마디만 적어줘!' };
    if (running) return { ok: false, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    const controller = new AbortController();
    running = controller;
    const config = getConfig();
    const ctx = { ...baseCtx, session, signal: controller.signal, now };
    const seen = new Map();
    let didWork = false;
    const unresolved = new Set(); // 아직 제대로 끝나지 않은 도구. 하나라도 남으면 기뻐하지 않는다.
    send({ type: 'start', session });
    try {
      const budget = config.llm.maxContextChars;
      const history = pickHistory(store.chat.list({ session, limit: 40 }), Math.floor(budget * 0.4));
      store.chat.append({ session, role: 'user', content: clean });
      const caps = config.capabilities;
      const system = buildSystemPrompt({
        config, now: now(),
        memories: caps.memory ? store.memories.list({}) : [],
        openTodos: caps.todo ? store.todos.list({ status: 'open' }) : []
      });
      const messages = [{ role: 'system', content: system }, ...history, { role: 'user', content: clip(clean, Math.floor(budget * 0.5)) }];
      for (let step = 0; step < MAX_STEPS; step += 1) {
        bus.emit('reasoning_started');
        const lastChance = step === MAX_STEPS - 1; // 마지막에는 도구를 빼서 반드시 말로 끝나게 한다
        const reply = await getClient().chat({
          messages, tools: lastChance ? [] : registry.specs(), signal: controller.signal,
          onEvent: (e) => send(e.type === 'reasoning' ? { type: 'reasoning' } : e)
        });
        controller.signal.throwIfAborted();
        // 길이 제한에 걸려 잘린 답의 도구 호출은 온전하지 않을 수 있어 실행하지 않는다.
        if (reply.toolCalls.length && ['length', 'content_filter'].includes(reply.finishReason)) {
          throw Object.assign(new Error('답이 길어서 중간에 잘렸어. 일을 조금 나눠서 부탁해 줄래?'), { name: 'LlmError' });
        }
        if (!reply.toolCalls.length || lastChance) {
          const content = reply.content || '음, 답을 못 만들었어. 조금 다르게 물어봐 줄래?';
          store.chat.append({ session, role: 'assistant', content });
          send({ type: 'final', content });
          bus.emit(didWork && !unresolved.size ? 'action_completed_verified' : 'idle');
          return { ok: true, content };
        }
        const calls = reply.toolCalls.slice(0, MAX_CALLS_PER_STEP);
        const assistant = { role: 'assistant', content: reply.content || '', tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) };
        if (reply.reasoning) assistant.reasoning_content = reply.reasoning;
        messages.push(assistant);
        for (const call of calls) {
          const result = await runTool(call, ctx, send, seen);
          const tool = registry.get(call.name);
          if (tool && tool.risk !== 'read') {
            // 형식이 틀린 호출은 고쳐서 다시 부르면 풀리고, 실행했다가 실패한 일은 같은 일이 성공해야 풀린다.
            const job = `${tool.name}:${call.arguments}`;
            if (result.ok && result.verified) { didWork = true; unresolved.delete(job); unresolved.delete(tool.name); } else unresolved.add(result.invalid ? tool.name : job);
          }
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
      send({ type: 'error', message });
      bus.emit('task_failed');
      return { ok: false, error: message };
    } finally {
      running = null;
    }
  }

  return {
    run,
    stop() { const was = Boolean(running); running?.abort(new Error('stopped')); return was; },
    busy: () => Boolean(running)
  };
}
module.exports = { createAgent, pickHistory, trimToolResults };
