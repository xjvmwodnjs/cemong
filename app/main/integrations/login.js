'use strict';
// 연결별 회사 계정 로그인 상태: 토큰 보관(암호화 저장소), 자동 갱신(동시에 한 번만), 로그인·로그아웃.
// 로그인은 사용자가 단추를 눌렀을 때만 시작하고, 앱 안에 로그인 창을 띄우지 않고 기본 브라우저를 연다.
const { ConnectionError } = require('./httpApi');
const { secureUrl } = require('./oauthConfig');
const oauth = require('./oauth');

const isOauth = (e) => e?.auth?.type === 'oauth';
const targetUrl = (e) => e.url || e.baseUrl;
const slot = (e) => e.id + ':(oauth)';
const NEED_LOGIN = '로그인이 필요해. 연결 카드에서 "로그인"을 눌러 줘.';
const MOVED_LOGIN = '주소가 바뀌어서 다시 로그인해 줘.';
const POLICY = '팀 정책에서 이 인증 서버 주소를 허용하지 않아.';

function createLogin({
  secrets, fetch, openExternal, hostAllowed, loginAllowed, refreshBindingCurrent, onChange = () => {},
  stepTimeoutMs = 15000, loginTimeoutMs = oauth.LOGIN_TIMEOUT_MS, now = Date.now
}) {
  const cache = new Map();
  const refreshing = new Map();
  const refreshAborts = new Map();
  const pending = new Map();
  const consents = new Map();
  const opening = new Map();
  const expired = new Set();
  const generation = new Map();
  let closed = false;

  const bump = (id) => {
    generation.set(id, (generation.get(id) || 0) + 1);
    refreshAborts.get(id)?.abort();
    refreshAborts.delete(id);
    refreshing.delete(id);
  };
  const hasOauthStore = () => typeof secrets?.getOauth === 'function' && typeof secrets?.setOauth === 'function';

  // 저장된 기록이 지금 연결 주소·설정한 인증 서버·clientId와 맞을 때만 쓴다.
  function valid(rec, e) {
    if (!rec || rec.v !== 1 || ![rec.issuer, rec.tokenEndpoint, rec.access, rec.clientId].every((v) => typeof v === 'string' && v)) return null;
    if (!oauth.validToken(rec.access) || (rec.refresh !== undefined && !oauth.validToken(rec.refresh))) return null;
    const omitResource = e.auth.resource === false;
    if (omitResource ? rec.resource !== undefined : (typeof rec.resource !== 'string' || !rec.resource)) return null;
    try {
      const target = new URL(targetUrl(e));
      const issuer = new URL(rec.issuer);
      const token = new URL(rec.tokenEndpoint);
      if (!secureUrl(issuer) || !secureUrl(token)) return null;
      if (issuer.username || issuer.password || issuer.search || issuer.hash) return null;
      if (token.username || token.password || token.hash || token.origin !== issuer.origin) return null;
      if (!omitResource) {
        const resource = new URL(rec.resource);
        if (!secureUrl(resource) || resource.username || resource.password || resource.search || resource.hash || resource.origin !== target.origin) return null;
        if (!(oauth.trimSlash(target.href) + '/').startsWith(oauth.trimSlash(resource.href) + '/')) return null;
      }
    } catch { return null; }
    if (e.auth.clientId && rec.clientId !== e.auth.clientId) return null;
    if (e.auth.authServer && !oauth.sameIssuer(rec.issuer, e.auth.authServer)) return null;
    return rec;
  }

  function read(e) {
    if (!isOauth(e)) return null;
    const hit = cache.get(e.id);
    if (hit && hit.fingerprint === e.fingerprint) return hit.record;
    let record = null;
    try {
      const raw = hasOauthStore()
        ? secrets.getOauth(e.id, e.binding, e.auth.authServer)
        : secrets.getNamed(slot(e), e.binding);
      record = raw ? valid(JSON.parse(raw), e) : null;
    } catch { record = null; }
    cache.set(e.id, { fingerprint: e.fingerprint, record });
    return record;
  }

  function save(e, record) {
    const raw = JSON.stringify(record);
    const result = hasOauthStore()
      ? secrets.setOauth(e.id, e.binding, record.issuer, raw)
      : secrets.setNamed(slot(e), e.binding, raw);
    if (!result?.ok) throw new ConnectionError(result?.error || '로그인 정보를 저장하지 못했어.');
    cache.set(e.id, { fingerprint: e.fingerprint, record });
    expired.delete(e.id);
  }

  function remove(e, why) {
    const result = hasOauthStore()
      ? secrets.setOauth(e.id, e.binding, '', '')
      : secrets.setNamed(slot(e), e.binding, '');
    if (!result?.ok) throw new ConnectionError(result?.error || '로그인 정보를 지우지 못했어.');
    cache.set(e.id, { fingerprint: e.fingerprint, record: null });
    if (why === 'expired') expired.add(e.id); else expired.delete(e.id);
  }

  const issuerOrigin = (rec) => new URL(rec.issuer).origin;
  const isExpired = (e) => {
    if (expired.has(e.id)) return true;
    const rec = read(e);
    return Boolean(rec && !rec.refresh && rec.expiresAt && rec.expiresAt <= now());
  };
  const signedIn = (e) => {
    const rec = read(e);
    return Boolean(rec && (rec.refresh || !rec.expiresAt || rec.expiresAt > now()));
  };
  const moved = (e) => Boolean(isOauth(e) && !read(e) && secrets?.hasOauthAtDifferentBinding?.(e.id, e.binding, e.auth.authServer));

  // 기본 브라우저로만 연다. https(내 PC만 http)와 정책 허용 주소를 다시 확인한다.
  async function openBrowser(url, e, signal) {
    let parsed;
    try { parsed = new URL(url); } catch { parsed = null; }
    if (!parsed || !secureUrl(parsed) || parsed.username || parsed.password) throw new ConnectionError(oauth.MSG.insecure);
    if (signal.aborted) throw new ConnectionError(oauth.MSG.cancelled);
    if (!loginAllowed(e) || !hostAllowed(parsed.origin)) throw new ConnectionError(POLICY);
    try {
      if (await openExternal(url) === false) throw new Error('not opened');
    } catch { throw new ConnectionError(oauth.MSG.browser); }
  }

  function pickServer(found, e) {
    const configured = e.auth.authServer;
    if (found.servers.length) {
      if (!configured) return found.servers[0];
      const match = found.servers.find((s) => oauth.sameIssuer(s, configured));
      if (!match) throw new ConnectionError(oauth.MSG.otherServer);
      return match;
    }
    if (configured) return configured;
    throw new ConnectionError(oauth.MSG.noMetadata);
  }

  async function run(e, confirm, signal) {
    const step = () => AbortSignal.any([signal, AbortSignal.timeout(stepTimeoutMs)]);
    // REST API는 보호 자원 메타데이터를 찾지 않고 설정한 authServer를 바로 쓴다.
    const found = e.kind === 'api'
      ? { resource: null, servers: [], scopes: [], challengeScope: undefined }
      : await oauth.discoverResource(fetch, e.url, step());
    signal.throwIfAborted();
    const issuer = pickServer(found, e);
    let issuerUrl;
    try { issuerUrl = new URL(issuer); } catch { throw new ConnectionError(oauth.MSG.badMetadata); }
    if (!secureUrl(issuerUrl) || issuerUrl.username || issuerUrl.password || issuerUrl.search || issuerUrl.hash) {
      throw new ConnectionError(oauth.MSG.insecure);
    }
    if (!hostAllowed(issuerUrl.origin)) throw new ConnectionError(POLICY);
    // 연결 서버와 다른 주소의 인증 서버면 요청을 보내기 전에 주소를 보여 주고 동의를 받는다.
    if (issuerUrl.origin !== new URL(targetUrl(e)).origin) {
      const key = e.fingerprint + ' ' + issuerUrl.origin;
      if (consents.get(e.id) !== key) {
        const confirmed = confirm === issuerUrl.origin || (issuerUrl.protocol === 'https:' && confirm === issuerUrl.host);
        if (!confirmed) {
          return {
            ok: false, needsConsent: true, host: issuerUrl.host, origin: issuerUrl.origin,
            error: '로그인은 다른 주소(' + issuerUrl.origin + ')에서 해. 주소를 확인하고 계속해 줘.'
          };
        }
        consents.set(e.id, key);
      }
    }
    opening.set(e.id, issuerUrl.origin);
    const server = await oauth.discoverServer(fetch, issuer, step(), { pkce: e.auth.authServer ? e.auth.pkce : undefined });
    const scopes = e.auth.scopes?.length ? e.auth.scopes : found.challengeScope ? found.challengeScope.split(/\s+/) : found.scopes;
    const resource = e.auth.authServer && e.auth.resource === false ? undefined : (found.resource || targetUrl(e));
    const record = await oauth.authorize({
      fetch, openBrowser: (url) => openBrowser(url, e, signal), server, resource, clientId: e.auth.clientId,
      scope: scopes.filter(Boolean).join(' '), redirectHost: e.auth.redirectHost, redirectPort: e.auth.redirectPort, signal, timeoutMs: loginTimeoutMs, stepMs: stepTimeoutMs, now
    });
    if (signal.aborted) throw new ConnectionError(oauth.MSG.cancelled);
    if (!loginAllowed(e) || !hostAllowed(issuerUrl.origin)) throw new ConnectionError(POLICY);
    save(e, record);
    return { ok: true, message: '로그인했어! 이제 이 연결을 쓸 수 있어.' };
  }

  return {
    isOauth,
    signedIn,
    status: (e) => ({ needed: !signedIn(e), signedIn: signedIn(e), busy: pending.has(e.id) }),
    needMessage: (e) => isExpired(e) ? oauth.MSG.expired : moved(e) ? MOVED_LOGIN : NEED_LOGIN,
    // 전용 네트워크 세션에 열어 둘 인증 서버 출처. 정책을 통과한 것만 돌려준다.
    origin(e) {
      if (!isOauth(e)) return '';
      const rec = read(e);
      const origin = opening.get(e.id) || (rec ? issuerOrigin(rec) : '');
      return origin && hostAllowed(origin) ? origin : '';
    },
    access: (e) => read(e)?.access || '',
    keys(e) {
      const rec = read(e);
      if (!rec) return [];
      const list = [rec.access, rec.refresh, rec.clientSecret].filter(Boolean);
      if (rec.clientSecret) {
        list.push(Buffer.from(encodeURIComponent(rec.clientId) + ':' + encodeURIComponent(rec.clientSecret)).toString('base64'));
      }
      return list;
    },
    // 만료가 가까우면 미리 갱신한다. force는 401을 받았을 때 쓰고, 이미 바뀐 토큰이 있으면 그것을 쓴다.
    async fresh(e, { force = false, stale } = {}) {
      const rec = read(e);
      if (!rec) throw new ConnectionError(isExpired(e) ? oauth.MSG.expired : moved(e) ? MOVED_LOGIN : NEED_LOGIN);
      if (force && stale && rec.access !== stale) return rec.access;
      const refreshAt = rec.refresh ? rec.refreshAt ?? rec.expiresAt : rec.expiresAt;
      if (!force && (!rec.expiresAt || now() < refreshAt)) return rec.access;
      if (!rec.refresh) { remove(e, 'expired'); onChange(); throw new ConnectionError(oauth.MSG.expired); }
      if (!refreshing.has(e.id)) {
        const gen = generation.get(e.id) || 0;
        const life = new AbortController();
        refreshAborts.set(e.id, life);
        const canStore = () => !closed && !life.signal.aborted && (generation.get(e.id) || 0) === gen && refreshBindingCurrent(e);
        const task = (async () => {
          if (!hostAllowed(issuerOrigin(rec))) throw new ConnectionError(POLICY);
          try {
            const signal = AbortSignal.any([life.signal, AbortSignal.timeout(stepTimeoutMs)]);
            const next = await oauth.refresh({ fetch, record: rec, signal, now });
            if (!canStore()) {
              throw new ConnectionError(oauth.MSG.cancelled);
            }
            save(e, next);
            return next.access;
          } catch (err) {
            if (err.relogin && canStore()) { remove(e, 'expired'); onChange(); }
            throw err;
          }
        })().finally(() => {
          if (refreshAborts.get(e.id) === life) {
            refreshAborts.delete(e.id);
            refreshing.delete(e.id);
          }
        });
        refreshing.set(e.id, task);
      }
      return refreshing.get(e.id);
    },
    async login(e, confirm) {
      if (closed) return { ok: false, error: oauth.MSG.cancelled };
      if (pending.has(e.id)) return { ok: false, error: '이미 로그인을 기다리는 중이야. 브라우저에서 마저 해 줘.' };
      bump(e.id);
      const life = new AbortController();
      pending.set(e.id, life);
      onChange();
      try {
        return await run(e, confirm, life.signal);
      } catch (err) {
        if (life.signal.aborted) throw new ConnectionError(oauth.MSG.cancelled);
        throw err;
      } finally {
        pending.delete(e.id);
        opening.delete(e.id);
        onChange();
      }
    },
    cancel(id) {
      bump(id);
      pending.get(id)?.abort();
    },
    sync(e) {
      const life = pending.get(e.id);
      const origin = opening.get(e.id);
      if (life && (!loginAllowed(e) || (origin && !hostAllowed(origin)))) life.abort();
    },
    logout(e) {
      bump(e.id);
      pending.get(e.id)?.abort();
      remove(e);
      consents.delete(e.id);
      return { ok: true, message: '로그아웃했어. 다시 쓰려면 로그인해 줘.' };
    },
    // 데이터 지우기 뒤에는 메모리에 남은 기록도 버린다.
    reset() {
      for (const id of [...pending.keys(), ...refreshAborts.keys(), ...cache.keys()]) bump(id);
      for (const life of pending.values()) life.abort();
      cache.clear(); consents.clear(); expired.clear();
    },
    // 앱 종료: 기다리던 로그인을 멈추고 콜백 포트를 닫는다.
    close() {
      closed = true;
      for (const life of refreshAborts.values()) life.abort();
      refreshAborts.clear();
      for (const life of pending.values()) life.abort();
    }
  };
}

module.exports = { createLogin, isOauth, NEED_LOGIN };
