'use strict';
// 맞춘 뒤의 뒷정리. 내 기록에 온 소식을 모으고, 신고된 것·보존 기간이 지난 것·예전 규칙으로 적은 것을 내 파일에서 치운다.
const { KINDS, PROJECT_FIELDS } = require('./schema');
const { createBreath } = require('../breath');

const REPORT_DAYS = 14; // 개인정보가 보인다는 신고를 받고 이만큼 고치지 않으면 내용을 지운다

// 달력으로 센다. 31일이 없는 달이면 그 달의 마지막 날이다. PC마다 시간대가 달라도 같은 때가 되게 세계 표준시로 센다.
function addMonths(iso, months) {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}

// 이제 내용을 지울 것: 오래 고치지 않은 신고, 보존 기간이 지난 끝난 과제. author를 주면 그 사람의 것만(앱), 안 주면 모두의 것(관리자 도구).
function expired({ cache, root, now, keepMonths = 0, author }) {
  const ago = (iso) => (now().getTime() - Date.parse(iso)) / 86400000;
  const events = (id) => cache.eventsOf(id).filter((e) => e.set && (!author || e.author === author)).map((e) => e.id);
  const list = (filter) => cache.records({ ...filter, ...(author ? { author } : {}), hidden: true, limit: 1000000 }).items;
  const reported = list({ hiddenAs: 'privacy' }).filter((r) => ago(r.hiddenAt) >= REPORT_DAYS);
  // 관리자가 지웠는데 쓴 사람의 CE몽이 아직 내용을 지우지 않은 것
  const erased = cache.erased().filter((id) => !cache.record(id)).map((id) => cache.eventsOf(id).filter((e) => e.set && e.op !== 'record.erase' && (!author || e.author === author)).map((e) => e.id)).filter((ids) => ids.length);
  const out = { ids: [...reported.flatMap((r) => events(r.id)), ...erased.flat()], reports: reported.length, erased: erased.length, projects: 0, records: 0 };
  if (!(keepMonths > 0)) return out;
  // 끝난 과제에서 마지막 움직임이 그만큼 지난 것. 진행 중인 과제는 오래돼도 남긴다. 합친 과제는 한 덩어리로 본다.
  const heard = cache.lastAt();
  const all = cache.projects().map((p) => ({ p, top: root(p.id) || p }));
  const last = new Map();
  for (const { p, top } of all) last.set(top.id, [last.get(top.id) || '', p.updatedAt, heard.get(p.id) || ''].sort().at(-1));
  for (const { p, top } of all) {
    const left = p.mergedInto && cache.gone(p.mergedInto); // 합쳐진 쪽이 먼저 지워졌으면 남은 쪽도 지운다
    if (!left && (top.stage !== 'done' || now() < addMonths(last.get(top.id), keepMonths))) continue;
    const records = list({ projects: [p.id] });
    out.projects += 1;
    out.records += records.length;
    out.ids.push(...events(p.id), ...records.flatMap((r) => events(r.id)));
  }
  return out;
}

