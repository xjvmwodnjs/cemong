'use strict';
// 1분에 부를 수 있는 횟수를 넘기지 않게 천천히 간다. 한도에 걸린 뒤에는 잠깐 아예 쉬어서 헛호출을 막는다.
function createPacer({ getLimit, now = Date.now, sleep = (ms, signal) => new Promise((resolve, reject) => { if (signal?.aborted) { reject(signal.reason); return; } const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true }); }) }) {
  let calls = [];
  let coolUntil = 0; let coolFor = ''; // 모델마다 한도가 달라서, 다른 모델로 바꾸면 쉬지 않는다
  let day = '';
  let today = 0;
  const recent = () => { calls = calls.filter((t) => now() - t < 60000); return calls; };
  return {
    count() { const d = new Date(now()).toDateString(); if (d !== day) { day = d; today = 0; } today += 1; calls.push(now()); },
    cool(ms, model = '') { coolUntil = Math.max(model === coolFor ? coolUntil : 0, now() + ms); coolFor = model; },
    coolLeft: (model = coolFor) => (model === coolFor ? Math.max(0, coolUntil - now()) : 0),
    async slot(signal, onWait) {
      const limit = getLimit();
      while (limit > 0 && recent().length >= limit) {
        const left = 60000 - (now() - calls[0]) + 50;
        onWait?.(left);
        await sleep(left, signal);
      }
    },
    stats: () => ({ lastMinute: recent().length, today: new Date(now()).toDateString() === day ? today : 0, coolMs: Math.max(0, coolUntil - now()) })
  };
}
module.exports = { createPacer };
