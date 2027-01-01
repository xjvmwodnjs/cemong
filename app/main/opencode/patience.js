'use strict';
// 답을 기다리는 동안 지켜본다. 너무 조용하면 멈추고, 그 전에 평소보다 늦으면 다른 모델로 바꿀지 물어볼 수 있게 알린다(choices.js가 고를 모델을 붙인다).
const { EngineError, classify, TEXT } = require('./errors');
const SLOW = { least: 15000, most: 60000, usual: 25000 }; // 평소 첫 답까지 걸린 시간의 세 배를 기다리되, 이 사이에서

/* slot: 지금 대화, quietMs: 이만큼 조용하면 멈춤, usualMs: 이 모델이 평소 첫 답까지 걸리는 시간(모르면 0), halt(error): 멈추기 */
function watchAnswer({ slot, quietMs, usualMs = 0, pacer, halt }) {
  const slowMs = Math.min(usualMs ? Math.min(SLOW.most, Math.max(SLOW.least, usualMs * 3)) : SLOW.usual, quietMs / 2);
  let told = false;
  const tell = (message, why) => { if (told || !slot.timing) return; told = true; slot.send({ type: 'slow', message, why }); };
  const timer = setInterval(() => {
    const quiet = slot.waiting ? 0 : Date.now() - slot.active;
    if (quiet > quietMs) halt(new EngineError('답이 너무 오래 걸려서 멈췄어. 질문을 조금 줄여볼까?', 'timeout'));
    else if (quiet > slowMs) tell('평소보다 답이 늦네. 더 기다려도 되고, 다른 AI로 바꿔도 돼.', 'slow');
  }, 1000);
  return {
    close: () => clearInterval(timer),
    // OpenCode가 스스로 다시 해 보는 중이다
    retry(e) {
      pacer.count();
      const why = classify(e.raw);
      if (why === 'auth' || why === 'model') return; // 기다려도 안 풀린다. 곧 오류로 끝난다.
      const limited = why === 'limit'; const wait = Number.isFinite(e.at) ? e.at - Date.now() : 0;
      if (limited && (e.attempt > 3 || wait > 90000)) { halt(new EngineError(TEXT.limit, 'limit')); return; }
      slot.send({ type: 'waiting', message: limited ? '사내 AI가 붐벼서 차례를 기다리고 있어...' : '연결이 잠깐 끊겨서 다시 해보는 중이야...' });
      if (e.attempt > 1 || wait > 8000) tell(limited ? '지금 이 AI가 붐벼. 기다려도 되고, 다른 AI로 바꿔도 돼.' : '이 AI가 자꾸 끊겨. 기다려도 되고, 다른 AI로 바꿔도 돼.', limited ? 'limit' : 'other');
    }
  };
}
module.exports = { watchAnswer, SLOW };
