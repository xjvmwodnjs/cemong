'use strict';
// 남은 일을 머리에 이고 퇴근하지 않게 한다.

// 기한을 오늘 기준 다음 근무일(금요일이면 월요일)의 원래 시각으로 옮긴다.
function nextWorkdayAt(ctx, due) {
  const at = due ? new Date(due) : ctx.now();
  const today = ctx.now();
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  do { day.setDate(day.getDate() + 1); } while (day.getDay() === 0 || day.getDay() === 6);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), at.getHours(), at.getMinutes()).toISOString();
}

// 지금 그려야 할 하루 마무리 카드. 17시 전이거나 보여 줄 것이 없으면 null.
function build(ctx) {
  if (ctx.now().getHours() < 17) return null;
  const today = ctx.days.today();
  const all = ctx.todos.list();
  const doneToday = all.filter((t) => t.status === 'done' && t.doneAt && ctx.days.key(t.doneAt) === today).length;
  // 기한이 없는 할 일은 남은 일에 넣지 않는다. 남은 일은 마감이 오늘이거나 지난 것만.
  const left = all.filter((t) => t.status === 'open' && t.due && ctx.days.key(t.due) <= today)
    .sort((a, b) => String(a.due).localeCompare(String(b.due)));
  if (!doneToday && !left.length) return null;
  const card = {
    title: '하루 마무리',
    text: doneToday
      ? ctx.speak('오늘 {n}개를 끝냈어. 고생 많았어!|오늘 {n}개를 끝내셨어요. 고생 많으셨어요!', { n: doneToday })
      : ctx.speak('남은 일은 마음 편하게 다음 날로 넘겨도 돼.|남은 일은 마음 편하게 다음 날로 넘기셔도 돼요.')
  };
  if (left.length) {
    card.items = left.map((t) => {
      const d = ctx.days.until(t.due) ?? 0;
      return {
        text: t.title,
        sub: `마감 ${ctx.days.label(t.due)} · ${d < 0 ? `${-d}일 지남` : '오늘까지'}`,
        tone: d < 0 ? 'warn' : '',
        buttons: [{ id: 'tomorrow', label: '내일로', value: t.id }, { id: 'done', label: '다 했어', value: t.id }]
      };
    });
    if (left.length >= 2) card.buttons = [{ id: 'allTomorrow', label: '모두 내일로' }];
  }
  return card;
}

module.exports = {
  id: 'wrapup', label: '하루 마무리', on: true, needs: ['todo'],
  about: '퇴근 무렵 오늘 끝낸 일과 남은 일을 보여주고, 남은 일을 내일로 넘겨 줘.',
  cards: [
    {
      id: 'wrapup', order: 5,
      build(ctx) {
        // 17시부터만. 오늘 끝낸 할 일 수를 text에 다정하게, 오늘까지이거나 지난 열린 할 일을 items로. 항목 버튼 내일로(tomorrow)와 다 했어(done). 두 개 이상이면 카드 버튼 모두 내일로(allTomorrow). 끝낸 것도 남은 것도 없으면 null.
        return build(ctx);
      }
    }
  ],
  actions: {
    async tomorrow(ctx, value) {
      // 기한을 다음 근무일(금요일이면 월요일) 같은 시각으로 옮기고, 새 목록을 card로(없으면 text).
      const t = ctx.todos.get(String(value));
      if (!t) return { text: ctx.speak('그 일은 이미 없어.|그 일은 이미 없어요.') };
      ctx.todos.update(t.id, { due: nextWorkdayAt(ctx, t.due) });
      const card = build(ctx);
      return card
        ? { text: ctx.speak('다음 근무일로 넘겼어.|다음 근무일로 넘겼어요.'), card }
        : { text: ctx.speak('다음 근무일로 넘겼어. 푹 쉬어!|다음 근무일로 넘겼어요. 푹 쉬세요!') };
    },
    async done(ctx, value) {
      // 끝냄으로 바꾸고 칭찬 한마디와 새 목록.
      const t = ctx.todos.get(String(value));
      if (!t) return { text: ctx.speak('그 일은 이미 없어.|그 일은 이미 없어요.') };
      ctx.todos.done(t.id);
      const card = build(ctx);
      return { text: ctx.speak('잘했어! 수고 많았어.|잘하셨어요! 수고 많으셨어요.'), ...(card ? { card } : {}) };
    },
    async allTomorrow(ctx, value) {
      // 남은 것을 모두 다음 근무일로 옮긴다.
      const today = ctx.days.today();
      const left = ctx.todos.list({ status: 'open' }).filter((t) => t.due && ctx.days.key(t.due) <= today);
      if (!left.length) return { text: ctx.speak('넘길 일이 없어.|넘기실 일이 없어요.') };
      for (const t of left) ctx.todos.update(t.id, { due: nextWorkdayAt(ctx, t.due) });
      const card = build(ctx);
      const bye = ctx.speak('모두 다음 근무일로 넘겼어. 푹 쉬어!|모두 다음 근무일로 넘겼어요. 푹 쉬세요!');
      return card ? { text: bye, card } : { text: bye };
    }
  }
};
