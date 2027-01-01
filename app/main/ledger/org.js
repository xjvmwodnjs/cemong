'use strict';
/* 조직별로 나눠 보기의 앱 쪽(docs/ORG.md). 누가 무엇을 보는지는 서버가 정한다. 여기서는 내 자리와 과제마다의 "보이는 곳"을 받아 와 화면에 줄 모양으로 만들고, 신청과 확인을 전한다.
   받아 온 것은 사본(cache.meta)에 두어, 서버가 끊겨도 마지막으로 본 모습이 보인다. 초대, 관리자, 넘기기는 lead.js에 있다. */
const { createLead, WHY: LEAD_WHY } = require('./lead');
const NO_ORG = '조직별로 나눠 보기는 사내 Flask 서버의 새 판에서만 돼.';
const ROLES = { member: '담당자', lead: '조직장', staff: '스태프' };
const LEAD = ['팀장', '그룹장', '파트장'];
const KINDS = ['팀', '그룹', '파트'];
const ROSTER_MS = 5 * 60000; // 누가 어느 조직에 있는지를 다시 받아 오는 사이
// 서버가 거절한 까닭을 사람의 말로
const WHY = {
  ask: { 400: '그 조직이 바뀌었어. 다시 골라 줘.', 409: '이미 그 자리야.', 429: '기다리는 신청이 너무 많아. 안 쓰는 신청을 거두고 다시 해 줘.' },
  answer: { 404: '그 신청이 없어졌어. 다른 사람이 이미 답했을 수 있어.', 400: '신청한 조직이 없어졌어. 거절하고 다시 신청해 달라고 해 줘.' },
  remove: { 404: '그 자리가 이미 없어.' },
  units: { 400: '조직도를 저장하지 못했어. 이름이 비었거나 같은 곳에 같은 이름이 있는지 봐 줘.', 403: '조직도는 관리자만 고칠 수 있어.', 409: '사람이나 과제가 남아 있는 조직은 지울 수 없어. 먼저 옮기고 지워 줘.' },
  scope: { 403: '만든 사람이나 그 위의 조직장만, 이어진 조직으로만 바꿀 수 있어.', 404: '그 과제를 찾지 못했어.' }
};

