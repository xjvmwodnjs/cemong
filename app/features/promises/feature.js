'use strict';
// 메일에 "금요일까지 드리겠습니다"라고 쓰고 잊는 것이 가장 아프다.
// 상자 ctx.box('items'): { id, feedId, text(문장), due(YYYY-MM-DD) }
const { extractPromises } = require('./promise');

function buildCard(items, ctx) {
  return {
    title: '내 약속 챙기기',
    text: ctx.speak('할 일로 챙겨 둘 약속이 {n}건 있어.|할 일로 챙겨 둘 약속이 {n}건 있어요.', { n: items.length }),
    items: items.map((it) => ({
      text: it.text,
      sub: it.due ? `${ctx.days.label(it.due)}까지` : '기한 미정',
      buttons: [
        { id: 'add', label: '넣기', value: it.id },
        { id: 'skip', label: ctx.speak('아니야|아니에요'), value: it.id }
      ]
    }))
  };
}

module.exports = {
  id: 'promises', label: '내 약속 챙기기', on: true, needs: ['feed','todo'],
  about: '내가 쓴 메일에서 "금요일까지 드리겠습니다" 같은 약속을 찾아 할 일로 넣을지 물어봐 줘.',
  rules: [
    {
      id: 'found', when: { event: 'feed_added' },
      async run(ctx, payload) {
        const feed = payload?.feed;
        if (!feed || !feed.text) return null;
        // 남이 보낸 메일의 "드리겠습니다"는 내 약속이 아니다.
        const from = String(feed.meta?.from || '');
        if (from && !(ctx.name && from.includes(ctx.name))) return null;
        const found = extractPromises(feed.text, ctx, 3);
        if (!found.length) return null;
        const box = ctx.box('items');
        for (const p of found) {
          box.put({ feedId: feed.id || '', text: p.text, due: p.due });
        }
        const all = box.list();
        const text = ctx.speak('글에서 약속 {n}건을 찾았어. 할 일에 넣을까?|글에서 약속 {n}건을 찾았어요. 할 일에 넣을까요?', { n: found.length });
        return { text, card: buildCard(all, ctx) };
      }
    }
  ],
  actions: {
    async add(ctx, value) {
      const box = ctx.box('items');
      const item = box.get(value);
      if (!item) return { text: ctx.speak('이미 정리한 약속이야.|이미 정리한 약속이에요.') };
      const title = item.text.slice(0, 60);
      const due = item.due ? new Date(`${item.due}T09:00:00`).toISOString() : null;
      ctx.todos.add({ title, due, feedId: item.feedId || undefined });
      box.remove(item.id);
      const rest = box.list();
      const msg = ctx.speak('할 일에 넣어 뒀어.|할 일에 넣어 뒀어요.');
      return rest.length ? { text: msg, card: buildCard(rest, ctx) } : { text: msg };
    },
    async skip(ctx, value) {
      const box = ctx.box('items');
      const item = box.get(value);
      if (!item) return { text: ctx.speak('이미 정리한 약속이야.|이미 정리한 약속이에요.') };
      box.remove(item.id);
      const rest = box.list();
      const msg = ctx.speak('알겠어, 넘겨 둘게.|알겠어요, 넘겨 둘게요.');
      return rest.length ? { text: msg, card: buildCard(rest, ctx) } : { text: msg };
    }
  }
};
