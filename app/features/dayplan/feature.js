'use strict';
// 할 일이 열 개면 무엇부터 할지 정하는 데 힘을 다 쓴다.
// 상자 ctx.box('plan'): { id: 날짜, slots: [{ time: 'HH:MM', todo: 할일id, title }] }
const { planDay } = require('./slots');

function buildPlanCard(saved, ctx) {
  if (!saved || !Array.isArray(saved.slots) || !saved.slots.length) return null;
  const rows = [];
  for (const slot of saved.slots) {
    const todo = ctx.todos.get(slot.todo);
    if (!todo) continue;
    rows.push({
      time: slot.time,
      title: todo.title || slot.title,
      done: todo.status === 'done',
      customer: todo.customer || ''
    });
  }
  if (!rows.length) return null;
  rows.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  const card = {
    title: '오늘 계획',
    text: ctx.speak('일정 사이 빈 시간에 {n}개를 놓아 봤어.|일정 사이 빈 시간에 {n}개를 놓아 봤어요.', { n: rows.length }),
    items: rows.map((r) => ({
      text: `${r.time} ${r.title}`,
      sub: r.done ? '완료' : r.customer,
      tone: r.done ? 'good' : ''
    })),
    buttons: [
      { id: 'remind', label: ctx.speak('이 시각에 알려줘|이 시각에 알려주세요') },
      { id: 'make', label: '다시 짜기' }
    ]
  };
  if (saved.leftover > 0) {
    card.note = ctx.speak('오늘 빈 시간이 모자라 {n}개는 못 넣었어.|오늘 빈 시간이 모자라 {n}개는 못 넣었어요.', { n: saved.leftover });
  }
  return card;
}

module.exports = {
  id: 'dayplan', label: '오늘 계획', on: true, needs: ['todo'],
  about: '일정 사이 빈 시간에 할 일을 놓아 오늘 순서를 제안해 줘.',
  cards: [
    {
      id: 'plan', order: 12,
      build(ctx) {
        const today = ctx.days.today();
        const saved = ctx.box('plan').get(today);
        const existing = buildPlanCard(saved, ctx);
        if (existing) return existing;
        const hour = ctx.now().getHours();
        if (hour < 7 || hour >= 15) return null;
        const open = ctx.todos.list({ status: 'open' });
        const urgent = open.filter((t) => {
          const k = t.due ? ctx.days.key(t.due) : '';
          return Boolean(k && k <= today);
        });
        if (urgent.length < 3) return null;
        return {
          title: '오늘 계획',
          text: ctx.speak('오늘 챙길 할 일이 {n}개 있어. 빈 시간에 맞춰 순서를 짜 볼까?|오늘 챙길 할 일이 {n}개 있어요. 빈 시간에 맞춰 순서를 짜 볼까요?', { n: urgent.length }),
          buttons: [{ id: 'make', label: ctx.speak('짜 줘|짜 주세요') }]
        };
      }
    }
  ],
  actions: {
    async make(ctx) {
      const today = ctx.days.today();
      const open = ctx.todos.list({ status: 'open' });
      if (!open.length) {
        return { text: ctx.speak('지금 열린 할 일이 없어.|지금 열린 할 일이 없어요.') };
      }
      const events = ctx.events({
        from: new Date(`${today}T00:00:00`).toISOString(),
        to: new Date(`${today}T23:59:59`).toISOString()
      });
      const result = planDay({
        now: ctx.now(),
        todayKey: today,
        keyOf: (d) => ctx.days.key(d),
        todos: open,
        events,
        limit: 6
      });
      if (!result.slots.length) {
        return { text: ctx.speak('오늘 18시까지 넣을 빈 시간이 없어.|오늘 18시까지 넣을 빈 시간이 없어요.') };
      }
      const saved = ctx.box('plan').put({ id: today, slots: result.slots, leftover: result.leftover });
      return {
        text: ctx.speak('오늘 계획을 짜 뒀어.|오늘 계획을 짜 뒀어요.'),
        card: buildPlanCard(saved, ctx)
      };
    },
    async remind(ctx) {
      const today = ctx.days.today();
      const saved = ctx.box('plan').get(today);
      if (!saved || !Array.isArray(saved.slots) || !saved.slots.length) {
        return { text: ctx.speak('먼저 오늘 계획을 짜 줘.|먼저 오늘 계획을 짜 주세요.') };
      }
      let count = 0;
      for (const slot of saved.slots) {
        const todo = ctx.todos.get(slot.todo);
        if (!todo || todo.status !== 'open') continue;
        const due = new Date(`${today}T${slot.time}:00`).toISOString();
        ctx.todos.update(todo.id, { due });
        count += 1;
      }
      if (!count) {
        return { text: ctx.speak('바꿀 열린 할 일이 없어.|바꿀 열린 할 일이 없어요.') };
      }
      return {
        text: ctx.speak('할 일 {n}개의 알림 시각을 맞춰 뒀어.|할 일 {n}개의 알림 시각을 맞춰 뒀어요.', { n: count })
      };
    }
  }
};
