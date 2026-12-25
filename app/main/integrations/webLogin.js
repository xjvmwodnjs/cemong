'use strict';
// 웹 화면 로그인의 상태. 창과 쿠키는 webSessions.js가 갖고, 여기서는 언제 로그인하고 언제 끝났다고 볼지를 정한다.
// 로그인은 사용자가 단추를 눌렀을 때만 시작한다. 쓰다가 시간이 다 되면 보이지 않는 창으로 한 번만 이어 본다(회사 로그인이 살아 있으면 그대로 된다).
const { ConnectionError } = require('./httpApi');

const isWeb = (e) => e?.auth?.type === 'web';
const NEED = '로그인이 필요해. 연결 카드에서 "로그인"을 눌러 줘.';
const GONE = '로그인 시간이 끝났어. 연결 카드에서 다시 로그인해 줘.';
const POLICY = '팀 정책에서 이 로그인 서버 주소를 허용하지 않아.';
const LOGIN_MS = 5 * 60000;
const RENEW_MS = 12000;
const wanted = (e) => [e.origin, ...e.auth.loginServers];

// 로그인이 없으면 로그인 화면으로 보내거나 화면(HTML)을 돌려주는 시스템이 많다. 둘 다 "로그인이 끝났다"로 본다.
function loggedOut(status) { return Object.assign(new ConnectionError(GONE, status), { relogin: true }); }
async function askWithCookies(sessions, e, url, options) {
  let res;
  try { res = await sessions.fetch(e, url, options); } catch (error) {
    if (/redirect/i.test(String(error?.message))) throw loggedOut(401);
    throw error;
  }
  if (res.ok && /^\s*(?:text\/html|application\/xhtml)/i.test(res.headers.get('content-type') || '')) {
    res.body?.cancel().catch(() => {});
    throw loggedOut(401);
  }
  return res;
}

// 로그인하라는 화면을 정상(200)이라고 하면서 종류도 안 적는 서버가 있다. 첫 글자가 자료(JSON)인지까지 본다.
async function givesData(res) {
  const reader = res.ok && res.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (!text.trim() && text.length < 1000) { const { done, value } = await reader.read(); if (done) break; text += decoder.decode(value, { stream: true }); }
  } finally { reader.cancel().catch(() => {}); }
  return /^\s*[[{]/.test(text);
}

function createWebLogin({ sessions, hostAllowed, loginAllowed, onChange = () => {}, loginTimeoutMs = LOGIN_MS, renewMs = RENEW_MS }) {
  const inside = new Map(); // 연결 id → fingerprint. 로그인된 것만
  const pending = new Map();
  const renewing = new Map();
  const gone = new Set();
  let closed = false;
  const signedIn = (e) => inside.get(e.id) === e.fingerprint;

  // 로그인이 됐는지는 화면 모양으로 짐작하지 않고, 설정한 확인 경로가 자료를 주는지로 정한다.
  async function works(e, signal) {
    const base = e.baseUrl.replace(/\/+$/, '');
    try {
      const res = await askWithCookies(sessions, e, base + e.test, { method: 'GET', credentials: 'include', redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
      return await givesData(res);
    } catch { return false; }
  }

  async function enter(e, { hidden, signal, timeoutMs }) {
    if (!sessions) throw new ConnectionError('이 앱에서는 웹 로그인 창을 열 수 없어.');
    if (!loginAllowed(e) || !wanted(e).every(hostAllowed)) throw new ConnectionError(POLICY);
    const until = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const { blocked } = await sessions.enter(e, { hidden, signal: until, done: () => works(e, until) }).catch((error) => {
      if (signal.aborted) throw new ConnectionError('로그인을 취소했어.');
      if (until.aborted) throw new ConnectionError('로그인을 기다리다 시간이 지났어. 다시 눌러 줘.');
      throw error;
    });
    if (signal.aborted) throw new ConnectionError('로그인을 취소했어.');
    if (blocked === undefined) return;
    throw new ConnectionError(blocked.length
      ? `로그인을 마치지 못했어. 허용하지 않은 주소로 가려고 해서 막았어: ${blocked.join(', ')}. 사내 로그인 서버가 맞으면 연결의 auth.loginServers에 넣어 줘.`
      : '로그인 창이 닫혔어. 다시 눌러 줘.');
  }

  function drop(e, why) {
    inside.delete(e.id);
    if (why === 'expired') gone.add(e.id); else { gone.delete(e.id); sessions?.forget(e.id); }
  }

  function reset() {
    for (const life of [...pending.values(), ...[...renewing.values()].map((r) => r.life)]) life.abort();
    inside.clear(); gone.clear(); sessions?.forgetAll();
  }

  return {
    needsButton: true,
    signedIn,
    status: (e) => ({ needed: !signedIn(e), signedIn: signedIn(e), busy: pending.has(e.id) }),
    needMessage: (e) => (gone.has(e.id) ? GONE : NEED),
    origins: () => [], // 이 연결은 자기 세션으로만 나간다
    keys: () => [],
    fetch: (e) => (url, options) => askWithCookies(sessions, e, url, options),
    async fresh(e, { force = false } = {}) {
      if (!signedIn(e)) throw new ConnectionError(gone.has(e.id) ? GONE : NEED);
      if (!force) return e.fingerprint;
      if (!renewing.has(e.id)) {
        const life = new AbortController();
        const mine = { life };
        mine.task = enter(e, { hidden: true, signal: life.signal, timeoutMs: renewMs }).then(() => e.fingerprint, () => {
          if (!life.signal.aborted && signedIn(e)) { drop(e, 'expired'); onChange(); }
          throw Object.assign(new ConnectionError(GONE), { relogin: true });
        }).finally(() => { if (renewing.get(e.id) === mine) renewing.delete(e.id); });
        renewing.set(e.id, mine);
      }
      return renewing.get(e.id).task;
    },
    async login(e) {
      if (closed) return { ok: false, error: '앱을 끄는 중이야.' };
      if (pending.has(e.id)) return { ok: false, error: '이미 로그인 창이 열려 있어. 그 창에서 마저 해 줘.' };
      const life = new AbortController();
      pending.set(e.id, life);
      onChange();
      try {
        await enter(e, { hidden: false, signal: life.signal, timeoutMs: loginTimeoutMs });
        if (!loginAllowed(e)) throw new ConnectionError(POLICY);
        inside.set(e.id, e.fingerprint); gone.delete(e.id);
        return { ok: true, message: '로그인했어! 이제 이 연결을 쓸 수 있어. 앱을 끄면 로그인도 함께 지워져.' };
      } finally { pending.delete(e.id); onChange(); }
    },
    cancel(id) { pending.get(id)?.abort(); renewing.get(id)?.life.abort(); inside.delete(id); gone.delete(id); sessions?.forget(id); },
    sync(e) {
      if (loginAllowed(e)) return;
      pending.get(e.id)?.abort(); renewing.get(e.id)?.life.abort();
      drop(e); // 연결을 끄면 로그인 쿠키도 버린다. 로그인하던 중이었으면 그때까지 받은 것도
    },
    logout(e) {
      pending.get(e.id)?.abort(); renewing.get(e.id)?.life.abort();
      drop(e);
      return { ok: true, message: '로그아웃했어. 다시 쓰려면 로그인해 줘.' };
    },
    reset,
    close() { closed = true; reset(); }
  };
}

module.exports = { createWebLogin, isWeb, askWithCookies };
