'use strict';
// 카드의 합격 시험을 돌린다. 시험은 코드가 아니라 자료(JSON)라서, 기능을 만드는 쪽이 시험 방법까지 만들 필요가 없다.
// 저장소는 메모리, AI는 적어 둔 답, 시계는 마음대로 옮기는 가짜다. 기능 틀과 승인 절차는 앱의 진짜 코드를 쓴다.
const { DEFAULTS, mergeValid } = require('../../app/main/config');
const { openStore } = require('../../app/main/store/db');
const { createBus } = require('../../app/main/bus');
const { createGate } = require('../../app/main/agent/gate');
const { createTurn } = require('../../app/main/agent/turn');
const { createRegistry } = require('../../app/main/agent/registry');
const { createMemory } = require('../../app/main/memory');
const { createFeatureHost } = require('../../app/main/features/host');
const { createCalendar } = require('../../app/main/sync/calendar');
const { cleanMeta } = require('../../app/main/privacy/intake');
const { createLimiter } = require('../../app/main/proactive/limiter');
const { createLedgerView } = require('../../app/main/features/ledgerView');
const { createTestLedger } = require('./ledger');

const UNIT = { m: 60000, h: 3600000, d: 86400000 };
const listOf = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
function blockText(b) {
  if (b.type === 'text') return [b.text];
  if (b.type === 'rows') return [b.title, ...b.columns.map((c) => c.label), ...b.rows.flatMap((r) => b.columns.map(({ key }) => r[key])), ...b.rowButtons.map((x) => x.label)];
  if (b.type === 'pick') return [b.ask, b.button.label, ...b.options.flatMap((o) => [o.label, o.sub])];
  return [b.ask, b.button.label, ...b.fields.flatMap((f) => [f.label, f.value, f.hint, ...f.options])];
}
const flat = (card) => (card ? [card.title, card.text, card.note, card.copy, ...card.items.flatMap((i) => [i.text, i.sub, ...i.buttons.map((b) => b.label)]), ...card.buttons.map((b) => b.label), ...(card.blocks || []).flatMap(blockText)].filter((v) => v != null).join('\n') : '');
const buttonsOf = (card) => (card ? [...card.buttons, ...card.items.flatMap((i) => i.buttons), ...(card.blocks || []).flatMap((b) => b.rowButtons || (b.button ? [b.button] : []))] : []);

