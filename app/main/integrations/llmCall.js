'use strict';
// 사내 LLM API로 쓰는 연결(connections.json의 for: "llm")과 이미지 모델 연결(for: "vision"). 로그인, 고정 헤더, 허용 주소, 비밀 칸은
// 다른 연결과 똑같이 쓰고 대화 주소와 모델 이름만 더 갖는다. AI에게 도구로 보이지 않고, llm/client.js와 llm/vision.js가 답을 받을 때만 쓴다.
const { ConnectionError, authHeaders, credentialsFor, friendly } = require('./httpApi');
const { createPacer } = require('../opencode/pacer');

function createLlmCaller({ states, enabled, ready, authed, login, fetchFor }) {
  const find = (purpose) => [...states().values()].find((s) => s.entry.purpose === purpose && enabled(s.entry)) || null;
  // 1분 횟수는 연결마다 센다. 대화와 그림이 한 연결을 쓰면 함께 센다.
  const pacers = Object.fromEntries(['llm', 'vision'].map((p) => [p, createPacer({ getLimit: () => find(p)?.entry.chat.perMinute || 0 })]));

  function open(s, path) {
    const e = s.entry;
    const life = s.life.signal;
    const pacer = pacers[e.purpose];
    const url = e.baseUrl.replace(/\/+$/, '') + (path === '/' ? '' : path);
    return {
      id: e.id, label: e.label,
      error: ready(e) ? '' : `설정 → 사내 연결의 '${e.label}': ${s.error || '키를 확인해 줘.'}`,
      keys: () => login.keys(e),
      // 답을 받는 도중에 연결을 끄거나 고치면 그 까닭을 준다.
      stopped: () => (life.aborted ? `${e.label}: 연결이 꺼지거나 바뀌어서 멈췄어.` : ''),
      async send(body, { signal: asked, onWait, accept = 'text/event-stream' } = {}) {
        const signal = asked ? AbortSignal.any([asked, life]) : life;
        await pacer.slot(signal, onWait);
        pacer.count();
        try {
          return await authed(s, signal, async () => {
            const res = await fetchFor(e)(url, {
              method: 'POST', body, signal, credentials: credentialsFor(e), redirect: 'error',
              headers: { ...authHeaders(login.entry(e), login.secrets(e)), 'Content-Type': 'application/json', Accept: accept }
            });
            if (res.status !== 401 || !login.of(e)) return res;
            res.body?.cancel().catch(() => {});
            throw new ConnectionError('인증이나 권한을 확인해 줘.', 401); // authed가 로그인을 갱신하고 한 번 더 보낸다
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          throw Object.assign(new Error(friendly(error)), { say: `${e.label}: ${friendly(error)}`, unreached: !(error instanceof ConnectionError) });
        }
      }
    };
  }
  return {
    // 켜 둔 연결이 없으면 null. 있는데 아직 못 쓰면 error에 까닭이 있다.
    link() {
      const s = find('llm');
      if (!s) return null;
      const { chat, binding } = s.entry;
      return { ...open(s, chat.chatPath), model: chat.model, extra: chat.body || {}, key: `${binding}|${chat.model}` };
    },
    // 그림을 보낼 곳. sure: 사람이 이미지 모델이라고 적은 것. 안 적었으면 대화 모델을 주는데, 그림을 보는지는 아직 모른다.
    eye() {
      const s = find('vision') || find('llm');
      if (!s) return null;
      const { chat, image, binding } = s.entry;
      const to = image || { model: chat.model, path: chat.chatPath, style: 'auto', ...(chat.body ? { extra: chat.body } : {}) };
      return { ...open(s, to.path), ...to, sure: Boolean(image), key: JSON.stringify([binding, to]) };
    }
  };
}
module.exports = { createLlmCaller };
