'use strict';
// 숨 고르기. 긴 일을 여러 토막으로 나눠 할 때, 10ms 넘게 붙잡고 있었으면 캐릭터와 화면이 먼저 움직이게 잠깐 비킨다.
//   const rest = createBreath();
//   for (const row of rows) { …; if (rest.due()) await rest(); }
function createBreath(ms = 10) {
  let from = performance.now();
  const rest = async () => { await new Promise((resolve) => { setImmediate(resolve); }); from = performance.now(); };
  return Object.assign(rest, { due: () => performance.now() - from >= ms });
}
module.exports = { createBreath };
