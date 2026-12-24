'use strict';
// 마일스톤이 일주일 앞이면 미리 알려 주고, 해내면 함께 기뻐한다. 늦었는지는 따지지 않는다(기한이 지난 일은 project-watch가 챙긴다).
// 상자 ctx.box('told'): { id: 마일스톤 id, due, cheered }

const AHEAD = 7;

const steps = (ctx) => ctx.ledger.projects({ follow: true, done: true }).filter((p) => p.stage !== 'hold').flatMap((p) => (ctx.ledger.project(p.id)?.steps || []).map((s) => ({ ...s, project: p.name, stage: p.stage })));

module.exports = {
  id: 'milestone', label: '마일스톤 응원', on: true, needs: ['team'],
  about: '소식을 받기로 한 과제의 마일스톤이 일주일 앞이면 알려 주고, 해내면 같이 축하해.',
  rules: [
    {
      id: 'ahead', when: { at: '09:40', days: 'weekday' },
      run(ctx) {
        const told = ctx.box('told');
        // 주말에 일주일 앞이 된 것도 월요일에 말한다. 날짜가 바뀌면 새로 말한다.
        const near = steps(ctx).filter((s) => !s.done && s.stage !== 'done' && s.left > AHEAD - 3 && s.left <= AHEAD && told.get(s.id)?.due !== s.due).sort((a, b) => a.left - b.left);
        if (!near.length) return null;
        for (const s of near) told.put({ id: s.id, due: s.due, cheered: false });
        const [first] = near;
        return {
          text: ctx.speak('"{title}"까지 {n}일 남았어. 미리 챙길 게 있을까?|"{title}"까지 {n}일 남았어요. 미리 챙길 게 있을까요?', { title: first.title.slice(0, 40), n: first.left }),
          card: { title: '다가오는 마일스톤', items: near.slice(0, 5).map((s) => ({ text: s.title, sub: `${s.project} · ${ctx.days.label(s.due)} · ${s.left}일 남음`, buttons: [{ id: 'open', label: '열기', value: s.id }] })) }
        };
      }
    },
    {
      id: 'cheer', when: { every: 20 },
      run(ctx) {
        const told = ctx.box('told');
        const fresh = steps(ctx).filter((s) => s.done && ctx.days.until(s.doneDay) >= -1 && !told.get(s.id)?.cheered);
        if (!fresh.length) return null;
        for (const s of fresh) told.put({ id: s.id, due: s.due, cheered: true });
        const [s] = fresh;
        const early = -ctx.days.until(s.doneDay) + ctx.days.until(s.due); // 기한보다 며칠 먼저 끝났나
        const title = s.title.slice(0, 40);
        const text = fresh.length > 1 ? ctx.speak('마일스톤 {n}개를 해냈어! 다 같이 박수!|마일스톤 {n}개를 해냈어요! 다 같이 박수!', { n: fresh.length })
          : early > 0 ? ctx.speak('"{title}", {n}일이나 먼저 해냈어! 정말 멋져!|"{title}", {n}일이나 먼저 해냈어요! 정말 멋져요!', { title, n: early })
            : ctx.speak('"{title}", 드디어 해냈어! 고생 많았어!|"{title}", 드디어 해냈어요! 고생 많으셨어요!', { title });
        return { event: 'cheer', text, buttons: [{ id: 'open', label: '볼래', value: s.id }] };
      }
    }
  ],
  actions: { open(ctx, value) { ctx.ledger.show({ record: value }); return { text: '' }; } }
};
