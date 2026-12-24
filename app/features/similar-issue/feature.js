'use strict';
// 다른 사람이 이미 풀어 본 문제를 모르고 처음부터 다시 푼다.
const { findSimilar } = require('./similar');

const STATUS = { open: '진행 중', waiting: '기다리는 중', closed: '완료' };

module.exports = {
  id: 'similar-issue', label: '비슷한 이슈 알림', on: true, needs: ['team'],
  about: '이슈를 공유하면 팀에 비슷한 이슈가 있었는지 찾아서 알려줘.',
  rules: [
    {
      id: 'shared', when: { event: 'issue_shared' },
      async run(ctx, payload) {
        const current = payload?.issue;
        if (!current) return null;
        const issues = await ctx.team.issues({});
        const matches = findSimilar(current, issues, 3);
        if (!matches.length) return null;
        const text = ctx.speak('비슷한 지난 이슈가 {n}건 있어.|비슷한 지난 이슈가 {n}건 있어요.', { n: matches.length });
        return {
          text,
          card: {
            title: '비슷한 지난 이슈',
            text,
            items: matches.map((it) => ({
              text: it.title,
              sub: [it.customer, STATUS[it.status] || it.status, it.authorName].filter(Boolean).join(' · '),
              tone: it.status === 'closed' ? 'good' : '',
              buttons: [{
                label: '물어보기',
                ask: `팀 이슈 "${it.title}"(id: ${it.id})을 요약하고 어떻게 풀었는지 알려 줘.`
              }]
            }))
          }
        };
      }
    }
  ]
};
