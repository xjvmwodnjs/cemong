'use strict';
// 자리를 비웠다 오면 어디까지 했는지, 그동안 무엇이 왔는지 떠올리는 데 시간이 든다.
// 상자 ctx.box('mark'): { id: 'now', text } 마지막으로 남긴 메모
const KIND = { mail: '메일', chat: '메신저', text: '글' };

// 비운 시간(from~now) 동안 새로 들어온 자료와 기한이 지난 할 일을 모은다.
function collect(ctx, from, now) {
  const inWindow = (iso) => { const at = +new Date(iso); return at >= +from && at <= +now; };
  const feeds = ctx.feeds.list({ limit: 100, brief: true }).filter((f) => inWindow(f.createdAt));
  const todos = ctx.todos.list({ status: 'open' }).filter((t) => t.due && inWindow(t.due));
  const items = [
    ...feeds.map((f) => ({ text: f.title || '제목 없는 자료', sub: `${ctx.days.time(f.createdAt)}에 온 ${KIND[f.kind] || '글'}` })),
    ...todos.map((t) => ({ text: t.title, sub: `기한 ${ctx.days.time(t.due)} · 지났어`, tone: 'warn' }))
  ];
  return { feeds: feeds.length, todos: todos.length, items };
}

module.exports = {
  id: 'comeback', label: '돌아왔을 때', on: true, needs: [],
  about: '자리를 비웠다 돌아오면 하던 일과 그동안 온 것을 알려줘. 나가기 전에 "여기까지 했어: …"라고 말해 둬.',
  tools: [
    {
      name: 'mark_here', label: '여기까지 표시', risk: 'personal', confirmAfterReading: true,
      description: '사용자가 자리를 비우거나 일을 바꾸기 전에 어디까지 했는지 남긴다("여기까지 했어: 3장 표 고치는 중", "잠깐 회의 다녀올게, 견적서 보던 중").',
      parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string', description: '어디까지 했고 다음에 무엇을 할지 한 줄' } } },
      async run(args, ctx) {
        // 상자 mark에 { id: 'now', text }로 적는다(새로 적으면 바뀐다).
        const box = ctx.box('mark');
        box.put({ id: 'now', text: String(args.text).slice(0, 300) });
        return { ok: true, verified: Boolean(box.get('now')), summary: `여기까지 표시해 뒀어: "${String(args.text).slice(0, 60)}". 돌아오면 알려 줄게.` };
      }
    }
  ],
  rules: [
    {
      id: 'back', when: { event: 'came_back' },
      async run(ctx, payload) {
        // 비운 시간은 payload.minutes만 쓴다. 5분 미만이거나 모르면 null.
        const minutes = typeof payload.minutes === 'number' ? payload.minutes : null;
        if (minutes === null || minutes < 5) return null;
        const now = ctx.now();
        const mark = ctx.box('mark').get('now');
        const fresh = mark && +now - +new Date(mark.updatedAt) < 12 * 3600000;
        const came = minutes >= 60 ? collect(ctx, new Date(+now - minutes * 60000), now) : { feeds: 0, todos: 0, items: [] };
        // 메모가 있고 12시간 안에 적은 것이면 "아까 …" 하고 알려준다. 온 것도 있으면 card에 함께 넣는다.
        if (fresh) {
          const say = ctx.speak('아까 "{memo}"까지 했어. 여기서 이어서 하면 돼.|아까 "{memo}"까지 하셨어요. 여기서 이어서 하시면 돼요.', { memo: mark.text });
          const buttons = [
            { id: 'clear', label: '알겠어' },
            { ask: `아까 하던 "${mark.text}" 일을 이어서 도와 줘`, label: '이어서 할래' }
          ];
          const card = { title: '돌아왔어', text: say, buttons, ...(came.items.length ? { items: came.items } : {}) };
          return { text: say, buttons, card };
        }
        // 메모가 없고 60분 이상 비웠으면 그동안 온 것을 센다. 하나도 없으면 null.
        if (minutes >= 60 && came.items.length) {
          const say = came.feeds && came.todos
            ? ctx.speak('자리 비운 동안 자료 {f}건이 새로 왔고, 기한이 지난 할 일이 {t}건 있어.|자리 비우신 동안 자료 {f}건이 새로 왔고, 기한이 지난 할 일이 {t}건 있어요.', { f: came.feeds, t: came.todos })
            : came.feeds
              ? ctx.speak('자리 비운 동안 자료 {f}건이 새로 왔어.|자리 비우신 동안 자료 {f}건이 새로 왔어요.', { f: came.feeds })
              : ctx.speak('자리 비운 동안 기한이 지난 할 일이 {t}건 있어.|자리 비우신 동안 기한이 지난 할 일이 {t}건 있어요.', { t: came.todos });
          const buttons = [{ ask: '자리 비운 동안 새로 온 것과 기한이 지난 할 일을 순서대로 정리해 줘', label: '정리해 줘' }];
          return { text: say, buttons, card: { title: '자리 비운 동안', text: say, items: came.items, buttons } };
        }
        return null;
      }
    }
  ],
  actions: {
    async clear(ctx, value) {
      // 메모를 지운다.
      ctx.box('mark').remove('now');
      return { text: ctx.speak('알겠어. 다음에 또 남겨 줘.|알겠어요. 다음에 또 남겨 주세요.') };
    }
  }
};