function createOrg({ call, cache, alias = () => '', me = () => '', onChange = () => {}, say = () => {}, version: app = '' }) {
  let version = 0;
  let state = cache.meta('orgMe', { on: false });
  let places = new Map(cache.meta('orgPlaces', []));
  let roster = cache.meta('orgRoster', []); // [사람 번호, 조직, 역할]. 동료에게 "우리 파트만" 답할 때 쓴다
  let rosterAt = 0;
  const keep = () => { version += 1; cache.setMeta('orgMe', state); cache.setMeta('orgPlaces', [...places]); onChange(); };
  const ask = (what, more = {}) => call('org', { do: what, id: '', name: '', text: '', ...more });

  // 조직도에서 찾기
  const unit = (id) => (state.units || []).find((u) => u.id === id);
  function above(id) { const out = []; for (let u = unit(id); u && !out.includes(u); u = unit(u.up)) out.push(u); return out; } // 자기부터 팀까지
  const below = (id) => (state.units || []).filter((u) => above(u.id).some((x) => x.id === id));
  const label = (id) => { const line = above(id); return line.length > 2 ? `${line[1].name} ${line[0].name}` : line[0]?.name || ''; };
  const roleName = (id, role) => (role === 'lead' ? LEAD[above(id).length - 1] || '조직장' : ROLES[role] || '');
  const seatText = (s) => `${label(s.unit)} ${roleName(s.unit, s.role)}`;
  // 새 과제와 글을 보이게 할 수 있는 곳. 내 자리에서 위로, 조직장이면 아래로도. 첫째가 처음 값이다
  function choices() {
    const out = new Map();
    for (const s of state.seats || []) for (const u of [...above(s.unit), ...(s.role === 'member' ? [] : below(s.unit))]) out.set(u.id, { id: u.id, name: label(u.id), kind: KINDS[above(u.id).length - 1] });
    if (state.boss) for (const u of state.units || []) if (!out.has(u.id)) out.set(u.id, { id: u.id, name: label(u.id), kind: KINDS[above(u.id).length - 1] });
    return [...out.values()];
  }

  async function run(what, more, as = what) { // as: 까닭을 어느 표에서 찾을지
    try { return await ask(what, more); } catch (error) { return { ok: false, error: (WHY[as] || LEAD_WHY[as])?.[error.status] || (error.status === 404 ? NO_ORG : error.message) }; }
  }

  let running = null;
  function refresh() { running ||= pull().finally(() => { running = null; }); return running; }
  async function pull() {
    let next;
    try { next = await ask('me', { id: me(), name: alias() }); } catch (error) { // 옛 서버에는 이 길이 없다. 그 밖의 오류면 마지막으로 본 것을 그대로 둔다
      if (error.status !== 404 && !/'org' 도구/.test(error.message)) return { ok: false, error: error.message };
      next = { on: false, old: true };
    }
    if (typeof next?.on !== 'boolean') return { ok: false, error: '서버가 조직을 약속한 모양으로 주지 않았어.' };
    const { fresh } = next;
    delete next.fresh;
    const before = state;
    let rows = [];
    if (next.on) {
      for (let name = '', n = 0; n < 50; n += 1) { // 과제마다 어디까지 보이는지
        const r = await ask('scopes', { name });
        if (!Array.isArray(r?.items)) return { ok: false, error: '서버가 보이는 곳을 약속한 모양으로 주지 않았어.' };
        rows.push(...r.items.map(([id, at, can]) => [id, { at, can: can === true }]));
        if (!r.next) break;
        name = String(r.next);
      }
      rows = await later(new Map(rows));
    }
    if (JSON.stringify([before, [...places]]) !== JSON.stringify([next, rows])) { state = next; places = new Map(rows); keep(); }
    await people(JSON.stringify([before.units, before.seats]) !== JSON.stringify([next.units, next.seats]));
    tell(before, next); lead.tell(before, next, mine);
    await lead.nudge();
    return { ok: true, fresh: fresh === true };
  }
  async function people(moved) {
    if (state.on && !moved && Date.now() - rosterAt < ROSTER_MS) return;
    const r = state.on ? await run('roster') : { items: [] };
    if (!Array.isArray(r.items)) return; // 못 받았으면 마지막으로 본 것을 그대로 둔다
    rosterAt = Date.now();
    const rows = r.items.filter((x) => Array.isArray(x) && x.length === 3).map((x) => x.map(String)).sort((a, b) => (a.join() < b.join() ? -1 : 1));
    if (JSON.stringify(rows) === JSON.stringify(roster)) return;
    roster = rows;
    cache.setMeta('orgRoster', roster);
    keep();
  }
  const under = (id, top) => above(id).some((u) => u.id === top); // 그 조직이거나 그 아래인지
  const home = () => { const s = (state.seats || [])[0]; return s ? { id: s.unit, name: label(s.unit), kind: KINDS[above(s.unit).length - 1] } : null; };
  // 끊겨 있을 때 정해 둔 "보이는 곳"을 마저 바꾼다.
  async function later(rows) {
    const wants = cache.meta('orgWants', {});
    const left = {};
    for (const [id, to] of Object.entries(wants)) {
      if (!rows.has(id)) { left[id] = to; continue; } // 아직 서버에 올라가지 않은 과제
      if (rows.get(id).at === to) continue;
      const r = await run('scope', { id, text: to });
      if (r.ok !== false) rows.set(id, { ...rows.get(id), at: to });
    }
    if (Object.keys(wants).length) cache.setMeta('orgWants', left);
    return [...rows];
  }

  // 나에게 알릴 것: 답할 신청이 늘었다, 내 신청에 답이 왔다
  function tell(before, next) {
    if (!before.on || !next.on) return;
    if (next.waiting > (before.waiting || 0)) say({ text: next.waiting > 1 ? `조직에 들어오려는 신청이 ${next.waiting}건 있어. 확인해 줄래?` : '조직에 들어오려는 신청이 왔어. 확인해 줄래?', open: true });
    const gone = (before.asks || []).filter((a) => !(next.asks || []).some((x) => x.id === a.id) && !dropped.has(a.id));
    for (const a of gone) {
      const ok = (next.seats || []).some((s) => s.unit === a.unit && s.role === a.role);
      if (mine && (ok || (next.asks || []).some((x) => x.unit === a.unit))) continue; // 기다리던 곳에 초대 코드로 들어갔거나, 같은 곳에 다시 신청했다
      say(ok ? { event: 'cheer', text: `확인됐어! 이제 ${label(a.unit)}의 과제가 보여.`, open: true } : { text: `${label(a.unit) || '조직'} 자리는 받지 못했어. 확인하는 분께 한번 물어봐 줘.`, open: true });
    }
  }
  const dropped = new Set(); // 내가 거둔 신청. 거절당한 것과 헷갈리지 않게

  let mine = false; // 내가 방금 바꾼 것을 남이 바꾼 것처럼 알리지 않게
  const act = async (what, more, as) => {
    const r = await run(what, more, as);
    if (r.ok === false) return r;
    mine = true;
    try { await running; await refresh(); } finally { mine = false; } // 바꾸기 전에 시작한 읽기에는 바뀐 것이 없을 수 있다
    return { ...r, ok: true };
  };
  const lead = createLead({ run, act, cache, alias, refresh, state: () => state, label, seatText, version: app, say });
  return {
    refresh, version: () => version, choices, label, lead,
    on: () => state.on === true,
    view: () => ({ ok: true, ...state, seats: (state.seats || []).map((s) => ({ ...s, name: seatText(s) })), asks: (state.asks || []).map((a) => ({ ...a, name: seatText(a), toName: a.to ? label(a.to) : '' })),
      modern: state.v >= 2, units: (state.units || []).map((u) => ({ ...u, kind: KINDS[above(u.id).length - 1], lead: LEAD[above(u.id).length - 1] })), choices: choices() }),
    // 과제와 글의 보이는 곳
    at: (id) => places.get(id)?.at || '',
    placeOf(id) { const p = places.get(id); return !state.on || !p ? null : { id: p.at, name: p.at ? label(p.at) : state.boss ? '정하지 않음' : '나만', can: p.can }; },
    // 새로 만들 것을 어디에 보이게 할지 먼저 적어 둔다. 못 했으면 올라간 뒤에 바꾼다
    async place(id, to) {
      if (!state.on || !to) return;
      const r = await run('scope', { id, name: me(), text: to });
      if (r.ok === false) cache.setMeta('orgWants', { ...cache.meta('orgWants', {}), [id]: to });
    },
    async move(id, to) { const r = await act('scope', { id: String(id), text: String(to) }); return r.ok ? { ok: true, place: this.placeOf(id) } : r; },
    ask: ({ unit: u, role, word = '', also = false }) => act('ask', { text: JSON.stringify({ unit: String(u), role: String(role), alias: alias(), word: String(word).slice(0, 200), also: also === true }) }),
    cancel(id) { dropped.add(String(id)); return act('cancel', { id: String(id) }); },
    asks: async () => { const r = await run('asks'); return r.ok === false ? r : { ok: true, items: (r.items || []).map((a) => ({ ...a, name: seatText(a), toName: a.to ? label(a.to) : '', due: a.due !== false, now: (a.now || []).map(seatText) })) }; }, // due: 나에게 먼저 온 신청인지
    answer: (id, yes) => act('answer', { id: String(id), text: yes === true ? 'yes' : 'no' }),
    people: async () => { const r = await run('people'); return r.ok === false ? r : { ok: true, items: (r.items || []).map((s) => ({ ...s, name: seatText(s) })) }; },
    remove: (id) => act('remove', { id: String(id) }),
    units: (list) => act('units', { text: JSON.stringify((Array.isArray(list) ? list : []).map(({ id, name, up }) => ({ id: String(id), name: String(name).trim().slice(0, 40), up: String(up || '') }))) }),
    // 동료 기능이 쓰는 것. 모두 마지막으로 받아 온 것으로 답한다
    home, // 내 자리의 조직 { id, name, kind }. 없으면 null
    members: (id) => (state.on && unit(id) ? [...new Set(roster.filter(([, u, role]) => under(u, id) || under(id, u) && role !== 'member').map(([person]) => person))] : []), // 그 조직에 둔 과제를 볼 수 있는 사람들
    where: (person) => (state.on ? roster.filter(([p]) => p === person).map(([, u, role]) => `${label(u)}${role === 'member' ? '' : ` ${roleName(u, role)}`}`).join(', ') : ''),
    near: (person) => { const h = state.on && home(); return Boolean(h) && roster.some(([p, u]) => p === person && under(u, h.id)); }, // 나와 같은 조직인지
    // 말로 부른 조직. "우리 파트", "1그룹", "1그룹 A파트". 하나로 정해지지 않으면 null
    find(text) {
      const want = String(text || '').replace(/\s+/g, '').replace(/(?:사람들?|담당자들?|에게|한테|끼리|만|전체)+$/, '');
      const h = state.on && home();
      const ours = /^(?:우리|내|같은)(팀|그룹|파트)?$/.exec(want);
      if (ours) { const u = h && (ours[1] ? above(h.id).find((x) => KINDS[above(x.id).length - 1] === ours[1]) : unit(h.id)); return u ? { id: u.id, name: label(u.id) } : null; }
      const all = state.on && want ? (state.units || []).filter((u) => [label(u.id), u.name].some((n) => n.replace(/\s+/g, '') === want)) : [];
      return all.length === 1 ? { id: all[0].id, name: label(all[0].id) } : null;
    }
  };
}
module.exports = { createOrg, NO_ORG, KINDS };
