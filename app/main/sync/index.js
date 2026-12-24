'use strict';
// 자동 수집. 사내 연결의 읽기 도구를 정해진 간격으로 불러 메일·메신저·일정을 CE몽의 자료로 바꾼다.
// 사용자가 하나씩 켠 것만 돈다. 메신저는 팀 정책(locked.sync.chat)이 허용할 때만 켤 수 있다.
const { loadRules, at, KINDS } = require('./rules');
const { createCalendar } = require('./calendar');
const { htmlToText } = require('../ingest/mime');
const { isPrivate, sender } = require('../privacy/intake');
const { tag } = require('../privacy/clean');

const SEEN = 2000;
const PAGES = 30;
// 서버 시계가 조금 늦거나 메일이 늦게 배달돼도 놓치지 않게 조금 겹쳐 읽는다. 이미 넣은 것은 seen이 거른다.
const OVERLAP_MS = 10 * 60000;
const NEED_POLICY = '메신저는 팀 정책에서 허용해야 켤 수 있어.';
const plain = (v) => { const s = v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v); return /<(?:html|body|div|p|br|table|span)\b[^>]*>/i.test(s) ? htmlToText(s) : s; };
const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// 초나 밀리초 숫자로 주는 곳도 있어 함께 받는다. 읽을 수 없으면 비워 둔다.
function toIso(v) {
  if (v === undefined || v === null || v === '') return '';
  const n = typeof v === 'number' || /^\d{10,13}$/.test(v) ? Number(v) : NaN;
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00` : v);
  return Number.isNaN(+d) ? '' : d.toISOString();
}

function createSync({ files, store, feeder, getConfig, policy = () => ({}), readRaw, now = () => new Date() }) {
  let loaded = null;
  const calendar = createCalendar({ store, now });
  const read = () => { loaded ||= loadRules(files()); return loaded; };
  const state = (id) => store.kv.get(`sync:${id}`, { last: 0, since: '', seen: [], error: '' });
  const save = (id, patch) => store.kv.set(`sync:${id}`, { ...state(id), ...patch });
  const allowed = (r) => r.kind !== 'chat' || (policy().locked?.sync?.chat === true && getConfig().sync.chat === true);
  const enabled = (r) => getConfig().capabilities.connections === true && getConfig().capabilities.feed === true && getConfig().sync.on.includes(r.id) && allowed(r);
  const due = (d) => read().rules.filter((r) => enabled(r) && d - state(r.id).last >= r.everyMin * 60000);

  // 도구에 넘길 값의 {since}, {today}, {tomorrow}, {id} 자리를 채운다.
  function fill(args, r, d, item = {}) {
    const day = (n) => dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
    const words = { since: state(r.id).since || new Date(+d - r.firstDays * 86400000).toISOString(), now: d.toISOString(), today: day(0), tomorrow: day(1), nextweek: day(7), id: item.id };
    // 시각을 숫자로 적어 두는 DB와 API가 많다. 칸이 {sinceMs} 하나뿐이면 글자가 아니라 숫자로 넘긴다.
    for (const w of ['since', 'now']) { words[`${w}Ms`] = +new Date(words[w]); words[`${w}Sec`] = Math.floor(words[`${w}Ms`] / 1000); }
    const number = (v) => words[/^\{((?:since|now)(?:Ms|Sec))\}$/.exec(v)?.[1]];
    return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? number(v) ?? v.replace(/\{((?:since|now)(?:Ms|Sec)?|today|tomorrow|nextweek|id)\}/g, (all, w) => (words[w] === undefined ? all : String(words[w]))) : v]));
  }
  const pick = (map, value) => Object.fromEntries(Object.entries(map).map(([k, p]) => [k, at(value, p)]).filter(([, v]) => v !== undefined && v !== null));

  // 목록을 끝까지 읽는다. enough가 참이면 이번에 넣을 만큼 모인 것이라 멈추고, 남은 것은 다음에 읽는다(rest).
  async function readAll(r, d, signal, enough) {
    const rows = new Map();
    let mark = r.page?.start;
    for (let i = 0; i < PAGES; i += 1) {
      signal?.throwIfAborted();
      const got = await readRaw(r.from, { ...fill(r.args, r, d), ...(mark === undefined ? {} : { [r.page.arg]: mark }) }, { signal });
      if (!got.ok) throw new Error(got.error || '연결에서 읽지 못했어.');
      const list = at(got.value, r.items);
      if (!Array.isArray(list)) throw new Error('결과에서 목록을 못 찾았어. items를 확인해 줘.');
      const found = list.map((v) => pick(r.map, v)).filter((v) => v.id !== undefined && v.id !== '');
      if (list.length && !found.length) throw new Error('결과에서 id 칸을 못 찾았어. map.id를 확인해 줘.');
      const before = rows.size;
      for (const v of found) { const id = String(v.id).slice(0, 300); if (!rows.has(id)) rows.set(id, { ...v, id }); }
      const all = [...rows.values()];
      // 조회가 정해 둔 줄 수에서 잘렸다는 표시(more)는, 지난번 뒤의 것만 부르는 조회일 때만 "남은 것이 있다"는 뜻이다.
      if (!r.page) return { rows: all, rest: got.more === true && Object.values(r.args).some((v) => /\{since/.test(v)) };
      const next = r.page.next ? at(got.value, r.page.next) : mark + r.page.step;
      // 다음 표시가 없거나, 새로 나온 것이 없으면 마지막 쪽이다.
      if (next === undefined || next === null || next === '' || next === false || next === mark || rows.size === before) return { rows: all, rest: false };
      if (enough(all)) return { rows: all, rest: true };
      mark = next;
    }
    return { rows: [...rows.values()], rest: true };
  }

  async function pull(r, d, signal) {
    const done = new Set(state(r.id).seen);
    const { rows, rest } = await readAll(r, d, signal, (all) => (r.kind === 'event' ? all.length >= 200 : all.filter((v) => !done.has(tag(v.id))).length > r.limit));
    if (r.kind === 'event') {
      calendar.replace(r.id, rows.slice(0, 200).map((v) => ({ id: tag(`${r.id}:${v.id}`), title: plain(v.title).slice(0, 200), start: toIso(v.start), end: toIso(v.end), place: plain(v.place).slice(0, 200), people: plain(v.people).slice(0, 500), text: plain(v.text).slice(0, 4000) })).filter((v) => v.title && v.start));
      return { added: [], seen: state(r.id).seen, more: false };
    }
    const seen = new Set(state(r.id).seen);
    const fresh = rows.filter((v) => !seen.has(tag(v.id))); // 메일 번호에는 주소가 들어 있기도 해서 알아볼 수 없는 번호로 바꿔 적는다
    const added = [];
    for (const row of fresh.slice(0, r.limit)) {
      signal?.throwIfAborted();
      // 제목만 봐도 사적인 것은 본문을 읽어 오지도 않는다.
      if (isPrivate({ title: plain(row.title) })) { store.privacy?.refuse(); seen.add(tag(row.id)); continue; }
      let v = row;
      if (r.detail) {
        const one = await readRaw(r.detail.from, fill(r.detail.args, r, d, row), { signal });
        if (!one.ok) throw Object.assign(new Error(one.error || '본문을 읽지 못했어.'), { added, seen });
        v = { ...row, ...pick(r.detail.map, one.value), id: row.id };
      }
      const text = plain(v.text).trim();
      if (text) {
        const from = plain(v.from).slice(0, 200);
        const who = sender(from, { name: getConfig().user?.name }).label;
        const head = [who && `보낸 사람: ${who}`, toIso(v.at) && `시각: ${toIso(v.at)}`].filter(Boolean).join('\n');
        const saved = await feeder.addText({ text: head ? `${head}\n\n${text}` : text, title: plain(v.title).slice(0, 200) || text.slice(0, 60), source: r.label, kind: r.kind, meta: { sync: r.id, externalId: v.id, from, date: toIso(v.at), url: plain(v.url).slice(0, 1000) } });
        if (saved.ok && !saved.duplicate) added.push(saved.feed);
      }
      seen.add(tag(v.id));
    }
    if (rest && !fresh.length) throw Object.assign(new Error('한 번에 다 읽지 못할 만큼 많아 뒤쪽이 빠졌어. sync에 page를 적거나 조회의 limit을 늘려 줘.'), { added, seen });
    return { added, seen: [...seen], more: rest || fresh.length > r.limit };
  }

  // 연결을 맞추는 사람이 보는 시험. 자료로 저장하지 않고, 칸마다 몇 건이 채워졌는지만 센다.
  async function preview(id, signal) {
    const { rules, errors } = read();
    const r = rules.find((x) => x.id === id);
    if (!r) return { ok: false, error: errors.length ? `sync '${errors[0].id}': ${errors[0].reason}` : `connections.json의 sync에 '${id}'가 없어. 있는 것: ${rules.map((x) => x.id).join(', ') || '없음'}` };
    if (!allowed(r)) return { ok: false, error: NEED_POLICY };
    const d = now();
    const got = await readRaw(r.from, { ...fill(r.args, r, d), ...(r.page?.start === undefined ? {} : { [r.page.arg]: r.page.start }) }, { signal });
    if (!got.ok) return { ok: false, error: got.values ? `${got.error} sync의 args를 봐 줘. 이 도구의 값: ${got.values}` : got.error };
    const list = at(got.value, r.items);
    if (!Array.isArray(list)) return { ok: false, error: `items '${r.items || '(맨 위)'}' 자리에 목록이 없어. work.cmd try ${r.from} 으로 모양을 봐 줘.` };
    const rows = list.map((v) => pick(r.map, v)).filter((v) => v.id !== undefined && v.id !== '');
    // 한 번에 20개처럼 꽉 채워 오면 뒤에 더 있을 수 있다. 그런 날 빠지지 않게 미리 알려 준다.
    const full = list.length >= 5 && Object.values(r.args).some((v) => Number(v) === list.length);
    const note = !r.page && (full || got.more) ? `한 번에 ${list.length}개까지만 오는 것 같아. 더 많은 날 빠지지 않게 page를 적어 줘(docs/INTEGRATIONS.md).`
      : r.page?.next && list.length && !at(got.value, r.page.next) ? `page.next '${r.page.next}' 자리가 비어 있어. 마지막 쪽이라 그런 것이면 괜찮아.` : '';
    let detail = '';
    if (r.detail && rows[0]) {
      const one = await readRaw(r.detail.from, fill(r.detail.args, r, d, rows[0]), { signal });
      if (!one.ok) detail = `한 건을 읽지 못했어: ${one.error}`;
      else rows.splice(0, rows.length, { ...rows[0], ...pick(r.detail.map, one.value) });
    }
    if (list.length && !rows.length) return { ok: false, label: r.label, total: list.length, looked: 0, fields: [], error: `map.id '${r.map.id}' 칸이 결과에 없어.` };
    const times = r.kind === 'event' ? ['start', 'end'] : ['at'];
    const good = (k, v) => (times.includes(k) ? Boolean(toIso(v)) : Boolean(plain(v).trim()));
    const fields = [...new Set([...Object.keys(r.map), ...Object.keys(r.detail?.map || {})])].map((k) => ({ name: k, filled: rows.filter((v) => good(k, v[k])).length }));
    const must = r.kind === 'event' ? ['id', 'title', 'start'] : ['id', 'text'];
    const bad = fields.filter((f) => must.includes(f.name) && rows.length && !f.filled).map((f) => f.name);
    return { ok: !detail && !bad.length, note, label: r.label, total: list.length, looked: rows.length, fields, error: detail || (bad.length ? `꼭 필요한 칸이 비어 있어: ${bad.join(', ')}` : '') };
  }

  async function poll({ signal, only } = {}) {
    const d = now();
    const result = { added: [], errors: [] };
    for (const r of only ? read().rules.filter((x) => x.id === only && enabled(x)) : due(d)) {
      if (signal?.aborted) break;
      if (!state(r.id).since) save(r.id, { since: new Date(+d - r.firstDays * 86400000).toISOString() });
      try {
        const got = await pull(r, d, signal);
        // 다 못 읽었으면 since를 옮기지 않는다. 다음에 남은 것부터 이어서 읽는다.
        save(r.id, { last: +d, seen: got.seen.slice(-SEEN), error: '', count: got.added.length, ...(got.more ? {} : { since: new Date(+d - OVERLAP_MS).toISOString() }) });
        result.added.push(...got.added);
      } catch (e) {
        if (signal?.aborted) break;
        if (e.added) result.added.push(...e.added);
        save(r.id, { last: +d, error: String(e.message).slice(0, 200), ...(e.seen ? { seen: [...e.seen].slice(-SEEN) } : {}) });
        result.errors.push(`${r.label}: ${String(e.message).slice(0, 120)}`);
      }
    }
    return result;
  }

  return {
    poll, preview, due: (d) => due(d).length > 0, calendar,
    reload() { loaded = null; },
    // 이미 자동으로 가져오는 것을 AI가 사내 서버에 또 묻지 않게, 그 도구의 설명에 붙이는 말.
    hint(name) {
      const r = read().rules.find((x) => enabled(x) && (x.from === name || x.detail?.from === name));
      if (!r) return '';
      return r.kind === 'event' ? ' [자동으로 가져오는 중] 오늘부터 며칠 안의 일정은 schedule_list로 먼저 본다. 거기 없을 때만 이 도구를 쓴다.'
        : ` [자동으로 가져오는 중] 새 ${KINDS[r.kind]}은(는) 이미 먹인 자료에 들어와 있다. feed_search로 먼저 찾고, 거기 없는 오래된 것만 이 도구로 읽는다.`;
    },
    list: () => ({
      items: read().rules.map((r) => { const s = state(r.id); return { id: r.id, label: r.label, kind: r.kind, kindLabel: KINDS[r.kind], everyMin: r.everyMin, from: r.from, enabled: enabled(r), allowed: allowed(r), note: allowed(r) ? s.error : NEED_POLICY, lastAt: s.last ? new Date(s.last).toISOString() : '' }; }),
      errors: read().errors
    }),
    choose(id, on) {
      const r = read().rules.find((x) => x.id === id);
      if (!r || typeof on !== 'boolean') return { ok: false, error: '그런 수집은 없어.' };
      if (on && !allowed(r)) return { ok: false, error: NEED_POLICY };
      const current = getConfig().sync.on;
      return { ok: true, patch: { sync: { on: on ? [...new Set([...current, id])] : current.filter((x) => x !== id) } } };
    }
  };
}
module.exports = { createSync };
