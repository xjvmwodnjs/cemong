'use strict';
/* 저장 서버가 사내 로그인(SSO)을 맡는 방식(auth.type "sso", docs/LOGIN.md). 앱은 회사 로그인이 어떤 방식인지 모른다.
   기본 브라우저로 서버의 로그인 주소를 열고, 이 PC(127.0.0.1)로 돌아온 한 번짜리 값을 출입증으로 바꿔 잠가 둔다.
   비밀번호는 CE몽을 거치지 않는다. */
const crypto = require('node:crypto');
const { ConnectionError, readText } = require('./httpApi');
const { secureUrl } = require('./oauthConfig');
const { listenOnce, MSG, LOGIN_TIMEOUT_MS } = require('./oauth');

const isSso = (e) => e?.auth?.type === 'sso';
const slot = (e) => `${e.id}:(sso)`;
const NEED = '회사 계정으로 로그인해 줘.';
const GONE = '로그인이 풀렸어. 다시 로그인해 줘.';
const FAIL = '로그인은 했는데 서버가 출입증을 주지 않았어. 다시 해 보고, 또 그러면 관리자에게 알려 줘.';
const random = (n) => crypto.randomBytes(n).toString('base64url');
const where = (e, path) => e.baseUrl.replace(/\/+$/, '') + path;

function createSsoLogin({ secrets, fetch, openExternal, loginAllowed, onChange = () => {}, loginTimeoutMs = LOGIN_TIMEOUT_MS, stepTimeoutMs = 15000, now = Date.now }) {
  const cache = new Map(); // 연결 → { fingerprint, record }
  const pending = new Map();
  const gone = new Set();

  function read(e) {
    const hit = cache.get(e.id);
    if (hit?.fingerprint === e.fingerprint) return hit.record && hit.record.until * 1000 > now() ? hit.record : null;
    let record = null;
    try { record = JSON.parse(secrets.getNamed(slot(e), e.binding) || 'null'); } catch { /* 못 읽으면 다시 로그인한다 */ }
    if (typeof record?.ticket !== 'string' || typeof record.until !== 'number') record = null;
    cache.set(e.id, { fingerprint: e.fingerprint, record });
    return record && record.until * 1000 > now() ? record : null;
  }
  function keep(e, record, stay = true) {
    cache.set(e.id, { fingerprint: e.fingerprint, record });
    gone.delete(e.id);
    const r = secrets.setNamed(slot(e), e.binding, record && stay ? JSON.stringify(record) : '');
    return r?.ok !== false; // 못 적어도 이번에 켜 둔 동안은 쓴다
  }
  async function run(e, signal) {
    const [state, verifier] = [random(24), random(32)];
    const listener = await listenOnce({ state, requireIss: false, timeoutMs: loginTimeoutMs, signal });
    try {
      const url = new URL(where(e, '/entry/login'));
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      for (const [k, v] of Object.entries({ port: listener.port, state, challenge })) url.searchParams.set(k, v);
      if (!secureUrl(url)) throw new ConnectionError(MSG.insecure);
      if (await Promise.resolve(openExternal(url.href)).catch(() => false) === false) throw new ConnectionError(MSG.browser);
      const code = await listener.result;
      const r = await fetch(where(e, '/entry/ticket'), { method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(stepTimeoutMs)]),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ code, verifier }) });
      let v = null;
      try { v = JSON.parse(await readText(r)); } catch { /* 아래에서 말한다 */ }
      if (!r.ok || typeof v?.ticket !== 'string' || !/^[\w.-]{20,4096}$/.test(v.ticket) || !(v.until * 1000 > now())) throw new ConnectionError(FAIL, r.status);
      if (signal.aborted || !loginAllowed(e)) throw new ConnectionError(MSG.cancelled);
      keep(e, { ticket: v.ticket, until: v.until }, v.keep !== false);
      return { ok: true, message: '로그인했어!' };
    } finally { listener.close(); }
  }
  return {
    needsButton: true,
    signedIn: (e) => Boolean(read(e)),
    until: (e) => (read(e)?.until || 0) * 1000,
    status: (e) => ({ needed: !read(e), signedIn: Boolean(read(e)), busy: pending.has(e.id) }),
    needMessage: (e) => (gone.has(e.id) ? GONE : NEED),
    header: (e) => ({ name: 'Authorization', value: read(e) ? `Bearer ${read(e).ticket}` : '' }),
    origins: () => [], keys: (e) => [read(e)?.ticket].filter(Boolean),
    // 서버가 출입증을 받지 않으면(뺐거나 기한이 지남) 버리고 다시 로그인하게 한다
    async fresh(e, { force = false, stale } = {}) {
      const record = read(e);
      if (record && (!force || (stale && record.ticket !== stale))) return record.ticket;
      if (record) { keep(e, null); gone.add(e.id); onChange(); }
      throw Object.assign(new ConnectionError(gone.has(e.id) ? GONE : NEED), { relogin: true });
    },
    async login(e) {
      if (pending.has(e.id)) return { ok: false, busy: true, error: '이미 로그인을 기다리는 중이야. 브라우저에서 마저 해 줘.' };
      const life = new AbortController();
      pending.set(e.id, life);
      onChange();
      try { return await run(e, life.signal); } catch (error) { return { ok: false, error: error instanceof ConnectionError ? error.message : '저장 서버에 닿지 않아. 회사 네트워크인지 확인해 줘.' }; } finally {
        if (pending.get(e.id) === life) pending.delete(e.id);
        onChange();
      }
    },
    logout(e) { keep(e, null); onChange(); return { ok: true }; },
    cancel(id) { pending.get(id)?.abort(); cache.delete(id); },
    sync() {}, reset() { for (const p of pending.values()) p.abort(); cache.clear(); }, close() { this.reset(); }
  };
}
module.exports = { createSsoLogin, isSso };
