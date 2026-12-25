'use strict';
// 토큰 발급형 로그인. 설정에 넣은 아이디와 비밀값으로 잠깐 쓰는 토큰을 받아 요청에 붙인다.
// 토큰은 메모리에만 두고, 만료 전에 미리 바꾸고, 여러 요청이 겹쳐도 한 번만 받는다.
const { ConnectionError, readText, friendly } = require('./httpApi');

const DEFAULT_TTL_MS = 10 * 60000; // 서버가 언제까지인지 말해 주지 않을 때
const EARLY_MS = 30000;
const FAIL_REST_MS = 5000; // 틀린 비밀값으로 잇달아 두드리면 계정이 잠길 수 있다
const MSG = {
  wrong: '토큰을 받지 못했어. 설정에 넣은 아이디와 비밀값을 확인해 줘.',
  shape: '토큰 서버의 답에서 토큰을 찾지 못했어. 연결의 auth.pick을 확인해 줘.',
  policy: '팀 정책에서 이 토큰 서버 주소를 허용하지 않아.',
  closed: '요청을 중단했어.'
};
const isToken = (e) => e?.auth?.type === 'token';
const at = (value, selector) => selector.split('.').reduce((o, k) => (o != null && Object.hasOwn(Object(o), k) ? o[k] : undefined), value);

function createTokenLogin({ fetch, secretsOf, hostAllowed, stepTimeoutMs = 15000, now = Date.now }) {
  const held = new Map(); // 연결 id → { fingerprint, token, until }
  const asking = new Map(); // 연결 id → { task, life }
  const failed = new Map();
  let closed = false;
  const read = (e) => { const h = held.get(e.id); return h && h.fingerprint === e.fingerprint ? h : null; };

  async function issue(e, signal) {
    const a = e.auth;
    if (!hostAllowed(new URL(a.tokenUrl).origin)) throw new ConnectionError(MSG.policy);
    const secrets = secretsOf(e);
    const id = a.clientId || secrets.get('login_id') || '';
    const secret = secrets.get('login_secret') || '';
    if (!secret) throw new ConnectionError('설정에서 이 연결의 키를 넣어줘.');
    const body = Object.fromEntries(Object.entries(a.body).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/\{(id|secret)\}/g, (_, n) => (n === 'id' ? id : secret)) : v]));
    const headers = { Accept: 'application/json', 'Content-Type': a.send === 'json' ? 'application/json' : 'application/x-www-form-urlencoded;charset=UTF-8' };
    if (a.send === 'basic') headers.Authorization = 'Basic ' + Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`, 'utf8').toString('base64');
    const res = await fetch(a.tokenUrl, {
      method: 'POST', headers, credentials: 'omit', redirect: 'error', signal,
      body: a.send === 'json' ? JSON.stringify(body) : new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString()
    }).catch((error) => { throw signal.aborted && error?.name === 'AbortError' ? error : new ConnectionError('토큰 서버: ' + friendly(error)); });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      if ([400, 401, 403].includes(res.status)) throw new ConnectionError(MSG.wrong);
      throw new ConnectionError(res.status === 429 ? '토큰 요청이 너무 많아. 잠시 뒤에 다시 해줘.' : res.status >= 500 ? '토큰 서버에 문제가 생겼어. 잠시 뒤에 다시 해줘.' : '토큰 서버가 요청을 받지 않았어. 연결의 auth.tokenUrl을 확인해 줘.');
    }
    let json;
    try { json = JSON.parse(await readText(res)); } catch (err) { if (err instanceof ConnectionError) throw err; throw new ConnectionError(MSG.shape); }
    const token = at(json, a.pick);
    if (typeof token !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(token)) throw new ConnectionError(MSG.shape);
    const says = Number(at(json, a.expiresPick));
    const ttl = a.ttlSec ? a.ttlSec * 1000 : says > 0 ? says * 1000 : DEFAULT_TTL_MS;
    return { fingerprint: e.fingerprint, token, until: now() + Math.max(ttl - Math.min(EARLY_MS, ttl / 5), 1000) };
  }

  function drop(id) {
    asking.get(id)?.life.abort();
    asking.delete(id); held.delete(id); failed.delete(id);
  }

  return {
    needsButton: false,
    signedIn: () => true, // 비밀값이 있으면 필요할 때 스스로 받는다. 비밀값이 없는 것은 비밀 칸 확인이 먼저 막는다
    needMessage: () => MSG.wrong,
    origins: (e) => { const { origin } = new URL(e.auth.tokenUrl); return hostAllowed(origin) ? [origin] : []; },
    keys: (e) => { const h = read(e); return h ? [h.token] : []; },
    header: (e) => ({ name: e.auth.header, value: read(e) ? e.auth.prefix + read(e).token : '' }),
    async fresh(e, { force = false, stale } = {}) {
      if (closed) throw new ConnectionError(MSG.closed);
      const h = read(e);
      if (h && (force ? h.token !== stale : h.until > now())) return h.token;
      const bad = failed.get(e.id);
      if (bad && bad.fingerprint === e.fingerprint && bad.until > now()) throw bad.error;
      if (!asking.has(e.id)) {
        const life = new AbortController();
        const mine = { life };
        mine.task = issue(e, AbortSignal.any([life.signal, AbortSignal.timeout(stepTimeoutMs)])).then((next) => {
          if (life.signal.aborted) throw new ConnectionError(MSG.closed);
          held.set(e.id, next); failed.delete(e.id);
          return next.token;
        }, (error) => {
          if (!life.signal.aborted && error instanceof ConnectionError) failed.set(e.id, { fingerprint: e.fingerprint, error, until: now() + FAIL_REST_MS });
          throw error;
        }).finally(() => { if (asking.get(e.id) === mine) asking.delete(e.id); });
        asking.set(e.id, mine);
      }
      return asking.get(e.id).task;
    },
    cancel: drop,
    sync() {},
    reset() { for (const id of new Set([...held.keys(), ...asking.keys(), ...failed.keys()])) drop(id); },
    close() { closed = true; for (const id of [...asking.keys()]) drop(id); held.clear(); }
  };
}

module.exports = { createTokenLogin, isToken };