function createHousekeeping({ cache, me, now, today, wash, washProject, event, root, guard, rule = () => '' }) {
  const own = (id) => cache.eventsOf(id).filter((e) => e.author === me() && e.set);
  const everyMine = () => cache.records({ author: me(), hidden: true, limit: 1000000 }).items;
  const ruleIsNew = () => cache.meta('keptDay') !== today() && cache.meta('guard') !== guard;

  // 개인정보에 걸리는 글인지. 깨끗하다고 본 글은 그 뒷정리가 끝날 때까지 기억해 두 번 보지 않는다. 글이나 규칙이 조금이라도 다르면 다시 본다.
  const clean = new Set();
  function caught(x) {
    const key = JSON.stringify([rule(), x.title, x.text, x.tags]);
    if (clean.has(key)) return false;
    const w = wash(x, true);
    if (w.removed || w.refused) return true;
    clean.add(key);
    return false;
  }
  // 규칙이 새로워진 날에는 내가 적은 것을 모두 다시 본다. 많이 쓴 사람은 1초 가까이 걸리므로 먼저 나눠서 봐 둔다.
  // 고치고 지우는 일은 아래 tidyUp이 한 묶음으로 한다. 그사이 바뀐 글은 거기서 새로 본다.
  async function ready() {
    if (!ruleIsNew()) return;
    const rest = createBreath();
    for (const r of everyMine()) {
      caught(r);
      for (const e of own(r.id)) caught(e.set);
      if (rest.due()) await rest();
    }
  }

  // 바뀐 기록 가운데 나에게 알릴 것. 처음 받아 온 때는 옛일이라 알리지 않는다.
  function lettersOf(changed, first) {
    const out = [];
    const nameOf = (r) => root(r.project)?.name || '';
    const ids = first ? cache.records({ author: me(), hidden: true, limit: 100000 }).items.map((r) => r.id) : changed.records;
    for (const id of ids) {
      const r = cache.record(id);
      if (!r) continue;
      const mine = r.author === me();
      const key = `seen:${id}`;
      const old = cache.meta(key);
      if (mine) {
        const next = { t: r.thanks, h: r.hidden, s: r.status };
        if (JSON.stringify(old) !== JSON.stringify(next)) cache.setMeta(key, next);
        if (first) continue;
        if (r.thanks > (old?.t || 0)) out.push({ kind: 'thank', id, title: r.title, project: nameOf(r) });
        if (r.hidden === 'privacy' && old?.h !== 'privacy' && cache.eventsOf(id).some((e) => e.op === 'record.hide' && e.author !== me())) out.push({ kind: 'report', id, title: r.title, project: nameOf(r) });
        if (KINDS[r.kind].track && r.status === 'done' && old?.s !== 'done' && r.changes.findLast((c) => c.field === 'status')?.author !== me()) out.push({ kind: 'done', id, title: r.title, project: nameOf(r) });
        continue;
      }
      if (first || r.hidden) continue;
      const up = r.reply && cache.record(r.reply);
      if (up && !old && (up.author === me() || cache.records({ projects: [r.project], author: me(), limit: 50 }).items.some((x) => x.reply === r.reply))) { cache.setMeta(key, { r: 1 }); out.push({ kind: 'reply', id, title: up.title, project: nameOf(r), projectId: r.project }); }
    }
    return out;
  }

  // 한 묶음으로 적는다. 옛 글을 지우고 새 글을 적기 전에 꺼지면 아무것도 안 한 것이 되어 다음에 처음부터 다시 한다.
  function after(changed, { first = false } = {}) {
    const letters = lettersOf(changed, first);
    let moved;
    try { moved = cache.tx(tidyUp); } finally { clean.clear(); }
    return { letters, moved, again: moved.length > 0 };
  }
  function tidyUp() {
    const drop = [];
    let over = []; // 기간이 다 된 것
    const redo = [];
    // 하루에 한 번이면 되는 일
    if (cache.meta('keptDay') !== today()) {
      over = overdue();
      // 개인정보 규칙이 강해졌으면 내가 적은 것을 새 규칙으로 다시 보고, 걸리는 것은 새로 쓴다. 고치기 전의 옛 글까지 본다.
      if (cache.meta('guard') !== guard) {
        const gone = new Set([...drop, ...over]);
        for (const r of everyMine()) {
          const mine = own(r.id);
          if (mine.some((e) => gone.has(e.id))) continue; // 어차피 지울 것
          // 개인정보에 걸린 것만 손댄다. 과제를 못 찾는 것(치웠거나 아직 못 받음)은 지울 까닭이 아니다.
          if (![r, ...mine.map((e) => e.set)].some(caught)) continue;
          const p = wash(r);
          drop.push(...mine.map((e) => e.id));
          if (p.refused) continue;
          const made = event('record.add', r.id, { ...p.value, status: r.status || p.value.status }, p.value.project);
          redo.push(made);
          if (r.hidden) redo.push(event('record.hide', r.id, { why: r.hidden, of: made.id }, r.project)); // 다시 적어도 신고는 풀리지 않는다
        }
        for (const p of cache.projects()) {
          const dirty = own(p.id).filter((e) => !gone.has(e.id) && washProject(e.set).removed);
          if (!dirty.length) continue;
          const now2 = Object.fromEntries(PROJECT_FIELDS.map((k) => [k, washProject({ [k]: p[k] }).value[k]]));
          drop.push(...dirty.map((e) => e.id));
          // 만든 사람은 과제를 통째로 다시 적고, 고친 사람은 자기가 고친 칸만 다시 적는다.
          if (p.author !== me()) { redo.push(event('project.set', p.id, Object.fromEntries([...new Set(dirty.flatMap((e) => Object.keys(e.set)))].filter((k) => k in now2).map((k) => [k, now2[k]])))); continue; }
          redo.push(event('project.add', p.id, now2), ...(p.mergedInto ? [event('project.merge', p.id, { into: p.mergedInto })] : []), ...(p.hidden ? [event('project.hide', p.id)] : []));
        }
        cache.setMeta('guard', guard);
      }
      cache.setMeta('keptDay', today());
    }
    return [over.length ? cache.purge(over, { over: true }) : null, drop.length ? cache.purge(drop) : null, redo.length ? cache.add(redo, me()) : null].filter(Boolean);
  }
  // 기간이 다 된 내 것. 하루 한 번 치우지만, 사라진 파일을 다시 올릴 때는 그 전에 먼저 본다.
  const overdue = () => expired({ cache, root, now, keepMonths: cache.meta('info')?.keepMonths, author: me() }).ids;
  return { ready, after, overdue };
}
module.exports = { createHousekeeping, expired, addMonths, REPORT_DAYS };
