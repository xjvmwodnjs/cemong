'use strict';
/* 들어올 수 있는 사람만 쓰게 하기(docs/LOGIN.md). 막는 것은 서버가 한다. 여기서는 서버가 허용하기 전까지 캐릭터와 창, 예약한 일을 켜지 않고 들어가기 창만 보여 준다.
   - 저장 서버 연결의 로그인 방식이 "sso"이거나, 서버가 명단을 쓴다고 답했을 때만 막는다. 그 밖에는 예전과 똑같다.
   - 한 번 들어온 PC는 서버가 잠깐 끊겨도 켜진다. 마지막으로 확인한 지 KEEP_DAYS가 지나면 다시 확인한다.
   - 직급은 관리자가 명단을 볼 때만 오고, 이 PC에 적어 두지 않는다. */
const DAY = 86400000;
const KEEP_DAYS = 14;
const SOON = 2 * DAY; // 이만큼 안에 로그인이 풀리면, 일하는 도중에 끊기지 않게 켤 때 미리 다시 로그인한다
const EVERY = { wait: 20000, boss: 120000, in: 600000, offline: 30000 };
const OFFLINE = '회사 저장 서버에 닿지 않아. 회사 네트워크(VPN)에 이어져 있는지 확인해 줘.';
const OLD = '저장 서버가 옛 판이라 들어올 수 있는 사람을 확인하지 못했어. 서버 담당자에게 새 판으로 바꿔 달라고 해 줘.';
const WHY = {
  ask: { 429: '오늘은 이미 답을 받았거나 기다리는 요청이 너무 많아. 관리자에게 직접 물어봐 줘.' },
  code: { 404: '맞는 코드가 아니거나 기한이 지났어. 코드를 준 사람에게 다시 받아 줘.' },
  answer: { 404: '그 요청이 없어졌어. 다른 관리자가 이미 답했을 수 있어.' },
  add: { 400: '한 번에 300명까지 넣을 수 있어.' },
  drop: { 404: '이미 명단에 없어.', 409: '관리자는 뺄 수 없어. 먼저 관리자에서 내려놓아 줘.' }
};

