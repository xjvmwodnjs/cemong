'use strict';
// 승인 문지기. LLM 바깥에서 코드로만 판단한다. 사람이 본 내용과 실행되는 내용은 같은 (얼린) 인자다.
const crypto = require('node:crypto');
const NO_APPROVAL = new Set(['read', 'personal']);
// 남이 쓴 글(메일 등)을 읽은 뒤에는 기억이나 완료 표시도 물어본다. 글 속 지시가 몰래 바꾸는 것을 막기 위해서다.
const plain = (tool, args) => ({ title: `${tool.label || tool.name}, 해도 될까?`, body: Object.values(args).join('\n') });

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
      const suspicious = ctx.tainted === true && tool.confirmAfterReading === true;
      if (NO_APPROVAL.has(tool.risk) && !suspicious) return true;
      const allowSession = tool.risk === 'sensitive' && !tool.askEveryTime;
      const sessionKey = `${ctx.session}|${tool.name}`;
      if (allowSession && sessionAllowed.has(sessionKey)) return true;
      const view = await (tool.preview ? tool.preview(args, ctx) : plain(tool, args));
      // 사람이 본 대상(창, 폴더, 저장 위치)을 여기 묶어 둔다. run은 이것과 다르면 멈춰야 한다.
      ctx.approved = deepFreeze(view.bind ?? null);
      if (ctx.signal?.aborted) return false;
      const id = crypto.randomUUID();
      return new Promise((resolve) => {
        const onAbort = () => finish(id, 'deny');
        // 자리를 비운 사이 열린 채로 남지 않게, 답이 없으면 안 하는 쪽으로 닫는다.
        waiting.set(id, { resolve, allowSession, sessionKey, signal: ctx.signal, onAbort, timer: setTimeout(onAbort, timeoutMs) });
        ctx.signal?.addEventListener('abort', onAbort, { once: true });
        const card = { type: 'approval', id, risk: tool.risk, title: view.title, body: view.body, confirmLabel: view.confirmLabel || '이대로 해줘', allowSession };
        waiting.get(id).card = card;
        bus.emit('approval_waiting', { id, title: view.title });
        send(card);
      });
    },
    respond: finish,
    pending: () => waiting.size,
    cards: () => [...waiting.values()].map((w) => w.card), // 대화창을 닫았다 열어도 다시 보여주려고
    clearSession(session) { for (const k of sessionAllowed) if (k.startsWith(`${session}|`)) sessionAllowed.delete(k); }
  };
}
module.exports = { createGate };
