'use strict';
/* "이거 올릴까?"의 줄. 내가 바꾼 과제와 이슈, 먹인 자료에서 올릴 거리를 찾아 두고, 사람이 확인을 누른 것만 업무 시스템에 올린다(docs/CRM.md).
   지키는 것: 확인 없이 올리지 않는다 / 본 것과 올라가는 것이 같다 / 만들기 전에 이미 있는지 찾는다 / 고치기 전에 지금 값을 다시 읽는다 / 올린 뒤 다시 읽어 확인한다 / 지우지 않는다. */
const { createHash, randomUUID } = require('node:crypto');
const { createRemote, same, text } = require('./remote');
const { fromProject, fromIssue, looksVoc, show } = require('./source');
const { redact, privateError } = require('../team/redact');
const { staysHere, HERE } = require('../ingest/sealed');

const KEEP = 200; // 기다리는 것과 지난 것을 남기는 수
const SLOW = 3 * 60000; // 답을 못 들은 등록이 그쪽에서 늦게 끝날 수 있는 동안
const mark = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const fail = (error, more) => ({ ok: false, error, ...more });
const keyOf = (kind, ref) => `${kind}:${ref}`;

// issues: 내가 올린 팀 이슈를 모두 주는 함수   draft: 자료를 이슈 모양으로 나누는 함수(team/service.js)
function createCrm({ table, work, kv, ledger = () => null, issues = async () => [], draft = async () => fail('자료를 나누지 못했어.'), feedOf = () => null, getConfig, policy = () => ({}), onChange = () => {}, onDone = () => {}, now = () => new Date() }) {
  const remote = createRemote({ work, table });
  const on = () => table().on;
  const kindOf = (kind) => table().kinds[kind];
  const read = (name, base) => kv.get(`crm.${name}`, base);
  const write = (name, v) => kv.set(`crm.${name}`, v);
  const items = () => read('items', []);
  const links = () => read('links', {});
  const put = (item) => { write('items', [...items().filter((x) => x.key !== item.key), item].slice(-KEEP)); onChange(); return item; };
  const drop = (key) => { write('items', items().filter((x) => x.key !== key)); onChange(); };
  const only = (t, fields) => Object.fromEntries(t.fields.filter((f) => f.key !== 'key' && fields[f.key] !== undefined).map((f) => [f.key, text(fields[f.key])]));
  const wash = (v) => redact(v, { extraPatterns: policy().redactPatterns || [], me: getConfig().user.name }).text;
  const clean = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, wash(text(v))]));
  const direct = (t) => t.direct && !work.why(table().connection);

  // ── 지금 모습 ──
  async function source(item) {
    if (item.kind === 'project') return fromProject(ledger(), item.ref);
    if (item.feed) return { ref: item.ref, kind: 'voc', title: item.title, from: item.from, lines: [], fields: item.fields || {} };
    const issue = ((await issues()) || []).find((x) => x.id === item.ref);
    return issue ? fromIssue(issue) : null;
  }
  /* 올릴 칸의 값. 차례대로: 사람이 카드에서 고친 것 → 지난번에 올린 뒤로 우리 쪽에서 바뀐 것 → 그쪽에 지금 있는 것.
     우리 쪽이 안 바뀐 칸은 그쪽 값을 그대로 둔다. 남이 그쪽에서 고친 것을 옛 값으로 덮지 않는다. */
  function wanted(t, item, src, link, base = link?.sent || {}) {
    const last = read('last', {})[item.kind] || {};
    const ours = clean(only(t, src.fields));
    const of = (f) => {
      if (item.edits && Object.hasOwn(item.edits, f.key)) return item.edits[f.key];
      if (f.own) return text(base[f.key]) || (f.same ? last[f.key] || '' : '');
      const v = ours[f.key] || '';
      if (!link) return v;
      const still = link.src ? same(f, v, link.src[f.key]) : !v; // 이미 있던 것에 처음 이었으면, 비어 있는 우리 칸으로 지우지 않는다
      return still ? text(base[f.key]) : v;
    };
    return Object.fromEntries(t.fields.filter((f) => f.key !== 'key' && !Object.hasOwn(f, 'value')).map((f) => [f.key, of(f)]));
  }

  // ── 올릴 거리 찾기 ──
  async function offer(kind, ref, { asked = false, more = {} } = {}) {
    const t = on() && kindOf(kind);
    if (!t) return null;
    const key = keyOf(kind, ref);
    const had = items().find((x) => x.key === key);
    const item = { key, kind, ref, state: 'new', at: now().toISOString(), ...had, ...more };
    const src = await source(item);
    if (!src) { if (had) drop(key); return null; }
    const link = links()[key];
    const fields = wanted(t, item, src, link);
    const changed = link ? t.fields.filter((f) => fields[f.key] !== undefined && !same(f, fields[f.key], link.sent?.[f.key])).map((f) => f.key) : null; // 아직 안 올린 것이면 null
    const fresh = freshLines(t, key, src.lines);
    if (!asked && changed && !changed.length && !fresh.length) { if (had) drop(key); return null; } // 도로 되돌렸거나 이미 같다
    const hash = mark([fields, fresh]);
    if (!asked && read('skip', {})[key] === hash) return null; // "안 올릴래"라고 한 그대로다
    return put({ ...item, title: src.title, from: src.from, op: changed ? 'update' : 'create', hash, changed: changed || [], ...(asked || had?.hash !== hash ? { state: 'new', until: '', error: '' } : {}), told: had?.hash === hash && had.told === true });
  }
  const freshLines = (t, key, lines) => { const link = links()[key]; return t.calls.note && link ? lines.filter((l) => !(link.lines || []).includes(l)).slice(0, 10) : []; }; // note를 이었으면 새 기록만 덧붙인다

  // 내가 적은 과제와 기록(과제 장부가 알려 준다)
  async function made(ids) {
    if (!on() || !kindOf('project')) return [];
    const l = ledger();
    const roots = new Set();
    for (const id of ids) { const r = l?.record(id); if (r ? ['decision', 'result', 'risk', 'milestone', 'ask'].includes(r.kind) : l?.project(id)) roots.add(l.project(r ? r.project : id)?.id); }
    return (await Promise.all([...roots].filter(Boolean).map((id) => offer('project', id)))).filter(Boolean);
  }
  // 내가 올린 팀 이슈. 처음 켰을 때 이미 있던 것은 묻지 않는다
  async function scan() {
    if (!on() || !kindOf('voc')) return [];
    const list = await issues();
    if (!list) return []; // 팀 저장소가 끊겼다. 다음에 본다
    const seen = read('seen', null);
    write('seen', Object.fromEntries(list.map((x) => [x.id, x.updatedAt])));
    if (!seen) return [];
    const out = [];
    for (const x of list) if (seen[x.id] !== x.updatedAt) out.push(await offer('voc', x.id));
    return out.filter(Boolean);
  }
  // 먹인 자료가 VOC 같으면 물어볼 거리로 둔다. 내용은 사람이 볼 때 나눈다
  function feed(f, { asked = false } = {}) {
    if (!on() || !kindOf('voc') || !f?.id || staysHere(f, getConfig()) || (!asked && !looksVoc(f))) return null;
    const key = keyOf('voc', `feed-${f.id}`);
    if (links()[key]) return asked ? offer('voc', `feed-${f.id}`, { asked, more: { feed: f.id } }) : null;
    return items().find((x) => x.key === key) || put({ key, kind: 'voc', ref: `feed-${f.id}`, feed: f.id, raw: true, op: 'create', title: wash(f.title).slice(0, 80), from: '먹인 자료', state: 'new', at: now().toISOString(), changed: [], hash: mark(f.id) });
  }
  async function add({ kind, id, feedId, blank }) {
    if (!on()) return fail('업무 시스템이 아직 이어지지 않았어.');
    if (!kindOf(kind)) return fail('그 종류는 올릴 수 없게 되어 있어.');
    if (blank) { const ref = `new-${randomUUID().slice(0, 8)}`; return { ok: true, key: put({ key: keyOf(kind, ref), kind, ref, feed: 'blank', op: 'create', title: `새 ${kindOf(kind).label}`, from: '직접 적기', fields: kind === 'voc' ? { severity: 'mid', status: 'open' } : { stage: 'doing' }, state: 'new', at: now().toISOString(), changed: [], hash: ref }).key }; }
    if (feedId) { const f = feedOf(feedId); if (!f) return fail('그 자료를 찾지 못했어.'); if (staysHere(f, getConfig())) return fail(HERE); return { ok: true, key: (await feed(f, { asked: true })).key }; }
    const item = await offer(kind, String(id), { asked: true });
    return item ? { ok: true, key: item.key } : fail('올릴 내용을 찾지 못했어.');
  }

  // ── 카드 하나 ──
  async function fillRaw(item) {
    const r = await draft({ feedId: item.feed });
    if (!r.ok) return item;
    const { fields, title } = fromIssue({ ...r.issue, history: [] });
    return put({ ...item, raw: false, title: title || item.title, fields });
  }
  async function view(key) {
    let item = items().find((x) => x.key === key);
    const t = item && on() && kindOf(item.kind);
    if (!t) return fail('이미 올렸거나 거둔 것이야.');
    if (item.raw) item = await fillRaw(item);
    const src = await source(item);
    if (!src) { drop(key); return fail('원래 글이 지워져서 올릴 것이 없어.'); }
    const link = links()[key];
    const first = wanted(t, item, src, link);
    let base = link?.sent || {};
    let trouble = '';
    let found = [];
    if (direct(t)) {
      if (link?.id) { const r = await remote.get(item.kind, link.id); if (r.ok) base = merge(link, r); else trouble = r.error; } else if (!link && first[t.title]) { const r = await remote.find(item.kind, { name: first[t.title], customer: first.customer, key: `cemong-${item.ref}` }); if (r.ok) found = r.items; else trouble = r.error; }
    }
    const fields = wanted(t, item, src, link, base);
    write('items', items().map((x) => (x.key === key ? { ...x, src: clean(only(t, src.fields)), lines: src.lines, shown: fields } : x))); // 사람이 본 것과, 그것이 무엇에서 나왔는지
    const rows = t.fields.filter((f) => f.key !== 'key' && !Object.hasOwn(f, 'value')).map((f) => { const [to, from] = [fields[f.key] || '', link ? text(base[f.key]) : '']; return { key: f.key, label: f.label, value: to, text: show(f, to), before: link ? show(f, from) : '', changed: link ? !same(f, to, from) : Boolean(to), need: f.need, options: f.options ? Object.entries(f.options).map(([value, label]) => ({ value, label })) : null, long: f.long, day: f.key === 'due' || ['date', 'date8', 'datetime'].includes(f.as) }; });
    const note = freshLines(t, key, src.lines).map(wash);
    return { ok: true, same: Boolean(link) && !note.length && !rows.some((r) => r.changed), item: { key, kind: item.kind, label: t.label, op: link ? 'update' : 'create', title: fields[t.title] || item.title, from: item.from, error: item.error || '', unsure: item.unsure === true }, rows, note,
      missing: rows.filter((r) => r.need && !r.value).map((r) => r.key), found, trouble, direct: t.direct, ready: direct(t), why: t.direct ? work.why(table().connection) : '', open: openUrl(t, link?.id), base: mark(rows.map((r) => r.before)), name: table().name };
  }
  const merge = (link, r) => ({ ...link?.sent, ...Object.fromEntries(Object.entries(r.fields).filter(([k]) => r.has.has(k))) }); // 그쪽이 안 준 칸은 마지막으로 올린 값으로 본다
  const openUrl = (t, id) => (id ? t.openUrl.replace('{id}', encodeURIComponent(id)) : t.newUrl) || table().site;

  // 사람이 바꾼 칸만. 카드에 보여 준 그대로인 칸까지 적어 두면, 나중에 그쪽에서 고친 값을 옛 값으로 덮는다
  const own = (item, fields) => ({ ...item.edits, ...Object.fromEntries(Object.entries(fields).filter(([k, v]) => !item.shown || Object.hasOwn(item.edits || {}, k) || v !== text(item.shown[k]))) });
  // 고친 값을 적어 둔다. 창을 닫아도 남는다. seen: 카드의 칸을 모두 보낸 것이라 사람이 바꾼 칸만 가려낸다
  function edit(key, patch, { seen = false } = {}) {
    const item = items().find((x) => x.key === key);
    const t = item && kindOf(item.kind);
    if (!t) return fail('이미 올렸거나 거둔 것이야.');
    const given = Object.fromEntries(t.fields.filter((f) => typeof patch?.[f.key] === 'string').map((f) => [f.key, patch[f.key].slice(0, 8000).trim()]));
    put({ ...item, edits: seen ? own(item, given) : { ...item.edits, ...given } });
    return { ok: true };
  }

  const sending = new Set();
  /* 올리기. base는 카드를 그릴 때의 지금 값, as는 이미 있는 것에 이을 때 그 번호, fresh는 비슷한 것이 있어도 새로 만들겠다는 뜻이다.
     values는 사람이 본 값이다. 그사이에 원래 글이 바뀌었으면 올리지 않고 다시 보여 준다 */
  async function send(key, { values = {}, base = '', as = '', fresh = false, hand = false } = {}) {
    if (sending.has(key)) return fail('지금 올리고 있어.');
    sending.add(key);
    try { return await sendOnce(key, { values, base, as, fresh, hand }); } finally { sending.delete(key); }
  }
  async function sendOnce(key, { values, base, as, fresh, hand }) {
    const item = items().find((x) => x.key === key);
    const t = item && on() && kindOf(item.kind);
    if (!t) return fail('이미 올렸거나 거둔 것이야.');
    const allowed = t.fields.filter((f) => f.key !== 'key' && !Object.hasOwn(f, 'value'));
    const raw = Object.fromEntries(allowed.filter((f) => typeof values[f.key] === 'string').map((f) => [f.key, values[f.key].trim()]));
    const refused = Object.values(raw).map((v) => privateError('', v)).find(Boolean);
    if (refused) return fail(refused.replace('팀 폴더에', `${table().name}에`));
    const fields = clean(raw);
    if (JSON.stringify(fields) !== JSON.stringify(raw)) { edit(key, fields, { seen: true }); return fail('이름이나 연락처 같은 것을 가렸어. 다시 보고 눌러 줘.', { again: true }); }
    const empty = allowed.filter((f) => f.need && !fields[f.key]);
    if (empty.length) { edit(key, fields, { seen: true }); return fail(`꼭 적어야 하는 칸이 비었어: ${empty.map((f) => f.label).join(', ')}`, { missing: empty.map((f) => f.key) }); }
    const wrong = allowed.find((f) => fields[f.key] && f.as === 'number' && !Number.isFinite(Number(fields[f.key])));
    if (wrong) return fail(`${wrong.label}에는 숫자를 적어 줘.`, { missing: [wrong.key] });
    if (!t.direct || hand) return { ok: true, copy: paper(t, fields), open: openUrl(t, links()[key]?.id) }; // 사람이 옮겨 적는다
    const off = work.why(table().connection);
    if (off) return fail(off);
    const stuck = (r) => { // 답을 못 들은 적이 있으면, 들어갔는지 알게 될 때까지 그 표시를 지우지 않는다
      const unsure = r.unsure === true || item.unsure === true;
      put({ ...item, edits: own(item, fields), state: 'failed', error: r.error, unsure, unsureAt: r.unsure === true ? now().toISOString() : item.unsureAt || '' });
      return fail(r.error, { unsure });
    };

    const link = links()[key];
    const id = link?.id || String(as || '');
    if (!id) {
      if (!fresh || item.unsure) { // 답을 못 들은 적이 있으면 정말 없는지 꼭 다시 본다
        const r = await remote.find(item.kind, { name: fields[t.title], customer: fields.customer, key: `cemong-${item.ref}` });
        if (!r.ok) return stuck(r);
        const twin = r.items.filter((x) => x.exact);
        if (twin.length && !(fresh && !item.unsure)) { if (item.unsure) put({ ...item, unsure: false }); return fail(`${table().name}에 같은 이름의 ${t.label}이(가) 이미 있어.`, { found: r.items }); }
        if (item.unsure && now() - new Date(item.unsureAt || 0) < SLOW) return fail(`조금 전에 보낸 것이 아직 들어가는 중일 수 있어. ${table().name}에서는 아직 안 보여. 둘이 되지 않게 3분쯤 뒤에 다시 눌러 줘.`);
      }
      const r = await remote.create(item.kind, t.fields.some((f) => f.key === 'key') ? { ...fields, key: `cemong-${item.ref}` } : fields);
      if (!r.ok) return stuck(r);
      return finish(item, t, r.id, fields, 'create', []);
    }
    const old = await remote.get(item.kind, id);
    if (!old.ok) return stuck(old);
    const theirs = merge(link, old);
    if (link && base && base !== mark(allowed.map((f) => show(f, text(theirs[f.key]))))) return fail('그사이에 누가 그쪽에서 고쳤어. 지금 값으로 다시 보여 줄게.', { again: true });
    if (!link) { remember(key, { id, sent: old.fields, lines: [] }); return fail('이미 있는 것에 이었어. 무엇이 바뀌는지 보고 다시 눌러 줘.', { again: true, linked: true }); } // 무엇을 덮는지 보기 전에는 고치지 않는다
    const diff = allowed.filter((f) => fields[f.key] !== undefined && !same(f, fields[f.key], theirs[f.key]));
    if (diff.length) {
      if (!t.calls.update) return { ok: true, copy: paper(t, Object.fromEntries(diff.map((f) => [f.key, fields[f.key]]))), open: openUrl(t, id) };
      const r = await remote.update(item.kind, id, Object.fromEntries(diff.map((f) => [f.key, fields[f.key]])));
      if (!r.ok) return stuck(r);
    }
    return finish(item, t, id, fields, 'update', diff.map((f) => ({ label: f.label, from: show(f, text(theirs[f.key])), to: show(f, fields[f.key]), key: f.key, was: text(theirs[f.key]) })));
  }
  const remember = (key, link) => write('links', { ...links(), [key]: { ...links()[key], ...link } });
  // 다시 읽어 그대로 들어갔는지 보고, 지난 일로 옮긴다
  async function finish(item, t, id, fields, op, changes) {
    const src = await source(item).catch(() => null);
    const seen = items().find((x) => x.key === item.key) || item;
    const lines = seen.lines || src?.lines || [];
    remember(item.key, { id, sent: fields, src: seen.src || {} }); // 여기서부터는 같은 것을 또 만들지 않는다
    const news = op === 'update' ? freshLines(t, item.key, lines).map(wash) : [];
    const noted = news.length ? await remote.note(item.kind, id, news.join('\n')) : { ok: true };
    remember(item.key, { lines: noted.ok ? lines : links()[item.key].lines || [] });
    const back = await remote.get(item.kind, id);
    const touched = t.fields.filter((f) => f.key !== 'key' && !Object.hasOwn(f, 'value') && (op === 'update' ? changes.some((c) => c.key === f.key) : fields[f.key])); // 비운 칸도 비었는지 본다
    const off = back.ok ? touched.filter((f) => back.has.has(f.key) && !same(f, fields[f.key], back.fields[f.key])) : [];
    const blind = back.ok ? touched.filter((f) => !back.has.has(f.key)) : []; // 그쪽이 돌려주지 않아 맞는지 모르는 칸
    const verified = back.ok && !off.length && !blind.length && noted.ok;
    const last = Object.fromEntries(t.fields.filter((f) => f.same && fields[f.key]).map((f) => [f.key, fields[f.key]]));
    if (Object.keys(last).length) write('last', { ...read('last', {}), [item.kind]: { ...read('last', {})[item.kind], ...last } });
    log({ key: item.key, kind: item.kind, op, id, title: fields[t.title], changes: [...changes, ...(news.length ? [{ label: '덧붙인 기록', from: '', to: news.join('\n') }] : [])] });
    drop(item.key);
    const warn = !back.ok ? '올렸는데 다시 읽어 보지 못했어. 그쪽 화면에서 한 번 봐 줘.' : off.length ? `올렸는데 다시 읽어 보니 다른 칸이 있어: ${off.map((f) => f.label).join(', ')}. 그쪽 화면에서 봐 줘.` : !noted.ok ? `칸은 고쳤는데 기록을 덧붙이지 못했어: ${noted.error}` : blind.length ? `올렸어. 다만 그쪽이 돌려주지 않아서 맞는지 못 본 칸이 있어: ${blind.map((f) => f.label).join(', ')}.` : '';
    onDone({ kind: item.kind, op, id, title: fields[t.title], verified });
    return { ok: true, verified, id, op, warn, open: openUrl(t, id) };
  }
  const log = (row) => write('done', [{ ...row, n: randomUUID().slice(0, 8), at: now().toISOString() }, ...read('done', [])].slice(0, KEEP));
  const paper = (t, fields) => t.fields.filter((f) => fields[f.key]).map((f) => { const v = show(f, fields[f.key]); return f.long || v.includes('\n') ? `[${f.label}]\n${v}` : `${f.label}: ${v}`; }).join('\n');
  // 사람이 그쪽 화면에 직접 옮겨 적었다고 알려 준 것
  function byHand(key, { values = {}, id = '' } = {}) {
    const item = items().find((x) => x.key === key);
    const t = item && kindOf(item.kind);
    if (!t) return fail('이미 올렸거나 거둔 것이야.');
    const fields = clean(only(t, values));
    remember(key, { id: text(id).slice(0, 200) || links()[key]?.id || '', sent: fields, src: item.src || {}, lines: item.lines || [], hand: true });
    log({ key, kind: item.kind, op: item.op, id: text(id).slice(0, 200), title: fields[t.title] || item.title, changes: [], hand: true });
    drop(key);
    return { ok: true };
  }

  const waiting = () => { const at = now().toISOString(); return on() ? items().filter((x) => kindOf(x.kind) && !(x.until && x.until > at)) : []; };
  return {
    on, made, scan, feed, add, view, edit, send, byHand, waiting,
    status: () => ({ on: on(), name: table().name, site: table().site, kinds: Object.values(table().kinds).map((t) => ({ kind: t.kind, label: t.label, direct: t.direct })), why: table().connection ? work.why(table().connection) : '', waiting: waiting().length }),
    list: () => ({ ok: true, items: waiting().sort((a, b) => b.at.localeCompare(a.at)).map(({ key, kind, op, title, from, state, error, at }) => ({ key, kind, op, title, from, state, error, at, label: kindOf(kind).label })),
      later: on() ? items().filter((x) => kindOf(x.kind)).length - waiting().length : 0, done: read('done', []).filter((x) => kindOf(x.kind)).slice(0, 50).map((x) => ({ ...x, label: kindOf(x.kind).label, open: openUrl(kindOf(x.kind), x.id), undo: x.op === 'update' && !x.hand && x.changes.some((c) => c.key) })) }),
    linkOf: (kind, ref) => { const t = on() && kindOf(kind); const l = t && links()[keyOf(kind, ref)]; return !t ? null : { on: true, name: table().name, linked: Boolean(l), open: l ? openUrl(t, l.id) : '', waiting: items().some((x) => x.key === keyOf(kind, ref)) }; },
    later(key) { const item = items().find((x) => x.key === key); if (item) { const d = now(); put({ ...item, until: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 8, 30).toISOString(), told: false }); } return { ok: true }; },
    skip(key) { const item = items().find((x) => x.key === key); if (item) write('skip', { ...read('skip', {}), [key]: item.hash }); drop(key); return { ok: true }; },
    // 고친 것을 도로. 바로 고치지 않고 거꾸로 고치는 카드를 만든다
    async back(n) {
      const row = read('done', []).find((x) => x.n === n);
      const r = row ? await offer(row.kind, row.key.slice(row.kind.length + 1), { asked: true }) : null;
      if (!r) return fail('되돌릴 것을 찾지 못했어.');
      return { ...edit(r.key, Object.fromEntries(row.changes.filter((c) => c.key).map((c) => [c.key, c.was]))), key: r.key };
    },
    told: (key) => { const item = items().find((x) => x.key === key); if (item) write('items', items().map((x) => (x === item || x.key === key ? { ...x, told: true } : x))); },
    find: (kind, name) => (!on() || !kindOf(kind) ? fail('업무 시스템이 아직 이어지지 않았어.') : direct(kindOf(kind)) ? remote.find(kind, { name }) : fail(work.why(table().connection) || '이 종류는 읽는 길을 아직 안 이었어.')), get: remote.get
  };
}
module.exports = { createCrm };
