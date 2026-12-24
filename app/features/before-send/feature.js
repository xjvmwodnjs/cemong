'use strict';
// 다른 고객 이름이 섞이거나 첨부를 빠뜨린 메일은 되돌릴 수 없다.
const { runChecks } = require('./checks');

module.exports = {
  id: 'before-send', label: '보내기 전 점검', on: true, needs: [],
  about: '메일을 보내기 전에 다른 고객 이름, 빠진 첨부, 빈칸, 지난 날짜가 있는지 봐 줘.',
  tools: [
    {
      name: 'draft_check', label: '보내기 전 점검', risk: 'read',
      description: '고객이나 다른 팀에 보낼 글을 보내기 전에 살핀다("이거 보내도 돼?", "보내기 전에 봐 줘"). 고객에게 보낼 초안을 써 준 뒤에도 스스로 한 번 부른다.',
      parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string', description: '보낼 글 전체' }, customer: { type: 'string', description: '받는 고객 이름' } } },
      async run(args, ctx) {
        const text = String((args && args.text) || '');
        if (!text.trim()) {
          return { ok: false, verified: false, summary: '점검할 글이 비어 있어. 보낼 글을 넣어 다시 불러줘.' };
        }
        const customer = String((args && args.customer) || '').trim();

        const openTodos = ctx.todos.list({ status: 'open' }) || [];
        const doneTodos = ctx.todos.list({ status: 'done' }) || [];
        const issues = (await ctx.team.issues({})) || [];
        const knownCustomers = [
          ...openTodos.map((t) => t.customer),
          ...doneTodos.map((t) => t.customer),
          ...issues.map((i) => i.customer)
        ].filter(Boolean);

        const todayKey = ctx.days.today();
        const todayLabel = ctx.days.label(todayKey);
        const findings = runChecks({
          text,
          customer,
          knownCustomers,
          todayKey,
          todayLabel
        });

        if (!findings.length) {
          return {
            ok: true,
            verified: true,
            summary: '걸리는 것이 없어. 그래도 받는 사람은 직접 확인할 것.',
            data: []
          };
        }
        return {
          ok: true,
          verified: true,
          summary: `보내기 전에 확인할 것 ${findings.length}가지를 찾았어.`,
          data: findings
        };
      }
    }
  ]
};
