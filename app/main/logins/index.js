'use strict';
/* 로그인 대신 해 주기. 무엇을 언제 적어도 되는지는 여기서, 잠가 두는 일은 store.js, 아이디를 받는 작은 창은 desk.js, 페이지에 적는 일은 web/signin.js가 맡는다.
   AI는 아이디도 비밀번호도 보지 못한다. AI가 할 수 있는 것은 "적는 창을 띄워 줘"뿐이다(agent/tools/logins.js). */
const { createLoginStore, KINDS, originOf } = require('./store');
const rules = require('../web/rules');

const OFTEN = { times: 6, ms: 10 * 60000 }; // 같은 곳에 이보다 자주 들어가야 하면 무언가 잘못된 것이다
const guess = (origin) => { const h = originOf(origin) ? new URL(origin).hostname : ''; return /(?:^|[.-])(?:sso|adfs|idp|iam|auth|login|signin|sts)\d*(?:[.-]|$)/i.test(h) ? 'company' : /portal/i.test(h) ? 'portal' : 'site'; };

function createLogins({ file, safe, getConfig, hosts = () => [], now = () => new Date() }) {
  const store = createLoginStore({ file, safe, now }); const visits = new Map();
  const on = () => getConfig().web?.logins !== false; // 끄면 기억해 둔 것도 쓰지 않는다
  const list = () => { try { return store.list(); } catch { return []; } };
  // 회사 안의 주소로 보이는가. 사내 계정이나 포털을 쓰는 곳과 같은 집이면 그렇다. 바깥 사이트 하나를 기억했다고 그 옆까지 회사로 보지 않는다
  const ours = (origin) => rules.inside(origin, hosts()) || list().some((e) => e.kind !== 'site' && e.at.some((o) => rules.sameHome(o, origin)));
  return {
    on, list, ours, guess, KINDS,
    canKeep: () => on() && store.ready(),
    at: (origin) => (on() ? list().find((e) => e.at.includes(origin)) || null : null),
    // 이 주소에는 아직 안 써 봤지만 쓸 수 있을 것 같은 것. 사내 계정이 먼저
    offer(origin) { if (!on() || !ours(origin)) return null; const rank = ['company', 'portal']; const all = list().filter((e) => !e.wrong && rank.includes(e.kind)); return all.sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind))[0] || null; },
    pin: store.pin, locked: () => { try { return on() && store.pin.locked(); } catch { return false; } },
    open: (id, origin) => (on() ? store.open(id, origin) : null),
    often(origin) { const t = now().getTime(); const all = (visits.get(origin) || []).filter((v) => t - v < OFTEN.ms); visits.set(origin, all); return all.length >= OFTEN.times; },
    went(id, origin) { visits.set(origin, [...(visits.get(origin) || []), now().getTime()]); if (id) store.used(id); },
    save: (v) => { if (!on()) throw Object.assign(new Error('로그인 기억하기가 꺼져 있어.'), { friendly: true }); return store.save(v); },
    join: store.join, leave: store.leave, wrong: store.wrong, remove: store.remove, clear: store.clear
  };
}
module.exports = { createLogins, guess };
