'use strict';
// 대화 한 번 동안의 도구 실행. 직접 API 방식과 OpenCode 방식이 이 코드를 함께 쓴다. 승인은 언제나 여기(gate)를 지난다.
const { validateArgs } = require('./registry');
const { readOutside } = require('./approve');
const { readCall } = require('./repair');
const { createVault } = require('../privacy/vault');
const { withoutPrivate } = require('../privacy/intake');
const { localTimes } = require('../localTime');
const { note } = require('../trace');
const { words } = require('../site');
const { viewOf, limitViews } = require('./view');
const { forPerson } = require('./plain');
const REPEATS = 12; // 고치고 다시 시험하기처럼 같은 일을 여러 번 하는 도구(repeat)
const HERE = new Set(['window', 'clipboard', 'computer', 'folder', 'papers']); // 이 PC에서 막 읽어 온 글. 사적인 서류면 AI에게 주지 않는다
const STARTED = { guide: 'guidance_started', search: 'search_started' }; // 도구의 pose → 캐릭터가 할 동작

function createTurn({ registry, gate, bus, send, ctx, maxCalls = Infinity }) {
  const seen = new Map();
  const foundViews = new Map();
  const views = () => limitViews(foundViews.values());
  const unresolved = new Set(); // 아직 제대로 끝나지 않은 도구. 하나라도 남으면 기뻐하지 않는다.
  let didWork = false;
  let count = 0;
  const vault = ctx.vault || createVault(); // AI와 주고받는 글에서는 개인정보가 [이름 1] 같은 번호표로 바뀌어 있다
  if (ctx.asked) gate.learn?.(ctx.session, '', vault.restore(ctx.asked));

  async function execute(call) {
    const { tool } = call;
    const report = (status, summary) => { if (status !== 'running') note('tool', { tool: tool?.name, ok: status === 'done' || status === 'sent', code: status }); send({ type: 'tool', callId: call.id, name: call.name, label: tool?.label || call.name, status, summary: summary === undefined ? undefined : forPerson(summary), ...(ctx.free ? { free: true } : {}) }); };
    ctx.free = false;
    if (!tool) return { ok: false, verified: false, summary: call.name === '_invalid' ? '도구 형식이 잘못됐어. JSON을 고쳐 다시 불러줘.' : `${call.name} 도구는 없거나 꺼져 있어.${call.unknown ? ' tool_find로 먼저 찾을 것.' : ''}` };
    // 예약한 일처럼 사람이 보고 있지 않을 때는 읽기만 한다. 승인 카드도 띄우지 않는다.
    if (ctx.unattended && tool.risk !== 'read') return { ok: false, verified: false, summary: '지금은 사용자가 보고 있지 않아 읽기만 할 수 있다. 바꾸는 일은 하지 말고, 찾은 내용만 정리해 답할 것.' };
    if ((count += 1) > (typeof maxCalls === 'function' ? maxCalls() : maxCalls)) return { ok: false, verified: false, summary: '한 번에 할 수 있는 일을 다 썼다. 지금까지의 결과로 답할 것.' };
    const checked = validateArgs(tool.parameters, call.arguments);
    if (!checked.ok) { report('failed', checked.error); return { ok: false, verified: false, invalid: true, summary: checked.error }; }
    // 사내 서버·클립보드로 나가는 값과, 이 PC에서 창이나 파일을 찾는 값(inPc)만 원래대로 되돌린다. 승인 카드에도 실제로 쓸 값이 보인다.
    ctx.opened = false;
    if (tool.source || tool.inPc || ['clipboard', 'computer', 'window'].includes(tool.capability)) {
      const given = JSON.stringify(checked.args);
      checked.args = vault.restoreDeep(checked.args);
      ctx.opened = Boolean(tool.source) && JSON.stringify(checked.args) !== given;
      if (tool.source && vault.masked(checked.args)) { report('failed', '가려진 값이라 못 보내'); return { ok: false, verified: false, summary: '값에 [이름], [이메일]처럼 가려진 표시가 있어 사내 서버로 보낼 수 없다. 저장된 자료에는 개인정보가 없다. 가려진 값 없이 하거나, 꼭 필요하면 사용자에게 그 값을 이번 대화에 직접 적어 달라고 할 것.' }; }
    } else checked.args = vault.plainDeep(checked.args); // 저장하는 도구에는 저장될 모습 그대로 준다. 카드에 보인 글과 남는 글이 같다.
    // 같은 도구를 같은 값으로 세 번 부르면 헛돌고 있는 것이다. 맡은 창에서는 "다음"을 여러 번 누를 수 있고, 단계 수로 따로 막는다.
    const key = `${call.name}:${JSON.stringify(checked.args)}`;
    seen.set(key, (seen.get(key) || 0) + 1);
    if (seen.get(key) > (tool.repeat === true ? REPEATS : 2) && !(tool.granted && tool.risk === 'control')) return { ok: false, verified: false, summary: '같은 일을 이미 해봤어. 다른 방법을 쓰거나 지금까지의 결과로 답할 것.' };
    if (tool.capability === 'web') ctx.triedWeb = true;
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
      const raw = { ok: r.ok === true, verified: r.verified === true, summary: r.summary || '', data: tool.source || HERE.has(tool.capability) ? withoutPrivate(r.data) : localTimes(r.data) };
      const result = vault.hideDeep(raw);
      if (raw.ok && !ctx.unattended && tool.risk === 'read' && tool.view !== false &&
          !['screen', 'window', 'clipboard', 'computer', 'web'].includes(tool.capability) &&
          (tool.view === true || tool.source || tool.capability === 'features')) {
        foundViews.delete(tool.name);
        const clean = (rows) => vault.plainDeep(vault.hideDeep(localTimes(withoutPrivate(rows))));
        const view = viewOf(tool, r.viewData === undefined ? r.data : r.viewData, { names: words().columns, clean });
        if (view) foundViews.set(tool.name, vault.plainDeep(view));
        if (foundViews.size > 3) foundViews.delete(foundViews.keys().next().value);
      }
      // 메일, 창, 팀 글처럼 남이 쓴 내용이 들어왔는지 기억한다.
      if (r.outside === true || (result.data && (['team', 'window', 'computer', 'web'].includes(tool.capability) || JSON.stringify(result.data).includes('<자료')))) readOutside(ctx, tool.source ? '?' : r.from || tool.capability);
      if (tool.source && raw.data) gate.learn?.(ctx.session, tool.source, typeof raw.data === 'string' ? raw.data : JSON.stringify(raw.data));
      report(!raw.ok ? 'failed' : raw.verified ? 'done' : 'sent', raw.summary);
      return result;
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      if (e.friendly) { report('failed', '확인이 필요해'); return { ok: false, verified: false, summary: vault.hide(e.message.slice(0, 500)) }; } // 창 제목이 들어 있을 수 있어 기록에는 남기지 않는다
      console.error('[tool]', tool.name, e);
      report('failed', '하다가 막혔어');
      return { ok: false, verified: false, summary: `실행 중 오류: ${String(e.message).slice(0, 200)}` };
    }
  }

  return {
    async call(given) {
      const { tool, name, args, fixes, unknown } = readCall(registry, given); // 자주 하는 실수를 고친 값. 카드에도 이 값이 보인다
      const call = { id: given.id, tool, name, unknown, arguments: args ?? given.arguments };
      if (fixes.length) note('tool', { tool: name, fix: fixes.join('+') });
      const result = await execute(call);
      if (tool && tool.risk !== 'read') {
        // 형식이 틀린 호출은 고쳐서 다시 부르면 풀리고, 실행했다가 실패한 일은 같은 일이 성공해야 풀린다.
        const job = `${tool.name}:${typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments)}`;
        if (result.ok && result.verified) { didWork = true; unresolved.delete(job); unresolved.delete(tool.name); } else unresolved.add(result.invalid ? tool.name : job);
      }
      return result;
    },
    views,
    details(sources) { const items = views(); return { ...(sources.length ? { sources } : {}), ...(items.length ? { views: items } : {}) }; },
    spent: () => count, succeeded: () => didWork && !unresolved.size
  };
}
// 모델이 말없이 끝냈을 때의 답. 횟수를 다 써서 끝났으면 이어서 시키면 된다고 알려 준다
const emptyAnswer = (spent) => (spent ? '한 번에 할 수 있는 만큼 했어. 여기까지 한 것을 보고, 더 할 게 있으면 "이어서 해 줘"라고 말해 줘.' : '음, 답을 못 만들었어. 조금 다르게 물어봐 줄래?');
module.exports = { emptyAnswer, createTurn };
