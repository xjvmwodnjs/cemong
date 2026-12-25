'use strict';
// 사내 LLM API로 쓰는 연결(connections.json의 for: "llm"). 로그인, 고정 헤더, 허용 주소, 비밀 칸은 다른 연결과 똑같이 쓰고
// 대화 주소와 모델 이름만 더 갖는다. AI에게 도구로 보이지 않고, llm/client.js가 답을 받을 때만 쓴다.
const { ConnectionError, authHeaders, credentialsFor, friendly } = require('./httpApi');
const { createPacer } = require('../opencode/pacer');

function createLlmCaller({ states, enabled, ready, authed, login, fetchFor }) {
  const find = () => [...states().values()].find((s) => s.entry.purpose === 'llm' && enabled(s.entry)) || null;
  const pacer = createPacer({ getLimit: () => find()?.entry.chat.perMinute || 0 });
  return {
    // 켜 둔 연결이 없으면 null. 있는데 아직 못 쓰면 error에 까닭이 있다.
    link() {
      const s = find();
      if (!s) return null;
      const e = s.entry;
      const life = s.life.signal;
      const url = e.baseUrl.replace(/\/+$/, '') + (e.chat.chatPath === '/' ? '' : e.chat.chatPath);
      return {
        id: e.id, label: e.label, model: e.chat.model, extra: e.chat.body || {}, key: `${e.binding}|${e.chat.model}`,
        error: ready(e) ? '' : `설정 → 사내 연결의 '${e.label}': ${s.error || '키를 확인해 줘.'}`,
        keys: () => login.keys(e),
        // 답을 받는 도중에 연결을 끄거나 고치면 그 까닭을 준다.
        stopped: () => (life.aborted ? `${e.label}: 연결이 꺼지거나 바뀌어서 멈췄어.` : ''),
        async send(body, { signal: asked, onWait } = {}) {
          const signal = asked ? AbortSignal.any([asked, life]) : life;
          await pacer.slot(signal, onWait);
          pacer.count();
          try {
            return await authed(s, signal, async () => {
              const res = await fetchFor(e)(url, {
                method: 'POST', body, signal, credentials: credentialsFor(e), redirect: 'error',
                headers: { ...authHeaders(login.entry(e), login.secrets(e)), 'Content-Type': 'application/json', Accept: 'text/event-stream' }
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
  };
}
module.exports = { createLlmCaller };
