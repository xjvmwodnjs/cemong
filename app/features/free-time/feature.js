'use strict';
const HOUR = 3600000;
module.exports = {
  id: 'free-time', label: '비는 시간 찾기', on: true, needs: ['feed'],
  about: '일정이 연결되어 있으면 회의 사이 비는 시간을 찾아줘.',
  tools: [{
    name: 'free_time', label: '비는 시간 찾기', risk: 'read',
    description: '하루 업무 시간 안에서 일정이 없는 때를 찾는다("내일 오후에 한 시간 비는 데 있어?", "집중할 시간 찾아줘"). 일정 목록만 필요하면 schedule_list를 쓴다.',
    parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD. 비우면 오늘' }, minutes: { type: 'integer', description: '적어도 몇 분 비어야 하는지. 비우면 60' } } },
    async run(args, ctx) {
      const day = args.date ? ctx.days.key(args.date) : ctx.days.today();
      if (!day) return { ok: false, verified: false, summary: '날짜는 2026-01-05처럼 적어 다시 불러줘.' };
      const min = args.minutes > 0 ? args.minutes : 60;
      const at = (t) => new Date(`${day}T${t}`).getTime();
      const events = ctx.events({ from: new Date(`${day}T00:00`).toISOString(), to: new Date(`${day}T23:59:59`).toISOString() });
      if (!events.length) return { ok: true, verified: true, summary: '그날은 가져온 일정이 없어. 정말 비었는지, 일정 연결이 꺼진 것인지는 몰라.' };
      const busy = events.map((e) => { const s = new Date(e.start).getTime(); return [s, e.end ? new Date(e.end).getTime() : s + HOUR]; });
      busy.push([at('12:00'), at('13:00')]);
      busy.sort((a, b) => a[0] - b[0]);
      let from = at('09:00');
      if (day === ctx.days.today()) from = Math.max(from, ctx.now().getTime());
      const end = at('18:00');
      const free = [];
      for (const [s, e] of [...busy, [end, end]]) {
        const to = Math.min(s, end);
        const minutes = Math.floor((to - from) / 60000);
        if (minutes >= min) free.push({ 시작: ctx.days.time(new Date(from)), 끝: ctx.days.time(new Date(to)), 분: minutes });
        from = Math.max(from, e);
      }
      return { ok: true, verified: true, summary: `${ctx.days.label(day)}에 ${min}분 넘게 비는 때가 ${free.length}번 있어. 내 일정만 본 거야.`, data: free };
    }
  }]
};