function createWorld(features, given = {}) {
  let clock = new Date(given.now || '2026-12-24T10:00');
  const now = () => new Date(clock);
  const config = mergeValid(structuredClone(DEFAULTS), { ...given.config, features: { on: features.map((f) => f.id), ...given.config?.features } });
  config.user.id = config.user.id || 'tester';
  config.proactive.maxPerHour = given.config?.proactive?.maxPerHour ?? 20;
  const getConfig = () => config;
  const log = { said: [], asks: [], used: [], chats: [], shown: [], approvals: [], errors: [] };
  const answers = [...listOf(given.ai)];
  const bus = createBus();
  let host = null;
  let begun = false; // 처음 상황을 채우는 동안에는 사건이 일어난 것으로 치지 않는다.
  const store = openStore(':memory:', { now, onTodoDone: (todo) => { if (begun) host.emit('todo_done', { todo }); } });
  const memory = createMemory({ store, now });
  let approve = true;
  let busy = false; // 사용자가 대화하는 중
  const gate = createGate({ bus, send: (e) => { if (e.type === 'approval') { log.approvals.push(e); gate.respond(e.id, approve ? 'once' : 'deny'); } } });
  // 적어 둔 답을 차례로 준다. { error } 는 AI가 실패한 상황이다.
  function reply(text, kind) {
    log.asks.push(text);
    if (!answers.length) throw Object.assign(new Error(`시험에 적어 둔 AI 답(given.ai)이 ${log.asks.length - 1}개뿐인데 한 번 더 불렀어.`), { overrun: true });
    const a = answers.shift();
    if (a && typeof a === 'object' && typeof a.error === 'string' && Object.keys(a).length === 1) throw Object.assign(new Error(a.error), { name: 'LlmError' });
    return typeof a === 'string' ? a : kind === 'look' ? JSON.stringify(a) : `\`\`\`json\n${JSON.stringify(a)}\n\`\`\``;
  }
  const client = { chat: async ({ messages }) => { try { return { content: reply(messages.map((m) => m.content).join('\n')) }; } catch (e) { if (e.overrun) log.errors.push(e.message); throw e; } } };
  const limiter = createLimiter({ getConfig });
  const reads = given.reads || {};
  const ledger = given.projects ? createTestLedger({ given, store, getConfig, now, addFeed: (f) => addFeed(f), setClock: (d) => { clock = new Date(d); } }) : null;
  host = createFeatureHost({
    features, store, memory, getConfig, getClient: () => client, bus, limiter, now, isBusy: () => busy, timers: { ruleMs: 5000, cardMs: 2000 },
    say: (b) => log.said.push(b), askChat: (t) => log.chats.push(t),
    look: async ({ ask }) => { try { return { ok: true, text: reply(ask, 'look') }; } catch (e) { if (e.overrun) log.errors.push(e.message); return { ok: false, code: 'failed', error: e.message }; } },
    useTool: async (name, args) => { log.used.push({ name, args }); return given.use?.[name] || { ok: true, verified: true, summary: '했어.' }; },
    ledger: createLedgerView({ ledger, show: (at) => log.shown.push(at) }),
    readRaw: async (name) => reads[name] || { ok: false, error: `${name} 연결이 없어.` },
    team: { issues: async () => given.issues || [], knowledge: async (q) => (given.knowledge || []).filter((k) => !q || JSON.stringify(k).includes(q)) }
  });
  const registry = createRegistry({ getConfig, tools: new Map(), features: () => host });
  const addFeed = (f) => { const saved = clock; if (f.at) clock = new Date(f.at); const made = store.feeds.add({ title: f.title, source: f.source || '붙여넣기', kind: f.kind || 'text', text: f.text || '', meta: cleanMeta(f.meta || {}, { name: config.user.name }) }); clock = saved; return made; };
  const addTodo = (t) => { const made = store.todos.add({ ...t, due: t.due ? new Date(t.due).toISOString() : null }); return t.status === 'done' ? store.todos.update(made.id, { status: 'done' }) : made; };
  if (given.events) createCalendar({ store, now }).replace('test', given.events.map((e, i) => ({ id: `e${i}`, end: '', place: '', people: '', text: '', ...e, start: new Date(e.start).toISOString(), ...(e.end ? { end: new Date(e.end).toISOString() } : {}) })));
  for (const f of given.feeds || []) addFeed(f);
  for (const t of given.todos || []) addTodo(t);
  for (const m of given.memories || []) memory.save(m);
  begun = true;
  return { config, store, host, log, registry, gate, bus, memory, now, addFeed, addTodo, answers,
    ready: async () => { begun = false; await ledger?.fill(); begun = true; }, // 과제와 담을 거리를 채운다
    set clock(d) { clock = d; }, get clock() { return clock; }, set approve(v) { approve = v; }, set busy(v) { busy = v; },
    close: () => { host.close(); ledger?.close(); store.close(); } };
}

function pick(shown, step) {
  const { press, item, row } = step;
  const card = shown.card;
  if (row !== undefined) {
    const block = card?.blocks?.find((b) => b.type === 'rows');
    const button = block?.rowButtons.find((b) => b.id === press || b.label === press);
    const entry = block?.rows[row];
    if (!button || !entry) throw new Error(`'${press}' 버튼이나 rows[${row}] 줄이 없어.`);
    return { ...button, value: step.value === undefined ? entry[button.value] : step.value };
  }
  const pool = item === undefined ? buttonsOf(card).concat(shown.bubble || []) : (typeof item === 'number' ? card?.items[item] : card?.items.find((i) => `${i.text}\n${i.sub}`.includes(item)))?.buttons;
  if (!pool) throw new Error(`'${item}' 항목이 카드에 없어. 지금 보이는 글:\n${flat(card) || '(카드 없음)'}`);
  const b = pool.find((x) => x.id === press || x.label === press);
  if (!b) throw new Error(`'${press}' 버튼이 없어. 지금 보이는 버튼: ${pool.map((x) => `${x.label}(${x.id})`).join(', ') || '없음'}`);
  return { ...b, value: step.value === undefined ? b.value : step.value };
}

