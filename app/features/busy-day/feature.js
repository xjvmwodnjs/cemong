'use strict';
const HOUR = 3600000;
const dueOn = (ctx, day) => ctx.todos.list({ status: 'open' }).filter((t) => t.due && ctx.days.key(t.due) === day);
const cardOf = (ctx, day, todos) => ({ title: ctx.days.label(day), items: todos.slice(0, 8).map((t) => ({ text: t.title, sub: ctx.days.time(t.due), buttons: [{ id: 'later', label: '하루 뒤로', value: t.id }] })) });
module.exports = {
  id: 'busy-day', label: '벅찬 날 미리 알기', on: true, needs: ['todo'],
  about: '다음 날 회의와 기한이 몰려 있으면 전날 미리 알려줘.',
  rules: [{
    id: 'eve', when: { at: '16:30', days: 'weekday' },
    async run(ctx) {
      const day = ctx.days.add(ctx.days.weekday() === 5 ? 3 : 1);
      const lengths = ctx.events({ from: new Date(`${day}T00:00`).toISOString(), to: new Date(`${day}T23:59:59`).toISOString() })
        .filter((e) => ctx.days.key(e.start) === day).map((e) => (e.end ? new Date(e.end) - new Date(e.start) : HOUR)).filter((n) => n <= 8 * HOUR);
      const hours = Math.round(lengths.reduce((a, b) => a + b, 0) / HOUR * 10) / 10;
      const todos = dueOn(ctx, day);
      if (hours < 5 && todos.length < 4) return null;
      const parts = [hours ? `회의 ${hours}시간` : '', todos.length ? `기한인 일 ${todos.length}개` : ''].filter(Boolean).join(', ');
      return { text: ctx.speak('{d}은 좀 바쁘겠어. {p}가 있어.|{d}은 좀 바쁘시겠어요. {p}가 있어요.', { d: ctx.days.label(day), p: parts }), card: cardOf(ctx, day, todos) };
    }
  }],
  actions: {
    async later(ctx, value) {
      const t = ctx.todos.get(value);
      if (!t || t.status !== 'open' || !t.due) return { text: ctx.speak('그 할 일은 이미 끝났거나 없어.|그 할 일은 이미 끝났거나 없어요.') };
      const was = new Date(t.due);
      const day = ctx.days.key(was);
      const next = new Date(was);
      do next.setDate(next.getDate() + 1); while ([0, 6].includes(next.getDay()));
      ctx.todos.update(t.id, { due: next.toISOString() });
      return { text: ctx.speak('{d}로 옮겼어.|{d}로 옮겼어요.', { d: ctx.days.label(next) }), card: cardOf(ctx, day, dueOn(ctx, day)) };
    }
  }
};
