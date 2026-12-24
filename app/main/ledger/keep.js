'use strict';
// 맞춘 뒤의 뒷정리. 내 기록에 온 소식을 모으고, 신고된 것·보존 기간이 지난 것·예전 규칙으로 적은 것을 내 파일에서 치운다.
const { KINDS } = require('./schema');

const REPORT_DAYS = 14; // 개인정보가 보인다는 신고를 받고 이만큼 고치지 않으면 내용을 지운다

function createHousekeeping({ cache, me, now, today, wash, rewrite, root, guard }) {
  const own = (id) => cache.eventsOf(id).filter((e) => e.author === me() && e.set);
  const ago = (iso) => (now().getTime() - Date.parse(iso)) / 86400000;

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
      const { items } = cache.records({ author: me(), hidden: true, limit: 100000 });
      for (const r of items) if (r.hidden === 'privacy' && ago(r.hiddenAt) >= REPORT_DAYS) drop.push(...own(r.id).map((e) => e.id));
      // 보존 기간: 끝난 과제에서 마지막 움직임이 그만큼 지난 것의 내용을 지운다. 진행 중인 과제는 오래돼도 남긴다.
      const months = cache.meta('info')?.keepMonths || 0;
      if (months > 0) {
        const last = new Map(cache.totals().map((t) => [t.project, t.lastAt]));
        for (const p of cache.projects()) {
          const top = root(p.id) || p;
          const at = [p.updatedAt, top.updatedAt, last.get(p.id) || ''].sort().at(-1);
          if (top.stage !== 'done' || ago(at) < months * 30.44) continue;
          drop.push(...own(p.id).map((e) => e.id));
          for (const r of cache.records({ projects: [p.id], author: me(), hidden: true, limit: 100000 }).items) drop.push(...own(r.id).map((e) => e.id));
        }
      }
      // 개인정보 규칙이 강해졌으면 내 기록을 새 규칙으로 다시 보고, 걸리는 것은 새로 쓴다.
      if (cache.meta('guard') !== guard) {
        for (const r of items) {
          const p = wash(r);
          if (p.ok && !p.removed) continue;
          const old = own(r.id).map((e) => e.id);
          drop.push(...old);
          if (p.ok) redo.push(rewrite(r.id, { ...p.value, status: r.status || p.value.status }));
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
module.exports = { createHousekeeping, REPORT_DAYS };
