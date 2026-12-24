'use strict';
const gone = (ctx) => ({ text: ctx.speak('그 할 일은 이미 끝났거나 없어.|그 할 일은 이미 끝났거나 없어요.') });
module.exports = {
  id: 'small-step', label: '작은 첫걸음', on: true, needs: ['todo'],
  about: '오래 남아 있는 할 일을 작은 첫걸음으로 나눠 줘.',
  rules: [{
    id: 'old', when: { at: '11:00', days: 'weekday' },
    async run(ctx) {
      const now = ctx.now().getTime();
      const offered = ctx.box('offered');
      const [t] = ctx.todos.list({ status: 'open' }).filter((x) => now - new Date(x.createdAt) > 14 * 86400000 && !offered.get(x.id) && !(x.due && new Date(x.due).getTime() > now))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (!t) return null;
      offered.put({ id: t.id });
      return { text: ctx.speak('"{t}", 작게 나눠서 시작해 볼까?|"{t}", 작게 나눠서 시작해 볼까요?', { t: t.title }), buttons: [{ id: 'split', label: '나눠 보기', value: t.id }, { id: 'dismiss', label: '괜찮아' }] };
    }
  }],
  actions: {
    async split(ctx, value) {
      const t = ctx.todos.get(value);
      if (!t || t.status !== 'open') return gone(ctx);
      const r = await ctx.ai.json({ ask: '이 할 일을 시작하기 쉬운 걸음 세 개까지로 나눠 줘. 첫 걸음은 10분 안에 끝낼 수 있는 것으로 한다.', materials: [{ title: t.title, text: t.note || t.title }],
        schema: { type: 'object', required: ['steps'], properties: { steps: { type: 'array', items: { type: 'string' } } } } });
      if (!r.ok) return { text: r.error };
      const list = r.value.steps.map((s) => s.trim()).filter(Boolean).slice(0, 3);
      if (!list.length) return { text: ctx.speak('이번에는 나누지 못했어. 조금 뒤에 다시 해볼까?|이번에는 나누지 못했어요. 조금 뒤에 다시 해볼까요?') };
      ctx.box('steps').put({ id: t.id, list, added: false });
      return { text: '', card: { title: t.title, items: list, buttons: [{ id: 'add', label: '첫걸음만 넣기', value: t.id }] } };
    },
    async add(ctx, value) {
      const s = ctx.box('steps').get(value);
      if (!s) return gone(ctx);
      if (s.added) return { text: ctx.speak('이미 넣었어.|이미 넣었어요.') };
      ctx.todos.add({ title: s.list[0], note: ctx.todos.get(value)?.title || '' });
      ctx.box('steps').put({ id: value, added: true });
      return { text: ctx.speak('"{t}" 넣었어!|"{t}" 넣었어요!', { t: s.list[0] }) };
    }
  }
};
