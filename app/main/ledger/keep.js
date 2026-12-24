'use strict';
// 맞춘 뒤의 뒷정리. 내 기록에 온 소식을 모으고, 신고된 것·보존 기간이 지난 것·예전 규칙으로 적은 것을 내 파일에서 치운다.
const { KINDS, PROJECT_FIELDS } = require('./schema');

const REPORT_DAYS = 14; // 개인정보가 보인다는 신고를 받고 이만큼 고치지 않으면 내용을 지운다

// 이제 내용을 지울 것: 오래 고치지 않은 신고, 보존 기간이 지난 끝난 과제. author를 주면 그 사람의 것만(앱), 안 주면 모두의 것(관리자 도구).
function expired({ cache, root, now, keepMonths = 0, author }) {
  const ago = (iso) => (now().getTime() - Date.parse(iso)) / 86400000;
  const events = (id) => cache.eventsOf(id).filter((e) => e.set && (!author || e.author === author)).map((e) => e.id);
  const list = (projects) => cache.records({ ...(projects ? { projects } : {}), ...(author ? { author } : {}), hidden: true, limit: 1000000 }).items;
  const reported = list().filter((r) => r.hidden === 'privacy' && ago(r.hiddenAt) >= REPORT_DAYS);
  // 관리자가 지웠는데 쓴 사람의 CE몽이 아직 내용을 지우지 않은 것
  const erased = cache.erased().filter((id) => !cache.record(id)).map((id) => cache.eventsOf(id).filter((e) => e.set && e.op !== 'record.erase' && (!author || e.author === author)).map((e) => e.id)).filter((ids) => ids.length);
  const out = { ids: [...reported.flatMap((r) => events(r.id)), ...erased.flat()], reports: reported.length, erased: erased.length, projects: 0, records: 0 };
  if (!(keepMonths > 0)) return out;
  // 끝난 과제에서 마지막 움직임이 그만큼 지난 것. 진행 중인 과제는 오래돼도 남긴다.
  const last = new Map(cache.totals().map((t) => [t.project, t.lastAt]));
  for (const p of cache.projects()) {
    const top = root(p.id) || p;
    const at = [p.updatedAt, top.updatedAt, last.get(p.id) || ''].sort().at(-1);
    if (top.stage !== 'done' || ago(at) < keepMonths * 30.44) continue;
    const records = list([p.id]);
    out.projects += 1;
    out.records += records.length;
    out.ids.push(...events(p.id), ...records.flatMap((r) => events(r.id)));
  }
  return out;
}

function createHousekeeping({ cache, me, now, today, wash, washProject, event, root, guard }) {
  const own = (id) => cache.eventsOf(id).filter((e) => e.author === me() && e.set);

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

  function after(changed, { first = false } = {}) {
    const letters = lettersOf(changed, first);
    const drop = [];
    const redo = [];
    // 관리자가 지운 내 기록, 오래 고치지 않은 신고
    for (const id of first ? [] : changed.records) {
      const events = cache.eventsOf(id);
      if (events.some((e) => e.op === 'record.erase' && e.author !== me()) && !cache.record(id)) drop.push(...own(id).map((e) => e.id));
    }
    // 만든 사람이 보존 기간에 따라 지운 과제. 과제가 없어졌으니 거기 남긴 내 글도 함께 지운다.
    for (const id of changed.projects) {
      if (cache.project(id) || !cache.eventsOf(id).some((e) => e.op === 'project.add' && !e.set)) continue;
      drop.push(...own(id).map((e) => e.id), ...cache.records({ projects: [id], author: me(), hidden: true, limit: 100000 }).items.flatMap((r) => own(r.id).map((e) => e.id)));
    }
    // 하루에 한 번이면 되는 일
    if (cache.meta('keptDay') !== today()) {
      drop.push(...expired({ cache, root, now, keepMonths: cache.meta('info')?.keepMonths, author: me() }).ids);
      // 개인정보 규칙이 강해졌으면 내가 적은 것을 새 규칙으로 다시 보고, 걸리는 것은 새로 쓴다. 고치기 전의 옛 글까지 본다.
      if (cache.meta('guard') !== guard) {
        const gone = new Set(drop);
        for (const r of cache.records({ author: me(), hidden: true, limit: 1000000 }).items) {
          const mine = own(r.id);
          if (mine.some((e) => gone.has(e.id))) continue; // 어차피 지울 것
          const p = wash(r);
          if (p.ok && !p.removed && !mine.some((e) => wash(e.set, true).removed)) continue;
          drop.push(...mine.map((e) => e.id));
          if (p.ok) redo.push(event('record.add', r.id, { ...p.value, status: r.status || p.value.status }, p.value.project));
          if (p.ok && r.hidden) redo.push(event('record.hide', r.id, { why: r.hidden }, r.project)); // 다시 적어도 신고는 풀리지 않는다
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
    const moved = [drop.length ? cache.purge(drop) : null, redo.length ? cache.add(redo, me()) : null].filter(Boolean);
    return { letters, moved, again: moved.length > 0 };
  }
  return { after };
}
module.exports = { createHousekeeping, expired, REPORT_DAYS };
