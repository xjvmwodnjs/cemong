'use strict';
// 대화 한 번 동안의 도구 실행. 직접 API 방식과 OpenCode 방식이 이 코드를 함께 쓴다. 승인은 언제나 여기(gate)를 지난다.
const { validateArgs } = require('./registry');
const STARTED = { guide: 'guidance_started', search: 'search_started' }; // 도구의 pose → 캐릭터가 할 동작

function createTurn({ registry, gate, bus, send, ctx, maxCalls = Infinity }) {
  const seen = new Map();
  const unresolved = new Set(); // 아직 제대로 끝나지 않은 도구. 하나라도 남으면 기뻐하지 않는다.
  let didWork = false;
  let count = 0;
  if (ctx.asked) gate.learn?.(ctx.session, '', ctx.asked);

  async function execute(call) {
    const tool = registry.get(call.name);
    const report = (status, summary) => send({ type: 'tool', callId: call.id, name: call.name, label: tool?.label || call.name, status, summary });
    if (!tool) return { ok: false, verified: false, summary: call.name === '_invalid' ? '도구 형식이 잘못됐어. JSON을 고쳐 다시 불러줘.' : `${call.name} 도구는 없거나 꺼져 있어.` };
    // 예약한 일처럼 사람이 보고 있지 않을 때는 읽기만 한다. 승인 카드도 띄우지 않는다.
    if (ctx.unattended && tool.risk !== 'read') return { ok: false, verified: false, summary: '지금은 사용자가 보고 있지 않아 읽기만 할 수 있다. 바꾸는 일은 하지 말고, 찾은 내용만 정리해 답할 것.' };
    if ((count += 1) > maxCalls) return { ok: false, verified: false, summary: '한 번에 할 수 있는 일을 다 썼다. 지금까지의 결과로 답할 것.' };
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
        if (ctx.unattended && !ctx.watched) return { ok: false, verified: false, denied: true, summary: '사용자가 보고 있지 않아, 읽은 자료에서 뽑은 값으로는 사내 서버에 물을 수 없다. 지금까지 찾은 내용으로 답하고, 이것은 확인하지 못했다고 적을 것.' };
        return { ok: false, verified: false, denied: true, summary: '사용자가 승인 카드에서 안 하겠다고 눌렀다. 오류나 중복이 아니다. 다른 이유를 지어내지 말고, 안 했다고만 짧게 답할 것. 다시 시도하지 말 것.' };
      }
      ctx.signal.throwIfAborted();
      bus.emit(STARTED[tool.pose] || 'tool_started', { name: tool.name });
      report('running');
      const r = await tool.run(checked.args, ctx);
      const result = { ok: r.ok === true, verified: r.verified === true, summary: r.summary || '', data: r.data };
      // 메일, 창, 팀 글처럼 남이 쓴 내용이 들어왔는지 기억한다.
      if (r.outside === true || (result.data && (['team', 'window'].includes(tool.capability) || JSON.stringify(result.data).includes('<자료')))) ctx.tainted = true;
      if (tool.source && result.data) gate.learn?.(ctx.session, tool.source, typeof result.data === 'string' ? result.data : JSON.stringify(result.data));
      report(!result.ok ? 'failed' : result.verified ? 'done' : 'sent', result.summary);
      return result;
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      console.error('[tool]', tool.name, e);
      report('failed', '하다가 막혔어');
      return { ok: false, verified: false, summary: `실행 중 오류: ${String(e.message).slice(0, 200)}` };
    }
  }

  return {
    async call(call) {
      const result = await execute(call);
      const tool = registry.get(call.name);
      if (tool && tool.risk !== 'read') {
        // 형식이 틀린 호출은 고쳐서 다시 부르면 풀리고, 실행했다가 실패한 일은 같은 일이 성공해야 풀린다.
        const job = `${tool.name}:${call.arguments}`;
        if (result.ok && result.verified) { didWork = true; unresolved.delete(job); unresolved.delete(tool.name); } else unresolved.add(result.invalid ? tool.name : job);
      }
      return result;
    },
    succeeded: () => didWork && !unresolved.size
  };
}
module.exports = { createTurn };