function createEntry({ integrations, kv, secrets, onIn = () => {}, onOut = () => {}, onChange = () => {}, say = () => {}, name = () => '', learnName = () => {}, mask = require('../privacy/clean').clean, now = Date.now }) {
  // step: in(들어옴) check(확인하는 중) login(로그인 전) new(처음 온 사람) wait(답을 기다림) no(거절됨) offline(서버에 못 닿음) old(옛 서버)
  let view = { step: kv.get('entry', null)?.on === false ? 'in' : 'check' };
  let rememberName = true;
  let begun = false; let inside = false; let timer = null; let closed = false; let seenWaiting = null; let running = null;
  const waiting = []; // 들어온 뒤에 할 일(whenIn)

  const link = () => integrations?.ledger.door() || null;
  const slot = (l) => `${l.id}:(pass)`;
  const pass = (l) => { try { return JSON.parse(secrets.getNamed(slot(l), l.key) || 'null'); } catch { return null; } };
  const setPass = (l, v) => secrets.setNamed(slot(l), l.key, v ? JSON.stringify(v) : '');
  const fresh = (p) => Number.isFinite(p?.at) && p.at <= now() + DAY && now() - p.at < KEEP_DAYS * DAY;

  function set(next) {
    const same = JSON.stringify(next) === JSON.stringify(view);
    view = next;
    if (view.step === 'in' && !inside) {
      inside = true;
      onIn();
      for (const run of waiting.splice(0)) { try { run(); } catch (error) { console.error('[entry]', error.message); } }
    } else if (view.step !== 'in' && view.step !== 'check' && (inside || begun)) { const was = inside; inside = false; onOut(was); }
    if (!same) onChange();
    plan();
    return api.view();
  }
  function plan() {
    clearTimeout(timer);
    if (closed || !begun || (view.step === 'in' && !view.on)) return;
    const ms = view.step === 'in' ? (view.boss ? EVERY.boss : EVERY.in) : EVERY[view.step];
    if (ms) { timer = setTimeout(() => { void check(); }, ms * (0.9 + Math.random() * 0.2)); timer.unref?.(); }
  }
  async function call(what, more = {}) {
    try { return { ok: true, ...(await integrations.ledger.call('entry', { do: what, id: '', name: '', text: '', ...more })) }; } catch (error) {
      return { ok: false, status: error.status, error: WHY[what]?.[error.status] || error.message };
    }
  }

  // 서버에 물어 지금 상태를 정한다
  function check() { running ||= look().finally(() => { running = null; }); return running; }
  async function look() {
    const l = link();
    if (!l) return set({ step: 'in', on: false });
    if (l.sso && !l.signedIn) return set({ step: 'login', on: true, sso: true, ...(l.ready === false && l.error ? { note: l.error } : {}) });
    const r = await call('me');
    if (closed) return api.view();
    if (r.ok && r.on === false && !l.sso) { kv.set('entry', { on: false }); return set({ step: 'in', on: false }); }
    if (r.ok && ['in', 'wait', 'no', 'new'].includes(r.state)) return arrived(l, r);
    if (r.ok && r.on === false) return set({ step: 'in', on: false }); // 로그인만 하고 명단은 쓰지 않는 서버
    if (r.status === 401 || (l.sso && !link()?.signedIn)) { setPass(l, null); return set({ step: 'login', on: true, sso: l.sso, note: r.error }); }
    // 명단을 모르는 옛 서버다. 사내 로그인을 쓰기로 한 곳이면 들이지 않는다
    if (r.status === 404 || /'entry' 도구/.test(r.error)) return set(l.sso ? { step: 'old', on: true, sso: true, note: OLD } : { step: 'in', on: false });
    // 서버에 못 닿았다. 얼마 전에 들어온 PC면 그대로 쓰고, 명단을 쓰는지도 모르는 곳이면 막지 않는다
    const p = pass(l);
    if (fresh(p)) return set({ step: 'in', on: true, sso: l.sso, id: p.id, name: p.name, dept: p.dept, boss: false, away: true });
    return set(l.sso || kv.get('entry', null)?.on ? { step: 'offline', on: true, sso: l.sso, note: OFFLINE } : { step: 'in', on: false });
  }
  function arrived(l, r) {
    const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    const who = { on: true, sso: l.sso, id: text(r.id, 80), name: text(r.name, 40), dept: text(r.dept, 80), bosses: (Array.isArray(r.bosses) ? r.bosses : []).map((b) => text(b, 40)).slice(0, 10) };
    kv.set('entry', { on: true });
    if (r.state !== 'in') { setPass(l, null); return set({ step: r.state, ...who }); }
    setPass(l, { at: now(), id: who.id, name: who.name, dept: who.dept });
    if (rememberName && who.name && !name()) learnName(who.name);
    const n = r.boss === true ? Number(r.waiting) || 0 : 0;
    if (n > (seenWaiting ?? 0)) say(n > 1 ? `CE몽을 쓰고 싶다는 요청이 ${n}건 기다리고 있어. 확인해 줄래?` : 'CE몽을 쓰고 싶다는 요청이 왔어. 확인해 줄래?');
    seenWaiting = n;
    return set({ step: 'in', ...who, boss: r.boss === true, waiting: n });
  }
  async function act(what, more) { const r = await call(what, more); await check(); return r; }

  function maskWord(word) {
    const masked = mask(String(word || ''));
    return (typeof masked === 'string' ? masked : masked.text).slice(0, 200);
  }

  const api = {
    locked: () => !inside && view.step !== 'in',
    view: () => ({ ok: true, ...view }),
    // 켤 때 한 번. 얼마 전에 들어온 PC면 기다리지 않고 켠 뒤 뒤에서 확인한다
    begin() {
      begun = true;
      const l = link();
      const p = l ? pass(l) : null;
      if (!l) set({ step: 'in', on: false });
      else if (fresh(p) && (!l.sso || (l.signedIn && l.until - now() > SOON))) { set({ step: 'in', on: true, sso: l.sso, id: p.id, name: p.name, dept: p.dept, boss: false }); void check(); } else if (!l.sso && kv.get('entry', null)?.on !== true) { set({ step: 'in', on: false }); void check(); } else { onOut(false); void check(); }
      return api;
    },
    whenIn(run) { if (inside) run(); else waiting.push(run); },
    check,
    async login() {
      const l = link();
      if (!l?.sso) return { ok: false, error: '사내 로그인을 쓰지 않는 설정이야.' };
      const r = await integrations.login(l.id);
      return r.ok ? { ...(await check()), ok: true } : r;
    },
    async logout() { const l = link(); if (!l) return { ok: true }; setPass(l, null); if (l.sso) integrations.logout(l.id); return check(); },
    ask: (word) => act('ask', { name: name(), text: maskWord(word) }),
    code: (code) => act('code', { name: name(), text: String(code || '').slice(0, 40) }),
    // 관리자가 쓰는 것. 서버가 한 번 더 확인한다
    list: () => call('list'),
    answer: (id, yes) => act('answer', { id: String(id), text: yes === true ? 'yes' : 'no' }),
    add: (text) => act('add', { text: String(text || '').slice(0, 60000) }),
    drop: (id) => act('drop', { id: String(id) }),
    // 조직을 고를 때의 추천. 회사 인사 정보의 부서 이름은 틀릴 수 있어 고르는 것은 사람이 한다
    suggest(units) {
      const clean = (s) => String(s || '').replace(/[\s()·_-]+/g, '').toLowerCase();
      const dept = clean(view.dept);
      const hits = dept ? (units || []).filter((u) => { const n = clean(u.name); return n.length >= 2 && (dept.includes(n) || n.includes(dept)); }).sort((a, b) => clean(b.name).length - clean(a.name).length) : [];
      return hits.length && (hits.length === 1 || clean(hits[0].name).length > clean(hits[1].name).length) ? { unit: hits[0].id, dept: view.dept } : view.dept ? { unit: '', dept: view.dept } : null;
    },
    forgetName() { rememberName = false; },
    close() { closed = true; clearTimeout(timer); }
  };
  return api;
}

function registerEntryIpc(handle, entry) {
  handle('entry:view', ({ fresh } = {}) => (fresh ? entry.check() : entry.view()));
  handle('entry:login', () => entry.login());
  handle('entry:logout', () => entry.logout());
  handle('entry:ask', ({ word } = {}) => entry.ask(word));
  handle('entry:code', ({ code } = {}) => entry.code(code));
  handle('entry:suggest', ({ units } = {}) => ({ ok: true, at: entry.suggest(Array.isArray(units) ? units : []) }));
  handle('entry:list', () => entry.list());
  handle('entry:answer', ({ id, yes }) => entry.answer(id, yes));
  handle('entry:add', ({ text }) => entry.add(text));
  handle('entry:drop', ({ id }) => entry.drop(id));
}
module.exports = { createEntry, registerEntryIpc, KEEP_DAYS };