async function act(world, step, shown) {
  const { host, log } = world;
  const from = log.said.length;
  const seen = new Set(host.news().map((n) => n.id));
  let out = { text: '', ok: true, card: null };
  if (step.feed) await host.emit('feed_added', { feed: world.addFeed(step.feed) });
  else if (step.todo) await host.emit('todo_added', { todo: world.addTodo(step.todo) });
  else if (step.todoDone) { const t = world.store.todos.list({ status: 'open' }).find((x) => x.title.includes(step.todoDone)); if (!t) throw new Error(`'${step.todoDone}' 할 일이 없어.`); world.store.todos.update(t.id, { status: 'done' }); await host.idle(); }
  else if (step.event) await host.emit(step.event, step.payload || {});
  else if (step.wait || step.at) {
    const m = /^(\d+)([mhd])$/.exec(step.wait || '');
    if (step.wait && !m) throw new Error("wait는 '30m', '2h', '1d'처럼 적어.");
    world.clock = step.at ? new Date(step.at) : new Date(+world.clock + m[1] * UNIT[m[2]]);
    await host.tick();
  } else if (step.card) {
    const cards = await host.cards();
    out.card = cards.find((c) => c.id === step.card) || null;
    out.ok = Boolean(out.card);
  } else if (step.tool) {
    world.approve = step.approve !== false;
    const ctx = { signal: new AbortController().signal, session: 'main', now: world.now, tainted: step.afterReading === true };
    const r = await createTurn({ registry: world.registry, gate: world.gate, bus: world.bus, send() {}, ctx }).call({ id: 't', name: step.tool, arguments: JSON.stringify(step.args || {}) });
    out = { ok: r.ok, text: [r.summary, r.data === undefined ? '' : typeof r.data === 'string' ? r.data : JSON.stringify(r.data)].join('\n'), card: null };
  } else if (step.press) {
    const b = pick(shown, step);
    if (b.id.startsWith('feat:')) { const n = log.said.length; await host.bubble(b.id.slice(5)); out.text = log.said[n]?.text || ''; }
    const r = b.id.startsWith('feat:') ? { ok: true, text: out.text } : await host.press({ feature: step.feature || shown.feature || world.config.features.on[0], button: b.id, value: b.value });
    out = { ok: r.ok, text: r.ok ? r.text : r.error, card: r.card || null };
  } else if (step.set) { Object.assign(world.config, mergeValid(world.config, step.set)); } else throw new Error(`모르는 단계야: ${JSON.stringify(step)}`);
  await host.idle();
  const said = log.said.slice(from);
  // 말로 하지 않고 소식으로만 남긴 것도 화면에는 보인다.
  const news = host.news().filter((n) => !seen.has(n.id));
  const card = out.card || news[0]?.card || (step.press ? shown.card : null);
  return { ...out, said, news, card, fresh: out.card || news[0]?.card || null, feature: out.card?.feature || news[0]?.feature || shown.feature,
    bubble: said.at(-1)?.actions || [], text: [out.text, ...said.map((s) => s.text), ...news.map((n) => n.text), flat(out.card || news[0]?.card)].filter(Boolean).join('\n') };
}

// 기한과 메모는 "제목 → 값"으로 견준다. 기한은 시각까지(시간대와 상관없이 같은 순간이면 맞다).
function wrongTodo(want, open) {
  const find = (title) => open.find((t) => t.title.includes(title));
  for (const [title, due] of Object.entries(want.due || {})) {
    const have = find(title)?.due || null;
    if ((have ? +new Date(have) : null) !== (due ? +new Date(due) : null)) return `'${title}' 할 일의 기한이 ${due || '없음'}이어야 하는데 ${have || '없음'}이야.`;
  }
  for (const [title, note] of Object.entries(want.note || {})) if (!String(find(title)?.note || '').includes(note)) return `'${title}' 할 일의 메모에 '${note}'가 있어야 해. 지금: ${find(title)?.note || '없음'}`;
  return null;
}

