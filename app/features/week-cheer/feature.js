'use strict';
module.exports = {
  id: 'week-cheer', label: '이번 주 잘한 것', on: true, needs: ['todo'],
  about: '금요일 오후에 이번 주에 끝낸 일을 짚어 주고 응원해 줘.',
  rules: [{
    id: 'friday', when: { at: '17:20', days: [5] },
    async run(ctx) {
      const monday = ctx.days.add(-4);
      const took = (t) => ctx.days.until(t.doneAt) - ctx.days.until(t.createdAt);
      const done = ctx.todos.list({ status: 'done' }).filter((t) => t.doneAt && ctx.days.key(t.doneAt) >= monday);
      if (done.length < 2) return null;
      const items = done.sort((a, b) => took(b) - took(a)).slice(0, 3).map((t) => ({ text: t.title, sub: took(t) > 0 ? `${took(t)}일 만에` : '그날 바로', tone: 'good' }));
      return { text: ctx.speak('이번 주에 {n}개나 끝냈어. 수고했어!|이번 주에 {n}개나 끝내셨어요. 수고하셨어요!', { n: done.length }), card: { title: '이번 주 잘한 것', items, note: ctx.speak('나만 보는 카드야.|나만 보는 카드예요.') } };
    }
  }]
};
