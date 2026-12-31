'use strict';
// 기능 진행자. app/features의 기능을 때맞춰 부르고, 말할 때를 지키고, 한 기능의 고장이 앱이나 다른 기능에 번지지 않게 막는다.
const crypto = require('node:crypto');
const { checkCard } = require('./card');
const { pressValue } = require('./blocks');
const { createBox } = require('./box');
const { createAi, quote } = require('./ai');
const { createDays, key: dayKey } = require('./days');
const { minutes } = require('../proactive/limiter');
const { createCalendar } = require('../sync/calendar');
const { isPolite } = require('../care/voices');
const { choose } = require('./speak');
const { createLedgerView } = require('./ledgerView');

const RULE_MS = 5 * 60000;
const CARD_MS = 2000;
const INBOX = 20;
const FAILED = '앗, 이건 하다가 막혔어. 조금 뒤에 다시 해줄래?|앗, 이건 하다가 막혔어요. 조금 뒤에 다시 해주실래요?';
const STOPPED = '기능이 꺼졌거나 시간이 지나 멈춘 일이야.';
const ONLY_PERSON = '이 자리에서는 바꿀 수 없어. 버튼을 보여주고, 사람이 누르면 actions에서 해 줘.';
const NO_BUTTON = '지금은 쓸 수 없는 버튼이야. 기능이 켜져 있는지 봐줘.|지금은 쓸 수 없는 버튼이에요. 기능이 켜져 있는지 봐 주세요.';
const within = (ms, work) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${ms / 1000}초가 지나 멈췄어.`)), ms); })]).finally(() => clearTimeout(timer)); };

function createFeatureHost({ features = [], errors = [], store, memory, calendar = createCalendar({ store }), getConfig, getClient, bus, limiter, say = () => {}, show = () => {}, askChat = () => {},
  look = async () => ({ ok: false, error: '아직 AI가 연결되지 않았어.' }), useTool = async () => ({ ok: false, summary: '지금은 할 수 없어.' }),
  readRaw = async () => ({ ok: false, error: '연결된 곳이 없어.' }), team = {}, ledger = createLedgerView({}), isBusy = () => false, aiReady = () => true, now = () => new Date(), timers = { ruleMs: RULE_MS, cardMs: CARD_MS } }) {
  const byId = new Map(features.map((f) => [f.id, f]));
  const days = createDays(now);
  const lastEvery = new Map();
  const tokens = new Map(); // 말풍선 버튼 → 실제 값. 말풍선에는 짧은 번호만 싣는다.
  const queue = [];
  let draining = null;
  let running = null; // 지금 도는 규칙. 기능을 끄면 여기서 멈춘다.
  let closed = false;
  const life = new AbortController();
  const inbox = createBox({ store, feature: 'host', now })('inbox');
  const changed = () => bus.emit('data', { kind: 'features' });

  const missing = (f) => f.needs.filter((n) => getConfig().capabilities[n] !== true);
  const chosen = (f) => { const c = getConfig().features; return c.off.includes(f.id) ? false : f.on || c.on.includes(f.id); };
  const enabled = (f) => !closed && getConfig().capabilities.features === true && chosen(f) && !missing(f).length;

  // mode: rule(스스로) card(화면 그리기) press(사람이 누름) tool(대화 중 AI가 부름)
  // saw는 남이 쓴 글(자료, 일정, 팀, 사내 연결)을 읽은 순간 불린다. 기능을 만드는 사람이 잊어도 그 뒤의 승인 확인이 걸리게 하려는 것이다.
  // on이 거짓이면(기능을 껐거나 시간이 지난 일) 늦게 돌아온 코드가 저장하거나 말하지 못한다.
  function context(f, mode, { ai = false, write = false, saw = () => {}, on = () => !closed, extra = {} } = {}) {
    const signal = extra.signal ? AbortSignal.any([life.signal, extra.signal]) : life.signal;
    const guard = (fn) => (...args) => { if (!write) throw new Error(ONLY_PERSON); if (!on()) throw new Error(STOPPED); return fn(...args); };
    const caps = getConfig().capabilities;
    const need = (cap, fn, empty) => (...args) => (caps[cap] === true ? fn(...args) : empty);
    const noted = (v) => { if (Array.isArray(v) ? v.length : v) saw(); return v; };
    const other = (cap, fn, empty) => need(cap, (...args) => { const v = fn(...args); return v instanceof Promise ? v.then(noted) : noted(v); }, empty);
    const todoChanged = () => bus.emit('data', { kind: 'todo' });
    return {
      ...extra, signal, mode, now, days, quote,
      box: createBox({ store, feature: f.id, now, on }),
      me: getConfig().user.id, polite: isPolite(getConfig()), name: getConfig().user.name || '', nickname: getConfig().user.nickname || getConfig().user.name || '',
      speak: (pair, values) => choose(getConfig(), pair, values),
      ai: createAi({ feature: f.id, getClient, look: (o) => { saw(); return look({ ...o, watched: mode === 'press' }); }, store, getConfig, now, signal, ready: aiReady, allowed: () => ai && on() }),
      todos: {
        list: need('todo', (o) => store.todos.list(o), []), get: need('todo', (id) => store.todos.get(id), null),
        add: guard((t) => { const made = store.todos.add(t); todoChanged(); bus.emit('todo_added'); return made; }),
        done: guard((id) => { const t = store.todos.update(id, { status: 'done' }); todoChanged(); return t; }),
        update: guard((id, patch) => { const t = store.todos.update(id, patch); todoChanged(); return t; })
      },
      feeds: { list: other('feed', (o) => store.feeds.list(o), []), get: other('feed', (id) => store.feeds.get(id), null) },
      // 가져온 일정. events({ from, to })는 시작 순서, 안 적으면 지금부터 24시간.
      events: other('feed', (o) => calendar.list({ from: now(), ...o }), []),
      memory: {
        list: need('memory', (o) => memory.list(o), []), search: need('memory', (o) => memory.search(o), []),
        save: guard((m) => memory.save(m))
      },
      team: { issues: other('team', async (o) => (await team.issues?.(o)) || [], []), knowledge: other('team', async (q) => (await team.knowledge?.(q)) || [], []) },
      // 팀 보관함의 과제와 기록. 팀원이 쓴 글이 섞여 있다. 남기거나 바꾸는 일은 use('project_log' 등)로 한다.
      ledger: {
        projects: other('team', ledger.projects, []), project: other('team', ledger.project, null), records: other('team', ledger.records, []), basket: other('team', ledger.basket, []), report: other('team', ledger.report, ''),
        show: guard(ledger.show)
      },
      // 사내 연결의 읽기 도구를 부른다. 이름은 설정 화면의 "사내 연결"에 보이는 도구 이름(api_issue_list 등). {ok, value}
      read: other('connections', (name, args = {}) => readRaw(name, args, { signal }), { ok: false, error: '사내 연결이 꺼져 있어.' }),
      // 다른 도구를 승인 절차까지 거쳐 부른다(파일 저장, 팀 공유 등). {ok, verified, summary}
      use: guard((name, args = {}) => { saw(); return useTool(name, args, { signal }); }),
      say: (notice) => (on() ? speak(f, notice) : { spoken: false })
    };
  }

  // 알림 하나. 말할 수 없는 때면 오늘 화면의 소식으로 남겨 놓치지 않게 한다.
  function speak(f, raw) {
    const names = Object.keys(f.actions || {});
    const text = String(raw.text || '').trim().slice(0, 120);
    if (!text) throw new Error('알림에는 text가 필요해.');
    const card = checkCard(raw.card || { title: f.label, text, buttons: raw.buttons }, names);
    const direct = checkCard({ title: f.label, buttons: raw.buttons }, names).buttons;
    const d = now();
    const item = inbox.put({ feature: f.id, label: f.label, text, card, at: d.toISOString(), seen: false });
    for (const old of inbox.list().slice(0, -INBOX)) inbox.remove(old.id);
    changed();
    if (!limiter.allow(d, { asked: raw.asked === true })) return { spoken: false, id: item.id };
    if (!raw.asked) limiter.spoke(d);
    const list = direct.map((b) => ({ id: `feat:${hold(f.id, b)}`, label: b.label }));
    say({ event: raw.event || 'news', text, ttlMs: 30000, actions: (raw.card || !list.length ? [{ id: `feat_show:${item.id}`, label: '볼래' }, ...list] : list).slice(0, 2) });
    return { spoken: true, id: item.id };
  }
  function hold(feature, b) {
    const token = crypto.randomUUID();
    tokens.set(token, { feature, button: b.id, value: b.value });
    if (tokens.size > 100) tokens.delete(tokens.keys().next().value);
    return token;
  }

  const blame = (f, where, e) => { if (!life.signal.aborted) console.error('[feature]', f.id, where, e.message); };
  // 기능 코드를 정해진 시간 안에서만 돌린다. 끝났거나 시간이 지났거나 기능을 끄면 그 뒤로는 아무것도 하지 못한다.
  async function timed(f, mode, ms, options, fn) {
    const stop = new AbortController();
    const on = () => !closed && !stop.signal.aborted && enabled(f);
    try { return await within(ms, Promise.resolve(fn(context(f, mode, { ...options, on, extra: { signal: stop.signal } }), { on, stop }))); }
    finally { stop.abort(); }
  }
  async function runRule({ f, rule, payload }) {
    if (!enabled(f)) return;
    try {
      await timed(f, 'rule', timers.ruleMs, { ai: rule.ai === true }, async (ctx, { on, stop }) => {
        running = { f, stop };
        const out = await rule.run(ctx, payload);
        if (out && out.text && on()) speak(f, out);
      });
    } catch (e) { if (enabled(f)) blame(f, `rules.${rule.id}`, e); } finally { running = null; }
  }
  const halt = () => { if (running && !enabled(running.f)) running.stop.abort(); };
  // 넣었으면 true. 자리가 없어 못 넣은 일은 부른 쪽이 "했다"고 적지 않고 다음에 다시 넣는다.
  function push(f, rule, payload) {
    if (!rule.when.event && queue.some((j) => j.rule === rule)) return true;
    return queue.length < 100 && queue.push({ f, rule, payload }) > 0;
  }
  // 한 번에 하나씩. AI를 쓰는 규칙은 사용자의 대화가 끝날 때까지 기다린다.
  function drain() {
    if (!draining && queue.length) draining = (async () => {
      const wait = [];
      while (queue.length && !closed) { const job = queue.shift(); if (job.rule.ai && isBusy()) wait.push(job); else await runRule(job); }
      queue.push(...wait);
      // 마지막 일을 마치고 비우기 직전에 들어온 일이 남지 않게 한 번 더 본다.
    })().finally(() => { draining = null; if (!closed && queue.some((j) => !(j.rule.ai && isBusy()))) return drain(); return null; });
    return draining || Promise.resolve();
  }
  const each = (kind, fn) => { for (const f of features) if (enabled(f)) for (const rule of f.rules || []) if (rule.when[kind] !== undefined) fn(f, rule); };
  // 팀 전체가 같은 시각에 AI를 부르지 않게 사람마다 0~4분씩 늦춘다.
  const stagger = (rule) => (rule.ai ? parseInt(crypto.createHash('sha256').update(getConfig().user.id || 'me').digest('hex').slice(0, 6), 16) % 5 : 0);
  const onDay = (when, d) => { const w = when.days ?? 'weekday'; return w === 'daily' || (w === 'weekday' ? d.getDay() >= 1 && d.getDay() <= 5 : w.includes(d.getDay())); };

  const clean = (raw, f) => ({ text: raw?.text ? String(raw.text).slice(0, 200) : '', card: raw?.card ? checkCard(raw.card, Object.keys(f.actions || {})) : null });
  const host = {
    // 대화에서 AI가 부를 도구. 읽기 도구는 아무것도 바꾸지 못한다.
    tools: () => features.filter(enabled).flatMap((f) => (f.tools || []).map((t) => ({
      ...t, capability: 'features', source: undefined,
      ...(t.preview ? { preview: (args, c) => t.preview(args, context(f, 'tool', { extra: { signal: c.signal, session: c.session } })) } : {}),
      run: async (args, c) => {
        let outside = false;
        const r = await t.run(args, context(f, 'tool', { ai: true, write: t.risk !== 'read', saw: () => { outside = true; }, extra: { signal: c.signal, session: c.session, approved: c.approved } }));
        return { ...r, outside };
      }
    }))),
    get: (name) => host.tools().find((t) => t.name === name) || null,
    emit(event, payload = {}) { each('event', (f, rule) => { if (rule.when.event === event) push(f, rule, payload); }); return drain(); },
    tick() {
      halt();
      const d = now();
      const t = d.getHours() * 60 + d.getMinutes();
      each('at', (f, rule) => {
        const late = t - minutes(rule.when.at) - stagger(rule);
        const k = `feature:${f.id}:ran:${rule.id}`;
        // 늦게 켠 날 저녁에 아침 일을 하지 않도록 90분까지만 뒤늦게 한다.
        if (late < 0 || late > 90 || !onDay(rule.when, d) || store.kv.get(k, '') === dayKey(d)) return;
        if (push(f, rule, {})) store.kv.set(k, dayKey(d));
      });
      each('every', (f, rule) => {
        const k = `${f.id}:${rule.id}`;
        if (d - (lastEvery.get(k) || 0) < rule.when.every * 60000) return;
        if (push(f, rule, {})) lastEvery.set(k, +d);
      });
      return drain();
    },
    // 오늘 화면에 놓을 카드. 그리는 동안에는 AI를 부르거나 무엇을 바꾸지 못한다.
    async cards() {
      const list = await Promise.all(features.filter(enabled).flatMap((f) => (f.cards || []).map(async (c) => {
        try {
          const raw = await timed(f, 'card', timers.cardMs, {}, (ctx) => c.build(ctx));
          return raw ? { feature: f.id, id: c.id, order: c.order, ...checkCard(raw, Object.keys(f.actions || {})) } : null;
        } catch (e) { blame(f, `cards.${c.id}`, e); return null; }
      })));
      return list.filter(Boolean).sort((a, b) => a.order - b.order);
    },
    news: () => inbox.list().reverse().filter((n) => byId.has(n.feature)).map(({ id, feature, label, text, card, at, seen }) => ({ id, feature, label, text, card, at, seen })),
    seen(id) { const n = id && inbox.get(id); if (n && !n.seen) { inbox.put({ ...n, seen: true }); changed(); } },
    drop(id) { inbox.remove(id); changed(); },
    async press({ feature, button, value = '', news }) {
      const f = byId.get(feature);
      if (button === 'dismiss') { if (news) host.drop(news); return { ok: true, text: '', card: null }; }
      if (button === 'ask') { askChat(String(value)); return { ok: true, text: '', card: null }; }
      const fn = f && Object.hasOwn(f.actions || {}, button) && enabled(f) ? f.actions[button] : null;
      if (!fn) return { ok: false, error: choose(getConfig(), NO_BUTTON) };
      try {
        const out = clean(await timed(f, 'press', timers.ruleMs, { ai: true, write: true }, (ctx) => fn(ctx, pressValue(value))), f);
        const n = news && inbox.get(news);
        if (n && out.card) inbox.put({ ...n, card: out.card, seen: true });
        changed();
        return { ok: true, ...out };
      } catch (e) { blame(f, `actions.${button}`, e); return { ok: false, error: choose(getConfig(), FAILED) }; }
    },
    // 말풍선 버튼. 결과도 말풍선으로 답한다.
    async bubble(token) {
      const held = tokens.get(token);
      tokens.delete(token);
      if (!held) return;
      const r = await host.press(held);
      const text = r.ok ? r.text : r.error;
      if (r.card) { const n = inbox.put({ feature: held.feature, label: byId.get(held.feature).label, text: text || r.card.title, card: r.card, at: now().toISOString(), seen: false }); changed(); say({ text: text || r.card.title, ttlMs: 20000, actions: [{ id: `feat_show:${n.id}`, label: '볼래' }] }); }
      else if (text) say({ text, ttlMs: 6000 });
    },
    open(id) { host.seen(id); show(id); },
    list: () => ({
      items: features.map((f) => ({ id: f.id, label: f.label, about: f.about, enabled: chosen(f), working: enabled(f), needs: missing(f),
        usesAi: (f.rules || []).some((r) => r.ai), tools: (f.tools || []).map((t) => t.label || t.name),
        asks: f.asks || [], menu: f.menu === true, hasCards: Boolean(f.cards?.length), site: f.site === true })),
      errors, aiLeft: createAi({ store, getConfig, now, allowed: () => false }).left()
    }),
    // 켜고 끄기는 설정 두 목록(on, off)으로만 남긴다. 기본값이 바뀌어도 사용자가 고른 것은 그대로다.
    choose(id, on) {
      const f = byId.get(id);
      if (!f || typeof on !== 'boolean') return null;
      const c = getConfig().features;
      if (!on && running?.f === f) running.stop.abort();
      return { features: { on: on && !f.on ? [...new Set([...c.on, id])] : c.on.filter((x) => x !== id), off: on ? c.off.filter((x) => x !== id) : [...new Set([...c.off, id])] } };
    },
    idle: () => draining || Promise.resolve(),
    close() { closed = true; life.abort(); queue.length = 0; }
  };
  return host;
}
module.exports = { createFeatureHost };