const TESTS = {
  silent: (v, r) => (v === (r.said.length === 0 && r.news.length === 0) ? null : v ? `조용해야 하는데 말했어: ${r.news.map((n) => n.text).join(' / ')}` : '알림이 나와야 하는데 조용했어.'),
  spoken: (v, r) => (v === r.said.length > 0 ? null : v ? '말풍선이 나와야 하는데 없었어.' : `말풍선은 없어야 하는데 말했어: ${r.said.map((s) => s.text).join(' / ')}`),
  text: (v, r) => listOf(v).filter((t) => !r.text.includes(t)).map((t) => `'${t}'가 보여야 해. 지금 보이는 글:\n${r.text || '(없음)'}`)[0],
  notText: (v, r) => listOf(v).filter((t) => r.text.includes(t)).map((t) => `'${t}'는 나오면 안 돼. 지금 보이는 글:\n${r.text}`)[0],
  card: (v, r) => (v === Boolean(r.fresh) ? null : v ? '카드가 나와야 하는데 없었어.' : `카드가 없어야 하는데 나왔어:\n${flat(r.fresh)}`),
  title: (v, r) => (r.card?.title.includes(v) ? null : `카드 제목에 '${v}'가 있어야 해. 지금: ${r.card?.title || '(없음)'}`),
  items: (v, r) => { const n = r.card?.items.length ?? 0; return n === v ? null : `카드 항목이 ${v}개여야 하는데 ${n}개야.\n${flat(r.card)}`; },
  rows: (v, r) => { const n = r.card?.blocks?.find((b) => b.type === 'rows')?.rows.length ?? 0; return n === v ? null : `첫 rows에 ${v}줄이 있어야 하는데 ${n}줄이야.`; },
  first: (v, r) => { const i = r.card?.items[0]; return i && `${i.text}\n${i.sub}`.includes(v) ? null : `첫 항목에 '${v}'가 있어야 해. 지금: ${i ? i.text : '(없음)'}`; },
  buttons: (v, r) => { const have = buttonsOf(r.card).concat(r.bubble).flatMap((b) => [b.label, b.id]); const miss = listOf(v).filter((b) => !have.includes(b)); return miss.length ? `버튼이 있어야 해: ${miss.join(', ')}. 지금: ${[...new Set(have)].join(', ') || '없음'}` : null; },
  copy: (v, r) => listOf(v).filter((t) => !(r.card?.copy || '').includes(t)).map((t) => `카드의 copy에 '${t}'가 있어야 해.`)[0],
  ok: (v, r) => (v === r.ok ? null : `결과가 ok: ${v}여야 하는데 ${r.ok}야. ${r.text}`),
  todos: (v, r, w) => { const open = w.store.todos.list({ status: 'open' }).map((t) => t.title); if (v.open !== undefined && open.length !== v.open) return `열린 할 일이 ${v.open}개여야 하는데 ${open.length}개야: ${open.join(', ')}`; const miss = listOf(v.has).filter((t) => !open.some((o) => o.includes(t))); if (miss.length) return `할 일에 '${miss[0]}'가 있어야 해. 지금: ${open.join(', ') || '없음'}`; return wrongTodo(v, w.store.todos.list({ status: 'open' })); },
  memories: (v, r, w) => { const all = w.memory.list({}).map((m) => m.text); const miss = listOf(v).filter((t) => !all.some((m) => m.includes(t))); return miss.length ? `기억에 '${miss[0]}'가 있어야 해.` : null; },
  aiCalls: (v, r, w) => (w.log.asks.length === v ? null : `지금까지 AI를 ${v}번 불러야 하는데 ${w.log.asks.length}번 불렀어.`),
  aiAsk: (v, r, w) => { const last = w.log.asks.at(-1) || ''; const miss = listOf(v).filter((t) => !last.includes(t)); return miss.length ? `AI에게 보낸 글에 '${miss[0]}'가 있어야 해.` : null; },
  aiNotAsk: (v, r, w) => { const last = w.log.asks.at(-1) || ''; const bad = listOf(v).filter((t) => last.includes(t)); return bad.length ? `AI에게 '${bad[0]}'는 보내면 안 돼.` : null; },
  approvals: (v, r, w) => (w.log.approvals.length === v ? null : `승인 카드가 ${v}번 떠야 하는데 ${w.log.approvals.length}번 떴어.`),
  approvalText: (v, r, w) => { const a = w.log.approvals.at(-1); const all = a ? `${a.title}\n${a.body}` : ''; const miss = listOf(v).filter((t) => !all.includes(t)); return miss.length ? `승인 카드에 '${miss[0]}'가 보여야 해. 지금: ${all || '(없음)'}` : null; },
  cheer: (v, r) => (v === (r.said.at(-1)?.event === 'cheer') ? null : v ? "알림에 event: 'cheer'를 적어 CE몽이 기뻐하게 해 줘." : '기뻐할 때가 아니야.'),
  chat: (v, r, w) => (w.log.chats.at(-1)?.includes(v) ? null : `대화창에 '${v}'를 물어봐야 해. 지금: ${w.log.chats.at(-1) || '없음'}`),
  shown: (v, r, w) => { const at = Object.keys(w.log.shown.at(-1) || {})[0] || ''; return at === v ? null : `팀 보관함 창에서 ${v || '아무것도 안'} 열려야 해(project, record, basket). 지금: ${at || '없음'}`; },
  used: (v, r, w) => { const miss = listOf(v).filter((u) => !w.log.used.some((x) => x.name === u.name && Object.entries(u.args || {}).every(([k, val]) => String(x.args[k]).includes(val)))); return miss.length ? `${miss[0].name} 도구를 ${JSON.stringify(miss[0].args || {})}로 써야 해. 지금: ${JSON.stringify(w.log.used)}` : null; }
};
const STEPS = ['feed', 'todo', 'todoDone', 'event', 'wait', 'at', 'card', 'tool', 'press', 'set'];

