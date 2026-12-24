'use strict';
// 지금 먼저 말을 걸어도 되나. 스케줄러와 기능들이 같은 횟수를 나눠 써서 합쳐도 시간당 한도를 넘지 않는다.
const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// 밤을 넘기는 구간(19:00~08:00)도 처리한다.
function isQuiet(now, start, end) {
  const t = now.getHours() * 60 + now.getMinutes();
  const a = minutes(start);
  const b = minutes(end);
  if (a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

function createLimiter({ getConfig, isBusy = () => false, isFocused = () => false }) {
  let spoken = []; // 최근 한 시간에 말한 시각
  return {
    // 사용자가 직접 맡긴 알림(asked)은 조용한 시간과 횟수에 걸리지 않는다.
    // counted: false는 횟수는 세지 않고 말해도 되는 때인지만 본다(새 자료 도착 등).
    allow(d, { asked = false, counted = true } = {}) {
      const c = getConfig();
      if (c.pet.dnd || isBusy()) return false;
      if (asked) return true;
      if (isFocused() || !c.proactive.enabled || isQuiet(d, c.proactive.quietStart, c.proactive.quietEnd)) return false;
      if (!counted) return true;
      spoken = spoken.filter((t) => d - t < 3600000);
      return spoken.length < c.proactive.maxPerHour;
    },
    spoke: (d) => { spoken.push(d); }
  };
}
module.exports = { createLimiter, isQuiet, minutes };
