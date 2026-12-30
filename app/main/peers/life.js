'use strict';
/* 서비스 하나의 끝. 기능을 끄거나 자리를 옮기거나 자료를 모두 지우면 end()를 부른다.
   그 순간부터 하던 일이 남아 있어도 우편함에 아무것도 넣지 않고, 내 PC에도 적지 않는다. 답을 기다리던 일이 나중에 깨어나 거둔 명함을 도로 갖다 놓지 않게 한다. */
const OFF = '동료 기능을 방금 껐어.';

function createLife({ getPost, kv }) {
  let over = false;
  const jobs = new Set();
  const live = (run) => (...args) => { if (over) throw new Error(OFF); return run(...args); };
  return {
    over: () => over,
    // 우편함을 만지는 일. 끝낼 때 이 일들이 모두 멈춘 것을 보고 거둔다
    job: (run) => async (...args) => {
      if (over) return { ok: false, off: true, error: OFF };
      const mine = run(...args);
      jobs.add(mine);
      try { return await mine; } finally { jobs.delete(mine); }
    },
    getPost() { const post = over ? null : getPost(); return post && Object.fromEntries(Object.entries(post).map(([k, v]) => [k, typeof v === 'function' ? live(v) : v])); },
    kv: { get: kv.get, set: (k, v) => { if (!over) kv.set(k, v); } },
    async end() { over = true; if (jobs.size) await Promise.allSettled([...jobs]); }
  };
}
module.exports = { createLife, OFF };
