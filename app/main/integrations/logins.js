'use strict';
// 로그인 방식마다 다른 것을 한 모양으로 묶는다. index.js는 어떤 방식인지 몰라도 된다.
// 방식 하나가 갖추는 것: needsButton, signedIn, needMessage, origins, keys, fresh, cancel, sync, reset, close (단추가 있으면 status, login, logout도)
const { createLogin, isOauth } = require('./login');
const { createTokenLogin, isToken } = require('./tokenLogin');
const { createWebLogin, isWeb } = require('./webLogin');
const { createSsoLogin, isSso } = require('./ssoLogin');
const { secretMap, secretForms } = require('./format');

const SLOT = '(login)';

function createLogins({ secrets, fetch, webSessions, openExternal, hostAllowed, loginAllowed, refreshBindingCurrent, onChange, loginTimeoutMs, stepTimeoutMs, now }) {
  const clock = now ? { now } : {};
  const oauth = createLogin({ secrets, fetch, openExternal, loginTimeoutMs, stepTimeoutMs, ...clock, hostAllowed, loginAllowed, refreshBindingCurrent, onChange });
  const browser = {
    ...oauth, needsButton: true, origins: (e) => [oauth.origin(e)].filter(Boolean),
    header: (e) => ({ name: 'Authorization', value: oauth.access(e) ? 'Bearer ' + oauth.access(e) : '' })
  };
  const token = createTokenLogin({ fetch, hostAllowed, stepTimeoutMs, ...clock, secretsOf: (e) => secretMap(secrets, e) });
  const web = createWebLogin({ sessions: webSessions, hostAllowed, loginAllowed, onChange, ...(loginTimeoutMs ? { loginTimeoutMs } : {}) });
  const sso = createSsoLogin({ secrets, fetch, openExternal, loginAllowed, onChange, stepTimeoutMs, ...(loginTimeoutMs ? { loginTimeoutMs } : {}), ...clock });
  const every = [browser, token, web, sso];
  const of = (e) => (isOauth(e) ? browser : isToken(e) ? token : isWeb(e) ? web : isSso(e) ? sso : null);
  return {
    of,
    signedIn: (e) => of(e)?.signedIn(e) ?? true,
    needMessage: (e) => of(e)?.needMessage(e) || '',
    button: (e) => (of(e)?.needsButton ? of(e) : null),
    origins: (e) => of(e)?.origins(e) || [],
    fetchFor: (e) => (isWeb(e) ? web.fetch(e) : null),
    // 요청에 붙일 것. 토큰은 저장된 비밀값과 같은 길로 헤더에 들어간다
    entry(e) { const h = of(e)?.header?.(e); return h ? { ...e, secretSpecs: [...e.secretSpecs, { name: SLOT, kind: 'header', header: h.name }] } : e; },
    secrets(e) { const h = of(e)?.header?.(e); return h ? new Map([...secretMap(secrets, e), [SLOT, h.value]]) : secretMap(secrets, e); },
    // 답과 기록에서 가릴 값
    keys: (e) => [...secretForms(e, secretMap(secrets, e)), ...secretForms(e, new Map((of(e)?.keys(e) || []).map((v, i) => [i, v])))],
    secretChanged: (id) => token.cancel(id), // 예전 비밀값으로 받은 토큰과 실패 기억을 버린다
    cancel: (id) => every.forEach((x) => x.cancel(id)),
    sync: (e) => of(e)?.sync(e),
    reset: () => every.forEach((x) => x.reset()),
    close: () => every.forEach((x) => x.close())
  };
}
module.exports = { createLogins };
