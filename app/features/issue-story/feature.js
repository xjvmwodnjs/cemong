'use strict';
const words = (t) => [...new Set(String(t || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2))];
module.exports = {
  id: 'issue-story', label: '이슈 이야기 한 장', on: true, needs: ['team', 'feed'],
  about: '이슈 하나에 얽힌 자료와 할 일을 날짜순으로 모아 줘.',
  tools: [{
    name: 'issue_story', label: '이슈 흐름 모으기', risk: 'read',
    description: '이슈 하나가 처음부터 지금까지 어떻게 흘러왔는지 날짜순으로 모은다("재부팅 이슈 처음부터 정리해 줘", "이 이슈 어디까지 됐어?"). 이슈 목록만 필요하면 team_issues를 쓴다.',
    parameters: { type: 'object', required: ['issue'], properties: { issue: { type: 'string', description: '이슈 제목의 낱말이나 번호' } } },
    async run(args, ctx) {
      const q = args.issue.trim().toLowerCase();
      const found = (await ctx.team.issues({})).filter((i) => i.id === args.issue.trim() || i.title.toLowerCase().includes(q))
        .sort((a, b) => (b.id === args.issue.trim()) - (a.id === args.issue.trim()) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
      const it = found[0];
      if (!q || !it) return { ok: false, verified: false, summary: '맞는 이슈가 없어. 제목에 있는 낱말을 다시 물어봐 줘.' };
      const keys = words(it.title);
      const hit = (t) => { const s = String(t).toLowerCase(); return keys.filter((k) => s.includes(k)).length >= Math.min(2, keys.length); };
      const flow = [{ at: it.createdAt, 곳: '이슈', 글: '이슈 등록' }];
      if (it.closedAt) flow.push({ at: it.closedAt, 곳: '이슈', 글: '이슈 닫힘' });
      for (const f of ctx.feeds.list({ limit: 200 }).filter((x) => hit(`${x.title} ${x.text}`)).slice(0, 10)) flow.push({ at: f.meta?.date || f.createdAt, 곳: '자료', 글: ctx.quote(f.title, `${f.title}\n${String(f.text).slice(0, 150)}`) });
      for (const t of ctx.todos.list({}).filter((x) => hit(x.title))) flow.push({ at: t.createdAt, 곳: '할 일', 글: `${t.title}${t.status === 'done' ? ' (끝냄)' : ''}` });
      flow.sort((a, b) => new Date(a.at) - new Date(b.at));
      const more = found.length > 1 ? ` 비슷한 이슈가 ${found.length - 1}개 더 있어.` : '';
      return { ok: true, verified: true, summary: `"${it.title}" 흐름 ${flow.length}개를 모았어.${more}`,
        data: { 이슈: { 제목: it.title, 고객: it.customer, 상태: it.status, 요약: it.summary, 다음: it.nextAction }, 흐름: flow.map(({ at, ...x }) => ({ 때: ctx.days.label(at), ...x })) } };
    }
  }]
};
