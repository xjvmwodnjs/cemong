'use strict';
// 과제 장부의 문. 화면, 대화 도구, 기능이 모두 여기로만 적는다. 적는 글은 전부 개인정보를 뺀 뒤 검사하고, 적은 뒤 다시 읽어 확인한다.
const { redact, privateError } = require('../team/redact');
const { aliasOf } = require('../team/alias');
const { VERSION: GUARD } = require('../store/guard');
const { normalizeProject, normalizeRecord, newId, KINDS, STAGES } = require('./schema');
const { newSalt, bodyOf, segmentName } = require('./log');
const { createLedgerSync } = require('./sync');
const { createHousekeeping } = require('./keep');
const { createBreath } = require('../breath');
const track = require('./track');
const guess = require('./guess');

const NO_STORE = '팀 저장소가 아직 연결 안 됐어. 설정에서 팀 폴더를 골라 줘.';
const fail = (error) => ({ ok: false, verified: false, error });
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function createLedger({ cache, getStorage, getConfig, policy = () => ({}), kv, now = () => new Date(), onChange = () => {}, onLetters = () => {}, waitMs = 6000 }) {
  const me = () => getConfig().user.id;
  const today = () => dayKey(now());
  const sync = createLedgerSync({ cache, getStorage, getAuthor: me, now, overdue: () => keeper.overdue() });
  const boss = () => (cache.meta('info')?.managers || []).includes(me());

  // --- 방어선: 글자 칸마다 개인정보를 빼고, 사적인 내용이면 거절한다 ---
  const wash = (value, hits) => {
    if (typeof value !== 'string') return value;
    const r = redact(value, { extraPatterns: policy().redactPatterns || [], me: getConfig().user.name });
    for (const h of r.hits) hits.set(h.type, (hits.get(h.type) || 0) + h.count);
    return r.text;
  };
  function washAll(input, fields, hits) {
    const out = { ...input };
    for (const k of fields) if (Object.hasOwn(out, k)) out[k] = Array.isArray(out[k]) ? out[k].map((v) => wash(v, hits)) : wash(out[k], hits);
    return out;
  }
  const done = (n, hits, errors) => ({ ok: n.ok && !errors.length, value: n.value, errors: [...errors, ...n.errors], hits: [...hits].map(([type, count]) => ({ type, count })), removed: [...hits.values()].reduce((a, b) => a + b, 0) });
  function prepareRecord(input, { partial = false } = {}) {
    const hits = new Map();
    const refused = privateError(input?.title, input?.text);
    const washed = washAll(input || {}, ['title', 'text', 'tags'], hits);
    const errors = refused ? [refused.replace('팀 폴더에 올릴', '과제 장부에 남길')] : [];
    const n = normalizeRecord(washed, { partial, today: today() });
    if (n.value.project && !project(n.value.project)) errors.push('그 과제를 찾지 못했어. 다시 골라 줘.');
    return { ...done(n, hits, errors), refused: Boolean(refused) };
  }
  function prepareProject(input, { partial = false } = {}) {
    const hits = new Map();
    const refused = privateError(input?.name, input?.goal);
    const n = normalizeProject(washAll(input || {}, ['name', 'aliases', 'customer', 'goal', 'tags'], hits), { partial });
    const errors = refused ? [refused.replace('팀 폴더에 올릴', '과제 장부에 남길')] : [];
    if (n.value.name) { const twin = projects({ all: true }).find((p) => p.id !== input?.id && guess.squash(p.name) === guess.squash(n.value.name)); if (twin) errors.push(`같은 이름의 과제가 이미 있어: ${twin.name}`); }
    return done(n, hits, errors);
  }

  // --- 적기 ---
  function event(op, on, set = {}, scope = '') {
    const at = now().toISOString();
    const salt = newSalt();
    return { id: newId(), op, on, in: scope, at, by: aliasOf(getConfig()), set, salt, body: bodyOf(salt, set), seg: segmentName(me(), at), author: me() };
  }
  async function write(events) {
    if (!getStorage()) return fail(NO_STORE);
    changedNow(cache.add(events, me()));
    return settle(events.map((e) => e.id));
  }
  // 저장소에 올라간 것을 다시 읽어 확인했을 때만 verified다. 끊겨 있으면 내 PC에 적어 두고 나중에 보낸다.
  async function settle(ids) {
    let timer;
    const r = await Promise.race([run(), new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, slow: true }), waitMs); })]);
    clearTimeout(timer);
    const left = new Set(cache.waiting().map((e) => e.id));
    const waiting = ids.some((id) => left.has(id));
    return { ok: true, verified: !waiting, waiting, ...(waiting ? { note: r.slow ? '저장소가 느려서 뒤에서 마저 보낼게.' : '적어 뒀어. 저장소에 연결되면 보낼게.' } : {}) };
  }
  // 바꿀 것이 없을 때. 그 값이 아직 저장소에 못 올라갔으면 이번에 보내 본다.
  async function same(id) {
    const left = cache.waiting().filter((e) => e.on === id).map((e) => e.id);
    return { ...(left.length ? await settle(left) : { ok: true, verified: true }), same: true, id };
  }
  const changedNow = (changed) => { if (changed && (changed.projects.size || changed.records.size)) onChange(changed); };
  const jobs = new Set();
  const run = (options) => hold(work(options)); // 뒷정리로 이어지는 일까지 한 건이다
  function hold(job) { // 저장소를 닫을 때 모두 끝나기를 기다린다
    const end = () => jobs.delete(job);
    jobs.add(job); job.then(end, end);
    return job;
  }
  async function idle() { while (jobs.size) await Promise.allSettled([...jobs]); await sync.idle(); }
  async function work(options) {
    const first = !cache.meta('filled');
    const owed = () => cache.waitingCount() + cache.wipes().length;
    const before = owed();
    const r = await sync.run(options);
    changedNow(r.changed);
    if (owed() !== before) onChange({ projects: new Set(), records: new Set() }); // "보낼 것 1개" 같은 표시를 화면이 고치게 한다
    if (r.ok) {
      await keeper.ready();
      const { letters, moved, again } = keeper.after(r.changed, { first });
      moved.forEach(changedNow);
      cache.setMeta('filled', true);
      if (letters.length) onLetters(letters);
      if (again) return work();
    }
    return r;
  }

  // --- 과제 ---
  let book = { version: -1, map: new Map() };
  function everyProject() {
    if (book.version === cache.version()) return book.map;
    const map = new Map(cache.projects().map((p) => [p.id, p]));
    for (const p of [...map.values()]) if (p.mergedInto && !map.has(p.mergedInto) && cache.gone(p.mergedInto)) map.delete(p.id); // 합쳐진 쪽이 기간이 지나 지워짐
    book = { version: cache.version(), map };
    return map;
  }
  // 합친 과제는 합쳐진 쪽으로 따라간다. 두 사람이 같은 때에 서로 반대로 합쳤으면 번호가 앞선 쪽을 모두의 대표로 한다.
  function root(id, all = everyProject()) {
    const past = [];
    let at = all.get(id);
    while (at?.mergedInto && all.has(at.mergedInto) && !past.includes(at.id)) { past.push(at.id); at = all.get(at.mergedInto); }
    const turn = at ? past.indexOf(at.id) : -1;
    return turn < 0 ? at || null : all.get(past.slice(turn).sort()[0]);
  }
  // 대표 과제 → 거기 합쳐진 것까지 모두. 과제마다 전부 다시 따라가지 않게 바뀔 때만 만든다.
  let families = { version: -1, map: new Map() };
  function family(id) {
    const all = everyProject();
    if (families.version !== cache.version()) {
      const map = new Map();
      for (const k of all.keys()) { const top = root(k, all)?.id; if (map.has(top)) map.get(top).push(k); else map.set(top, [k]); }
      families = { version: cache.version(), map };
    }
    return families.map.get(id) || [];
  }
  const project = (id) => { const p = root(id); return p && !p.hidden ? p : null; };
  const follows = () => new Set(kv.get('ledger.follow', []));
  // 셈은 바뀐 것이 있을 때만 다시 한다. 기록이 몇만 건이어도 화면을 넘길 때마다 기다리지 않게 한다.
  let made = { key: '', list: [] };
  function cards() {
    const key = `${cache.version()} ${today()}`;
    if (made.key !== key) made = { key, list: count() };
    return made.list;
  }
  function count() {
    const byId = everyProject();
    const sums = new Map();
    for (const t of cache.totals()) {
      const r = root(t.project, byId); if (!r) continue;
      const s = sums.get(r.id) || { count: 0, lastDay: '', lastAt: '', news: 0 };
      sums.set(r.id, { count: s.count + t.count, lastDay: t.lastDay > s.lastDay ? t.lastDay : s.lastDay, lastAt: t.lastAt > s.lastAt ? t.lastAt : s.lastAt, news: Math.max(s.news, t.news) });
    }
    const open = new Map();
    for (const r of cache.open()) { const p = root(r.project, byId); if (!p) continue; if (open.has(p.id)) open.get(p.id).push(r); else open.set(p.id, [r]); }
    const rank = { red: 0, yellow: 1, green: 2, gray: 3 };
    return [...byId.values()].filter((p) => root(p.id, byId).id === p.id && !p.hidden).map((p) => {
      const s = sums.get(p.id) || { count: 0, lastDay: '', lastAt: '', news: 0 };
      const mine = open.get(p.id) || [];
      const next = mine.filter((r) => r.kind === 'milestone' && r.due).sort((a, b) => a.due.localeCompare(b.due))[0];
      const { changes: _c, ...rest } = p;
      return { ...rest, count: s.count, lastDay: s.lastDay, lastAt: s.lastAt || p.updatedAt, open: mine.filter((r) => r.kind !== 'milestone').length, signal: track.signalOf(p, { open: mine, lastDay: s.lastDay }, today()),
        news: s.news, next: next ? { title: next.title, due: next.due, left: track.until(next.due, today()) } : null };
    }).sort((a, b) => rank[a.signal.tone] - rank[b.signal.tone] || b.lastAt.localeCompare(a.lastAt) || a.name.localeCompare(b.name, 'ko'));
  }
  function projects({ query = '', stage = '', follow = false, all = false } = {}) {
    const liked = follows();
    const seen = kv.get('ledger.seen', {});
    const q = guess.squash(query);
    return cards().filter((p) => (all || !stage || p.stage === stage) && (!follow || liked.has(p.id)) && (!q || [p.name, ...p.aliases, p.customer, ...p.tags].some((v) => guess.squash(v).includes(q))))
      .map(({ news, ...p }) => ({ ...p, follow: liked.has(p.id), fresh: liked.has(p.id) && news > (seen[p.id] ?? 0) }));
  }
  // 과제 하나를 펼친다. 기록, 마일스톤 길, 바뀐 내역까지 한 번에.
  // rows면 내보낼 때처럼 기록과 내역만 쓴다(열린 일, 가려 둔 것은 따로 찾지 않는다).
  function open(id, { limit = 200, rows = false } = {}) {
    const p = project(id);
    if (!p) return null;
    const ids = family(p.id);
    const { items, total } = cache.records({ projects: ids, limit: Math.max(2000, limit) });
    const card = projects({ all: true }).find((x) => x.id === p.id);
    if (rows) return { records: items.slice(0, limit).map(tidy), history: track.history(p, items, Math.max(200, limit)) };
    return { project: { ...card, changes: undefined }, signal: card.signal, records: items.slice(0, limit).map(tidy), total, steps: track.milestones(items, today()), history: track.history(p, items, Math.max(200, limit)),
      due: cache.records({ projects: ids, status: 'open', sort: 'due', limit: 500 }).items.map(tidy), // 열린 일은 오래된 것도 빠짐없이
      fix: cache.records({ projects: ids, author: me(), hidden: true, limit: 2000 }).items.filter((r) => r.hidden === 'privacy').map(tidy) }; // 신고돼서 가려 둔 내 기록
  }
  const tidy = ({ changes, thankedBy, ...r }) => ({ ...r, mine: r.author === me(), edited: changes.length > 0, thanked: thankedBy.includes(me()) });
  const deep = (id, { card = cards().find((x) => x.id === project(id)?.id), period } = {}) => { const { items } = cache.records({ projects: family(card.id), limit: 2000, period, count: false }); return { project: project(id), signal: card.signal, records: items, steps: track.milestones(items, today()) }; };

  async function addProjects(inputs) {
    const made = inputs.map((x) => prepareProject(x));
    const bad = made.find((p) => !p.ok);
    if (!made.length || bad) return { ...fail(bad ? bad.errors.join(' ') : '만들 과제가 없어.'), errors: bad?.errors };
    const events = made.map((p) => event('project.add', newId(), p.value));
    for (const e of events) follow(e.on, true); // 내가 만든 과제는 소식을 받는다
    return { ...(await write(events)), ids: events.map((e) => e.on), removed: made.reduce((n, p) => n + p.removed, 0) };
  }
  const addProject = async (input) => { const r = await addProjects([input]); return { ...r, id: r.ids?.[0] }; };
  async function setProject(id, patch) {
    const old = project(id);
    if (!old) return fail('그 과제를 찾지 못했어.');
    const p = prepareProject({ ...patch, id: old.id }, { partial: true });
    if (!p.ok) return fail(p.errors.join(' '));
    const set = Object.fromEntries(Object.entries(p.value).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(old[k] ?? null)));
    if (!Object.keys(set).length) return same(old.id);
    return { ...(await write([event('project.set', old.id, set)])), id: old.id, removed: p.removed };
  }
  async function mergeProject(id, into) {
    const [a, b] = [cache.project(id), into ? project(into) : null];
    if (!a || (into && (!b || b.id === a.id || root(b.id)?.id === a.id))) return fail('합칠 과제를 다시 골라 줘.');
    return write([event('project.merge', a.id, { into: b ? b.id : '' })]);
  }
  async function hideProject(id) {
    const p = project(id);
    if (!p) return fail('그 과제를 찾지 못했어.');
    if (p.author !== me() && !boss()) return fail('만든 사람이나 관리자만 과제를 치울 수 있어.');
    return write([event('project.hide', p.id)]);
  }

  // --- 기록 ---
  const record = (id) => cache.record(id);
  async function addRecords(inputs) {
    const made = inputs.map((x) => prepareRecord(x));
    const bad = made.find((p) => !p.ok);
    if (!made.length || bad) return { ...fail(bad ? bad.errors.join(' ') : '남길 기록이 없어.'), errors: bad?.errors };
    const events = made.map((p) => event('record.add', newId(), p.value, project(p.value.project).id));
    const r = await write(events);
    return { ...r, ids: r.ok ? events.map((e) => e.on) : [], removed: made.reduce((n, p) => n + p.removed, 0) };
  }
  const addRecord = async (input) => { const r = await addRecords([input]); return { ...r, id: r.ids?.[0] }; };
  async function setRecord(id, patch) {
    const old = record(id);
    if (!old || old.hidden) return fail('그 기록을 찾지 못했어.');
    const own = old.author === me();
    const keys = Object.keys(patch || {});
    if (!own && !(KINDS[old.kind].track && keys.every((k) => k === 'status')) && !(boss() && keys.every((k) => ['status', 'project', 'kind', 'tags'].includes(k)))) return fail('다른 사람이 남긴 기록은 내용을 고칠 수 없어. 답을 달거나 끝났다고 표시할 수는 있어.');
    const p = prepareRecord(patch, { partial: true });
    if (!p.ok) return fail(p.errors.join(' '));
    if (p.value.kind && p.value.kind !== old.kind) p.value.status = KINDS[p.value.kind].track ? old.status || 'open' : '';
    const next = { ...old, ...p.value };
    if (next.kind === 'milestone' && !next.due) return fail('마일스톤에는 날짜가 있어야 해.');
    const set = Object.fromEntries(Object.entries(p.value).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(old[k] ?? null)));
    if (!Object.keys(set).length) return same(id);
    return { ...(await write([event('record.set', id, set, next.project)])), id, removed: p.removed };
  }
  // 예전 내용까지 지우면서 고친다. 바뀐 내역에도 남지 않아 개인정보가 들어갔던 기록에 쓴다.
  async function rewriteRecord(id, patch) {
    const old = record(id);
    if (!old || old.author !== me()) return fail('내가 남긴 기록만 새로 쓸 수 있어.');
    const p = prepareRecord({ ...old, ...patch, created: old.createdAt });
    if (!p.ok) return fail(p.errors.join(' '));
    if (!getStorage()) return fail(NO_STORE);
    const made = event('record.add', id, p.value, p.value.project);
    // 옛 글을 지우는 것과 새 글을 적는 것은 한 묶음이다. 사이에 꺼져도 글을 잃지 않는다.
    cache.tx(() => [cache.purge(cache.eventsOf(id).filter((e) => e.author === me() && e.set).map((e) => e.id)), cache.add([made], me())]).forEach(changedNow);
    return { ...(await settle([made.id])), id, removed: p.removed };
  }
  async function eraseRecord(id) {
    const old = record(id);
    if (!old) return fail('그 기록을 찾지 못했어.');
    if (old.author !== me()) return boss() ? write([event('record.erase', id, {}, old.project)]) : fail('내가 남긴 기록만 지울 수 있어.');
    changedNow(cache.purge(cache.eventsOf(id).filter((e) => e.author === me() && e.set).map((e) => e.id)));
    const r = await run();
    return { ok: true, verified: Boolean(r.ok) && !cache.wipes().length, waiting: !r.ok };
  }
  async function mark(id, op, set) {
    const old = record(id);
    return old ? write([event(op, id, set, old.project)]) : fail('그 기록을 찾지 못했어.');
  }
  const report = (id) => mark(id, 'record.hide', { why: 'privacy', of: record(id)?.rev }); // 누르는 즉시 모두에게 안 보이고, 쓴 사람에게 알려 준다
  const thank = (id) => { const r = record(id); return !r || r.author === me() || r.thankedBy.includes(me()) ? fail('이미 고맙다고 했거나 내 기록이야.') : mark(id, 'record.thank', {}); };
  const showAgain = (id) => { const r = record(id); return r && (r.author === me() || boss()) ? mark(id, 'record.show', {}) : fail('쓴 사람이나 관리자만 다시 보이게 할 수 있어.'); };

  // --- 찾기와 보고 ---
  function search(filter = {}) {
    const { project: id, mine, ...rest } = filter;
    const p = id ? project(id) : null;
    if (id && !p) return { items: [], total: 0 };
    const names = new Map(projects({ all: true }).map((x) => [x.id, x.name]));
    const r = cache.records({ ...rest, limit: Math.min(500, rest.limit || 50), ...(p ? { projects: family(p.id) } : {}), ...(mine ? { author: me() } : {}) });
    return { total: r.total, items: r.items.map((x) => ({ ...tidy(x), projectId: root(x.project)?.id || x.project, projectName: names.get(root(x.project)?.id) || '' })).filter((x) => x.projectName) };
  }
  function follow(id, on) { const s = follows(); if (on) s.add(id); else s.delete(id); kv.set('ledger.follow', [...s].slice(-300)); return { ok: true, follow: on === true }; }
  function seen(id) { const all = kv.get('ledger.seen', {}); all[id] = cache.meta('news', 0); kv.set('ledger.seen', Object.fromEntries(Object.entries(all).slice(-300))); return { ok: true }; }
  const brief = (id) => (project(id) ? track.briefMarkdown(deep(id), today()) : '');
  function period({ from, to = today(), follow: only = false, ids } = {}) {
    const start = from || dayKey(new Date(now().getTime() - 6 * 86400000));
    return { from: start, to, list: projects({ all: true, follow: only }).filter((p) => !ids || ids.includes(p.id)), look: (p) => deep(p.id, { card: p, period: [start, to] }) };
  }
  function weekly(options) { const { list, look, ...range } = period(options); return track.periodMarkdown(list.map(look), range); }
  // 과제가 수백 개면 기록을 읽는 데 0.1초쯤 걸린다. 화면과 대화에서는 나눠 읽어 캐릭터가 멈추지 않게 한다.
  async function weeklyCalm(options) {
    const { list, look, ...range } = period(options);
    const rest = createBreath();
    const seenAll = [];
    for (const p of list) { seenAll.push(look(p)); if (rest.due()) await rest(); }
    return track.periodMarkdown(seenAll, range);
  }
  function status() {
    const storage = getStorage();
    const s = sync.state();
    const h = cache.health();
    const info = cache.meta('info') || {};
    return { on: Boolean(storage), kind: storage?.id || '', where: storage?.where || '', name: info.name || '', ok: s.ok, at: s.at, error: s.error, waiting: cache.waitingCount(), erasing: cache.wipes().length, broken: h.broken, newer: h.newer, cut: h.cut, records: h.records, bytes: h.bytes, alias: aliasOf(getConfig()), manager: boss(), keepMonths: info.keepMonths || 0 };
  }
  // 팀 전체 설정(이름, 관리자, 보존 기간). 아직 관리자가 없으면 처음 정하는 사람이 관리자가 된다.
  const setInfo = (patch) => hold(saveInfo(patch));
  async function saveInfo(patch) {
    const storage = getStorage();
    if (!storage) return fail(NO_STORE);
    const seen = await run();
    if (!seen.ok) return fail(seen.error);
    const old = cache.meta('info') || { name: '', managers: [], keepMonths: 0 };
    if (cache.meta('infoBroken') && !old.managers.length) return fail('팀 설정 파일이 깨져 있어. 관리자의 CE몽에서 팀 설정을 한 번 저장하면 고쳐져.');
    if (old.managers.length && !boss()) return fail('팀 설정은 관리자만 바꿀 수 있어.');
    const managers = Array.isArray(patch.managers) ? [...new Set(patch.managers.map((v) => String(v).trim()).filter((v) => /^[A-Za-z0-9_-]{4,64}$/.test(v)))].slice(0, 50) : old.managers;
    const months = patch.keepMonths === undefined ? old.keepMonths : Math.trunc(Number(patch.keepMonths));
    if (!Number.isInteger(months) || months < 0 || months > 240) return fail('보존 기간은 0~240개월 사이로 적어 줘. 0이면 지우지 않아.');
    const now2 = managers.length ? managers : [me()];
    const former = [...new Set([...old.managers, ...(old.former || [])])].filter((v) => !now2.includes(v)).slice(0, 50);
    const next = { schema: 1, name: patch.name === undefined ? old.name : wash(String(patch.name), new Map()).slice(0, 60).trim(), managers: now2, keepMonths: months, ...(former.length ? { former } : {}) };
    let kept = false;
    try {
      const text = `${JSON.stringify(next, null, 2)}\n`;
      await storage.writeInfo(text);
      kept = String(await storage.readInfo()).trim() === text.trim();
      const r = await run();
      if (!r.ok) return fail(r.error);
    } catch (error) { return fail(error.message); }
    return kept && JSON.stringify(cache.meta('info')) === JSON.stringify(next) ? { ok: true, verified: true, info: next } : fail('저장한 뒤 다시 읽어 보니 달라. 다른 사람이 함께 고치고 있을 수 있어. 다시 해 볼래?');
  }
  const keeper = createHousekeeping({ cache, me, now, today, wash: (r, partial = false) => prepareRecord({ ...r, created: r.createdAt }, { partial }), washProject: (p) => prepareProject(p, { partial: true }), event, root, guard: GUARD, rule: () => JSON.stringify([policy().redactPatterns, getConfig().user.name]) });

  return {
    status, sync: run, busy: sync.busy, idle, me, setInfo, info: () => cache.meta('info') || { name: '', managers: [], keepMonths: 0 }, alias: () => aliasOf(getConfig()), today,
    projects, project, open, addProject, addProjects, root, setProject, mergeProject, hideProject, prepareProject,
    record: (id) => { const r = record(id); return r && tidy(r); }, addRecord, addRecords, setRecord, rewriteRecord, eraseRecord, report, thank, showAgain, prepareRecord,
    search, follow, seen, brief, weekly, weeklyCalm, deep, byMark: (mark) => (mark ? cache.byMark(mark) : null),
    match: (text) => guess.matchProjects(text, projects({ all: true }).filter((p) => p.stage !== 'done')),
    complete: (part) => guess.completeProjects(part, projects({ all: true })).map(({ id, name, customer, stage }) => ({ id, name, customer, stage })),
    parse: (line) => guess.parseLine(line, projects({ all: true }), today()),
    // 내가 남긴 것 모두 거두기. 저장소의 내 파일에서도 내용이 지워진다.
    async eraseMine() { changedNow(cache.purge(cache.mine(me()).filter((e) => e.op.startsWith('record.')).map((e) => e.id))); const r = await run(); return { ok: true, verified: Boolean(r.ok) && !cache.wipes().length, waiting: !r.ok }; },
    mineCount: () => cache.records({ author: me(), limit: 1 }).total,
    reset: () => cache.reset(), close: () => cache.close()
  };
}
module.exports = { createLedger, aliasOf, dayKey, KINDS, STAGES };
