'use strict';
// 과제마다 쌓인 기록을 금요일에 보고 한 장으로 모아 준다. 규칙으로 모으므로 AI를 부르지 않고, 누가 몇 개 남겼는지는 세지 않는다.

const KINDS = ['결과', '결정', '진행', '회의', '위험', '요청', '마일스톤', '메모'];

function gather(ctx) {
  const from = ctx.days.add(-((ctx.days.weekday() + 6) % 7)); // 이번 주 월요일
  const to = ctx.days.today();
  const follow = new Map(ctx.ledger.projects({ follow: true, done: true }).map((p) => [p.id, p]));
  const fresh = ctx.ledger.records({ from, to, limit: 200 }).filter((r) => follow.has(r.project));
  const rows = [...follow.values()].map((p) => {
    const mine = fresh.filter((r) => r.project === p.id);
    const kinds = KINDS.map((k) => [k, mine.filter((r) => r.kindLabel === k).length]).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`);
    return { p, n: mine.length, kinds };
  }).filter((x) => x.n || (x.p.tone === 'red' && x.p.stage !== 'done')).sort((a, b) => b.n - a.n || a.p.name.localeCompare(b.p.name, 'ko'));
  return { from, to, rows, count: fresh.length };
}

function cardOf(ctx, { from, to, rows, count }) {
  return {
    title: '이번 주 과제 보고',
    text: ctx.speak('과제 {p}개에 쌓인 {n}건을 한 장으로 모아 뒀어. 복사해서 고쳐 쓰면 돼.|과제 {p}개에 쌓인 {n}건을 한 장으로 모아 뒀어요. 복사해서 고쳐 쓰시면 돼요.', { p: rows.length, n: count }),
    items: rows.map(({ p, kinds }) => ({ text: p.name, sub: [kinds.join(' · ') || '새 기록 없음', p.tone === 'red' ? p.reasons[0] : ''].filter(Boolean).join(' · '), tone: p.tone === 'red' ? 'warn' : '', buttons: [{ id: 'open', label: '열기', value: p.id }] })),
    buttons: [{ ask: '이번 주 과제 보고를 읽기 좋게 다듬어 줘. 기록에 없는 내용은 더하지 마.', label: '다듬어 줘' }],
    note: `${ctx.days.label(from)} ~ ${ctx.days.label(to)}`, copy: ctx.ledger.report({ from, to, follow: true })
  };
}

module.exports = {
  id: 'project-weekly', label: '금요일 과제 보고', on: true, needs: ['team'],
  about: '소식을 받기로 한 과제에 이번 주에 쌓인 것을 금요일 오후에 보고 한 장으로 모아 줘.',
  rules: [
    {
      id: 'friday', when: { at: '15:20', days: [5] },
      run(ctx) {
        const week = gather(ctx);
        if (!week.count) return null;
        return { text: ctx.speak('이번 주 과제 보고 초안을 만들어 뒀어. 가져갈래?|이번 주 과제 보고 초안을 만들어 뒀어요. 가져가실래요?'), card: cardOf(ctx, week) };
      }
    }
  ],
  cards: [{ id: 'week', order: 37, build(ctx) { if (ctx.days.weekday() !== 5) return null; const week = gather(ctx); return week.count ? cardOf(ctx, week) : null; } }],
  actions: { open(ctx, value) { ctx.ledger.show({ project: value }); return { text: '' }; } }
};
