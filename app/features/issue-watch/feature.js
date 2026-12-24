'use strict';
// 이슈는 올린 날보다 조용해진 뒤가 위험하다.
// 상자 ctx.box('told'): { id: 이슈id, why, on: 날짜 }

function inspectIssue(issue, ctx) {
  const dueLeft = issue.due ? ctx.days.until(issue.due) : null;
  if (dueLeft !== null && Number.isFinite(dueLeft) && dueLeft <= 2) {
    const label = dueLeft < 0
      ? `기한 ${-dueLeft}일 지남`
      : (dueLeft === 0 ? '오늘 기한' : `기한 ${dueLeft}일 남음`);
    return { why: 'due', rank: dueLeft < 0 ? 0 : 1, metric: dueLeft, label, tone: 'warn' };
  }
  if (issue.updatedAt) {
    const staleDays = -ctx.days.until(issue.updatedAt);
    if (Number.isFinite(staleDays) && staleDays > 7) {
      return { why: 'stale', rank: 2, metric: -staleDays, label: `${staleDays}일째 소식 없음`, tone: 'warn' };
    }
  }
  return null;
}

module.exports = {
  id: 'issue-watch', label: '맡은 이슈 챙기기', on: true, needs: ['team'],
  about: '내가 올린 이슈의 기한이 다가오거나 오래 조용하면 평일 오전에 알려줘.',
  rules: [
    {
      id: 'morning', when: { at: '10:30', days: 'weekday' },
      async run(ctx) {
        const all = await ctx.team.issues({});
        if (!Array.isArray(all) || !all.length) return null;
        const box = ctx.box('told');
        const today = ctx.days.today();
        const found = [];
        for (const issue of all) {
          if (!issue || issue.authorId !== ctx.me || issue.status === 'closed') continue;
          const info = inspectIssue(issue, ctx);
          if (!info) continue;
          const prev = box.get(issue.id);
          if (prev && prev.why === info.why && prev.on) {
            const elapsed = -ctx.days.until(prev.on);
            if (Number.isFinite(elapsed) && elapsed < 3) continue;
          }
          found.push({ issue, ...info });
        }
        if (!found.length) return null;
        found.sort((a, b) => a.rank - b.rank || a.metric - b.metric);
        const picked = found.slice(0, 8);
        for (const item of picked) {
          box.put({ id: item.issue.id, why: item.why, on: today });
        }
        const titles = picked.map((x) => x.issue.title).join(', ');
        const buttons = [{
          label: ctx.speak('정리해 줘|정리해 주세요'),
          ask: `내가 맡은 이슈(${titles})의 다음 할 일을 정리해 줘.`
        }];
        const text = ctx.speak('챙겨 볼 내 이슈가 {n}건 있어.|챙겨 볼 내 이슈가 {n}건 있어요.', { n: picked.length });
        return {
          text,
          buttons,
          card: {
            title: '맡은 이슈 챙기기',
            text,
            items: picked.map((x) => ({
              text: x.issue.title,
              sub: [x.label, x.issue.nextAction ? `다음: ${x.issue.nextAction}` : ''].filter(Boolean).join(' · '),
              tone: x.tone
            })),
            buttons
          }
        };
      }
    }
  ]
};
