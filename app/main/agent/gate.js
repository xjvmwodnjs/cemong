'use strict';
// 승인 문지기. LLM 바깥에서 코드로만 판단한다. 사람이 본 내용과 실행되는 내용은 같은 (얼린) 인자다.
const crypto = require('node:crypto');
const { createKnown } = require('./known');
const { freely } = require('./approve');
const NO_APPROVAL = new Set(['read', 'personal']);
// 남이 쓴 글(메일 등)을 읽은 뒤에는 기억이나 완료 표시도 물어본다. 글 속 지시가 몰래 바꾸는 것을 막기 위해서다.
const plain = (tool, args) => ({ title: `${tool.label || tool.name}, 해도 될까?`, body: Object.values(args).join('\n') });

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
  return o;
}

// offer: 카드에서 "앞으로는 묻지 않기"를 고를 수 있는 일. onOffer가 설정을 바꾸고 그대로 됐으면 true를 돌려준다.
function createGate({ bus, send, timeoutMs = 10 * 60 * 1000, onOffer = () => false, canOffer = () => false, mode = () => 'ask' }) {
  const waiting = new Map();
  const known = createKnown();
  const sessionAllowed = new Set(); // "이번 대화 동안" 허용한 것: session|tool

  function finish(id, decision) {
    const w = waiting.get(id);
    if (!w) return false;
    if (decision === 'session' && !w.allowSession) decision = 'deny'; // 화면이 잘못 보내도 위험한 일은 통째로 허용되지 않는다
    if (decision === 'always') { decision = w.card.offer && onOffer(w.card.offer, w.offerFor) === true ? 'always' : 'once'; }
    if (!['once', 'session', 'always', 'deny'].includes(decision)) decision = 'deny';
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
      ctx.free = false; // 이번 일을 카드 없이 했는지. 나중에 사람에게 알려 줄 때 쓴다(tools/folder.js)
      deepFreeze(args);
      // 방금 카드로 맡은 창 안에서 이어 하는 일. 맡은 것이 끝났으면 false라 아래로 내려간다.
      if (tool.risk === 'control' && !ctx.unattended && tool.granted?.(args, ctx) === true) return true;
      // 맡은 폴더의 파일 고치기를 "묻지 않고"로 고른 동안. 되돌릴 수 있는 고치기에만 있고(tools/folder.js), 명령과 버리기는 언제나 묻는다.
      if (tool.risk === 'write' && tool.capability === 'folder' && !ctx.unattended && !(ctx.tainted && ctx.careful?.() === true) && tool.granted?.(args, ctx) === true) return true;
      // careful: 남의 글에 적힌 말을 따라간 적이 있는 모델(agent/fit.js). 읽는 일이 아니면 모두 묻는다.
      const suspicious = (ctx.tainted === true && tool.confirmAfterReading === true) || (ctx.tainted === true && (ctx.opened === true || (tool.risk !== 'read' && ctx.careful?.() === true)));
      if (NO_APPROVAL.has(tool.risk) && !suspicious) return true;
      const allowSession = tool.risk === 'sensitive' && !tool.askEveryTime;
      const sessionKey = `${ctx.session}|${tool.name}`;
      if (allowSession && sessionAllowed.has(sessionKey)) return true;
      const view = await (tool.preview ? tool.preview(args, ctx) : plain(tool, args));
      // 사람이 본 대상(창, 폴더, 저장 위치)을 여기 묶어 둔다. run은 이것과 다르면 멈춰야 한다.
      ctx.approved = deepFreeze(view.bind ?? null);
      if (ctx.signal?.aborted) return false;
      // 글씨 크기처럼 보이는 것만 바꾸는 설정. 바로 하고 되돌리기를 남긴다(agent/tools/settings.js). 남의 글을 읽은 뒤에는 묻는다
      if (view.light === true && tool.capability === 'settings' && ctx.asked && !ctx.tainted && !ctx.unattended) return true;
      // 채팅으로 시킨 창 맡기. 이 말이 정말 사용자의 것인지는 도구의 preview가 computer/direct.js로 확인했다. 창을 맡는 일에만 있다.
      if (view.granted === true && tool.name === 'screen_start' && !ctx.unattended) return true;
      // 조회만 하는 사내 연결은, 넘기는 값이 사용자의 말이나 그 서버가 준 글에서 온 것이면 묻지 않는다(목록 → 본문처럼 당연한 흐름).
      // 가려 둔 이름·연락처를 되돌려 보내는 조회는, 남이 쓴 글을 읽은 뒤라면 늘 묻는다.
      if (tool.risk === 'read' && tool.source && !(ctx.tainted && ctx.opened) && known.covers(ctx.session, tool, args)) return true;
      if (freely(mode(), tool, view, ctx)) { ctx.free = true; return true; } // 사람이 고른 만큼은 묻지 않는다. 화면의 한 일에 "묻지 않고 함"으로 남는다
      if (ctx.unattended && !ctx.watched) return false; // 볼 사람이 없는 카드를 띄우고 기다리지 않는다
      const id = crypto.randomUUID();
      return new Promise((resolve) => {
        const onAbort = () => finish(id, 'deny');
        // 자리를 비운 사이 열린 채로 남지 않게, 답이 없으면 안 하는 쪽으로 닫는다.
        waiting.set(id, { offerFor: view.offerFor, resolve, allowSession, sessionKey, signal: ctx.signal, onAbort, timer: setTimeout(onAbort, timeoutMs) });
        ctx.signal?.addEventListener('abort', onAbort, { once: true });
        const card = { type: 'approval', id, risk: tool.risk, title: view.title, body: view.body, confirmLabel: view.confirmLabel || '이대로 해줘', allowSession, ...(view.offer && canOffer(view.offer) ? { offer: view.offer } : {}), ...(view.look === 'code' ? { look: 'code' } : {}) }; // look: code면 고정폭으로, +와 - 줄에 색을 넣어 보인다
        waiting.get(id).card = card;
        bus.emit('approval_waiting', { id, title: view.title });
        send(card);
      });
    },
    learn: known.learn,
    respond: finish,
    pending: () => waiting.size,
    cards: () => [...waiting.values()].map((w) => w.card), // 대화창을 닫았다 열어도 다시 보여주려고
    clearSession(session) { known.forget(session); for (const k of sessionAllowed) if (session === undefined || k.startsWith(`${session}|`)) sessionAllowed.delete(k); }
  };
}
module.exports = { createGate };
