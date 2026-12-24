'use strict';
const AWAY = /휴가|연차|반차|출장/;
module.exports = {
  id: 'away', label: '자리 비움 메모', on: true, needs: ['todo'],
  about: '휴가나 출장 전날, 부재 안내와 넘길 일을 챙기게 도와줘.',
  tools: [{
    name: 'away_material', label: '자리 비움 자료 모으기', risk: 'read',
    description: '자리를 비우는 동안 챙겨야 할 것을 모은다("내일부터 휴가야, 부재 메모 써 줘", "출장 가는 동안 넘길 일 정리해 줘"). 이 자료로 부재 안내문과 넘길 목록을 쓴다.',
    parameters: { type: 'object', required: ['from', 'to'], properties: { from: { type: 'string', description: '첫날 YYYY-MM-DD' }, to: { type: 'string', description: '마지막 날 YYYY-MM-DD' } } },
    async run(args, ctx) {
      const from = ctx.days.key(args.from);
      const to = ctx.days.key(args.to);
      if (!from || !to || to < from) return { ok: false, verified: false, summary: '첫날과 마지막 날을 2026-01-05처럼 적어 다시 불러줘.' };
      const row = (title, date) => ({ 제목: title, 날짜: date ? ctx.days.label(date) : '' });
      const todos = ctx.todos.list({ status: 'open' }).filter((t) => t.due && ctx.days.key(t.due) <= to).slice(0, 20).map((t) => row(t.title, t.due));
      const issues = (await ctx.team.issues({})).filter((i) => i.authorId === ctx.me && i.status !== 'closed').slice(0, 20).map((i) => row(i.title, i.due));
      const events = ctx.events({ from: new Date(`${from}T00:00`).toISOString(), to: new Date(`${to}T23:59:59`).toISOString() }).slice(0, 20).map((e) => row(e.title, e.start));
      return { ok: true, verified: true, summary: `할 일 ${todos.length}개, 이슈 ${issues.length}개, 일정 ${events.length}개를 모았어.`,
        data: { 기간: `${ctx.days.label(from)}~${ctx.days.label(to)}`, 할일: todos, 이슈: issues, 일정: events, 쓰는법: '부재 안내문은 존댓말로 쓰고, 대신 볼 사람과 연락처는 [이름], [연락처]처럼 비워 둔다.' } };
    }
  }],
  rules: [{
    id: 'eve', when: { at: '16:00', days: 'weekday' },
    async run(ctx) {
      const last = ctx.days.add(ctx.days.weekday() === 5 ? 3 : 1);
      const first = ctx.days.add(1);
      const told = ctx.box('told');
      const ev = ctx.events({ from: new Date(`${first}T00:00`).toISOString(), to: new Date(`${last}T23:59:59`).toISOString() })
        .find((e) => AWAY.test(e.title) && ctx.days.key(e.start) >= first && !told.get(e.id));
      if (!ev) return null;
      told.put({ id: ev.id });
      const a = ctx.days.key(ev.start);
      const b = ctx.days.key(ev.end || ev.start);
      const buttons = [{ label: '메모 만들기', ask: `${a}부터 ${b}까지 자리를 비워. 부재 안내문과 넘길 일을 정리해 줘.` }, { id: 'dismiss', label: '괜찮아' }];
      return { text: ctx.speak('{d}에 "{t}" 있지? 부재 메모 같이 만들까?|{d}에 "{t}" 있으시죠? 부재 메모 같이 만들까요?', { d: ctx.days.label(a), t: ev.title }), buttons };
    }
  }]
};
