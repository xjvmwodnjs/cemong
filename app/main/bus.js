'use strict';
// 앱 안의 모든 사건이 지나가는 통로. 캐릭터 상태는 LLM이 아니라 이 사건들이 바꾼다.
function createBus() {
  const map = new Map();
  return {
    on(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
      return () => map.get(type).delete(fn);
    },
    emit(type, payload) {
      for (const fn of [...(map.get(type) || []), ...(map.get('*') || [])]) {
        // 듣는 쪽 하나가 실패해도 나머지는 계속 받아야 한다.
        try { fn(payload, type); } catch (e) { console.error('[bus]', type, e); }
      }
    }
  };
}
module.exports = { createBus };
