'use strict';
// 승인 문지기. LLM 바깥에서 코드로만 판단한다. 사람이 본 내용과 실행되는 내용은 같은 (얼린) 인자다.
const crypto = require('node:crypto');
const NO_APPROVAL = new Set(['read', 'personal']);

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
  return o;
}

function createGate({ bus, send, timeoutMs = 10 * 60 * 1000 }) {
  const waiting = new Map();
  const sessionAllowed = new Set(); // "이번 대화 동안" 허용한 것: session|tool

  function finish(id, decision) {
    const w = waiting.get(id);
    if (!w) return false;
    if (decision === 'session' && !w.allowSession) decision = 'deny'; // 화면이 잘못 보내도 위험한 일은 통째로 허용되지 않는다
    if (!['once', 'session', 'deny'].includes(decision)) decision = 'deny';
    waiting.delete(id);
    clearTimeout(w.timer);
    w.signal?.removeEventListener('abort', w.onAbort);
    if (decision === 'session') sessionAllowed.add(w.sessionKey);
    send({ type: 'approval_closed', id, decision });
    w.resolve(decision !== 'deny');
    return true;
  }

  return {
    async ask(tool, args, ctx) {
      deepFreeze(args);
      if (NO_APPROVAL.has(tool.risk)) return true;
      const allowSession = tool.risk === 'sensitive';
      const sessionKey = `${ctx.session}|${tool.name}`;
      if (allowSession && sessionAllowed.has(sessionKey)) return true;
      const view = await tool.preview(args, ctx);
      if (ctx.signal?.aborted) return false;
      const id = crypto.randomUUID();
      return new Promise((resolve) => {
        const onAbort = () => finish(id, 'deny');
        // 자리를 비운 사이 열린 채로 남지 않게, 답이 없으면 안 하는 쪽으로 닫는다.
        waiting.set(id, { resolve, allowSession, sessionKey, signal: ctx.signal, onAbort, timer: setTimeout(onAbort, timeoutMs) });
        ctx.signal?.addEventListener('abort', onAbort, { once: true });
        bus.emit('approval_waiting', { id, title: view.title });
        send({ type: 'approval', id, risk: tool.risk, title: view.title, body: view.body, confirmLabel: view.confirmLabel || '이대로 해줘', allowSession });
      });
    },
    respond: finish,
    pending: () => waiting.size,
    clearSession(session) { for (const k of sessionAllowed) if (k.startsWith(`${session}|`)) sessionAllowed.delete(k); }
  };
}
module.exports = { createGate };
