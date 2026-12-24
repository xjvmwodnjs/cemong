'use strict';
module.exports = {
  id: 'issue-close', label: '닫기 전 확인', on: true, needs: ['team'],
  about: '이슈를 닫기 전에 적어 둘 것이 빠졌는지 봐 줘.',
  tools: [{
    name: 'issue_ready', label: '닫기 전 확인', risk: 'read',
    description: '이슈를 닫아도 되는지, 기록에서 빠진 것이 있는지 본다("재부팅 이슈 닫아도 돼?", "이거 마무리해도 될까?").',
    parameters: { type: 'object', required: ['issue'], properties: { issue: { type: 'string', description: '이슈 제목의 낱말이나 번호' } } },
    async run(args, ctx) {
      const q = args.issue.trim();
      const all = q ? (await ctx.team.issues({})).filter((i) => i.id === q || i.title.toLowerCase().includes(q.toLowerCase())) : [];
      if (!all.length) return { ok: false, verified: false, summary: '맞는 이슈가 없어. 제목에 있는 낱말을 다시 알려줘.' };
      const open = all.filter((i) => i.status !== 'closed').sort((a, b) => (b.id === q) - (a.id === q) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
      if (!open.length) return { ok: true, verified: true, summary: `"${all[0].title}"은 이미 닫힌 이슈야.` };
      const it = open[0];
      const both = `${it.summary || ''} ${it.nextAction || ''}`;
      const checks = [['요약', (it.summary || '').trim().length >= 20], ['원인', both.includes('원인')], ['고객 답변', /회신|답변/.test(both)], ['남은 일 없음', !(it.nextAction || '').trim()]];
      const miss = checks.filter(([, ok]) => !ok).map(([n]) => n);
      const more = open.length > 1 ? ` 비슷한 이슈가 ${open.length - 1}개 더 있어.` : '';
      return { ok: true, verified: true, summary: `"${it.title}": ${miss.length ? `빠진 것 ${miss.length}개(${miss.join(', ')})` : '닫아도 돼 보여'}. 글자로만 본 거라 한 번 더 확인해 줘.${more}`,
        data: { 제목: it.title, 빠진것: miss, 있는것: checks.filter(([, ok]) => ok).map(([n]) => n) } };
    }
  }]
};
