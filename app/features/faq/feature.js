'use strict';
const COMMON = new Set(['문의', '요청', '확인', '관련', '이슈', '문제', '발생', '회신']);
const words = (t) => [...new Set(String(t || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !COMMON.has(w)))].sort((a, b) => a.localeCompare(b, 'ko'));
const names = (pair) => pair.split('+').join(', ');
async function pairs(ctx) {
  const map = new Map();
  for (const i of await ctx.team.issues({})) {
    const age = -(ctx.days.until(i.createdAt) ?? -999);
    if (age > 90) continue;
    const w = words(i.title);
    for (let a = 0; a < w.length; a += 1) for (let b = a + 1; b < w.length; b += 1) { const k = `${w[a]}+${w[b]}`; map.set(k, [...(map.get(k) || []), i]); }
  }
  return map;
}
module.exports = {
  id: 'faq', label: '자주 묻는 것 모으기', on: true, needs: ['team'],
  about: '비슷한 문의가 여러 번 오면 팀 지식으로 남기게 도와줘.',
  rules: [{
    id: 'monday', when: { at: '10:10', days: [1] },
    async run(ctx) {
      const told = ctx.box('told');
      const [top] = [...await pairs(ctx)].filter(([k, list]) => list.length >= 3 && !told.get(k)).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ko'));
      if (!top) return null;
      const [pair, list] = top;
      told.put({ id: pair });
      return { text: ctx.speak('"{w}" 문의가 {n}번 왔어. 팀 지식으로 남겨 둘까?|"{w}" 문의가 {n}번 왔어요. 팀 지식으로 남겨 둘까요?', { w: names(pair), n: list.length }),
        card: { title: names(pair), items: list.slice(0, 5).map((i) => i.title), buttons: [{ id: 'draft', label: '초안 만들기', value: pair }, { id: 'dismiss', label: '괜찮아' }] } };
    }
  }],
  actions: {
    async draft(ctx, pair) {
      const list = (await pairs(ctx)).get(pair);
      if (!list?.length) return { text: ctx.speak('그 이슈들은 이제 없어.|그 이슈들은 이제 없어요.') };
      const r = await ctx.ai.text({ ask: '비슷한 문의를 모아 팀 지식 글을 써 줘. "문의", "원인", "답변 방법" 순서로 쓰고, 자료에 없는 것은 [확인 필요]로 둔다.', tone: 'work', materials: list.slice(0, 10).map((i) => ({ title: i.title, text: `요약: ${i.summary}\n다음 할 일: ${i.nextAction || ''}` })) });
      if (!r.ok) return { text: r.error };
      ctx.box('drafts').put({ id: pair, title: names(pair), body: r.text });
      return { text: '', card: { title: names(pair), text: r.text, copy: r.text, buttons: [{ id: 'share', label: '팀에 남기기', value: pair }] } };
    },
    async share(ctx, pair) {
      const d = ctx.box('drafts').get(pair);
      if (!d) return { text: ctx.speak('초안이 없어. 다시 만들어 줘.|초안이 없어요. 다시 만들어 주세요.') };
      const r = await ctx.use('team_knowledge_share', { title: d.title, body: d.body });
      return { text: r.summary };
    }
  }
};