// 시험 자료 자체가 잘못 적힌 것을 먼저 알려 준다.
function checkScenario(s) {
  const bad = [];
  for (const [i, step] of (s.do || []).entries()) {
    if (STEPS.filter((k) => step[k] !== undefined).length !== 1) bad.push(`do[${i}]에는 ${STEPS.join(', ')} 중 하나만 적어.`);
    for (const k of Object.keys(step.expect || {})) if (!Object.hasOwn(TESTS, k)) bad.push(`do[${i}].expect.${k}는 없는 검사야. 쓸 수 있는 것: ${Object.keys(TESTS).join(', ')}`);
  }
  if (!s.name || !s.do?.length) bad.push('name과 do가 필요해.');
  return bad;
}

async function runScenario(features, scenario) {
  const bad = checkScenario(scenario);
  if (bad.length) return { name: scenario.name, ok: false, problems: bad };
  const world = createWorld(features, scenario.given);
  const problems = [];
  const errors = [];
  const original = console.error;
  console.error = (...a) => { if (a[0] === '[feature]' || a[0] === '[tool]') errors.push(a.slice(1).map((x) => x?.stack || x).join(' ').split('\n').slice(0, 4).join('\n')); };
  let shown = { card: null };
  try {
    await world.ready();
    for (const [i, step] of scenario.do.entries()) {
      const { expect = {}, ...what } = step;
      const at = `${i + 1}번째 단계 ${JSON.stringify(what).slice(0, 160)}`;
      try {
        const r = await act(world, step, shown);
        if (r.card || step.card) shown = { card: r.card, feature: r.feature, bubble: r.bubble }; else if (r.bubble?.length) shown = { ...shown, bubble: r.bubble };
        for (const [k, v] of Object.entries(expect)) { const why = TESTS[k](v, r, world); if (why) problems.push(`${at}\n  ${why.replace(/\n/g, '\n  ')}`); }
      } catch (e) { problems.push(`${at}\n  ${e.message.replace(/\n/g, '\n  ')}`); }
      if (problems.length) break; // 첫 실패 뒤는 따라 틀린 것이라 보여주지 않는다
    }
    problems.push(...world.log.errors, ...errors.map((e) => `실행 중 오류: ${e}`));
  } finally { console.error = original; world.close(); }
  return { name: scenario.name, ok: !problems.length, problems };
}
module.exports = { runScenario, createWorld, checkScenario, TESTS, STEPS };
