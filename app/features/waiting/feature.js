'use strict';
// 내가 할 일보다 남의 답을 기다리는 일이 더 잘 잊힌다.
// 상자 ctx.box('items'): { id, title, who, until(YYYY-MM-DD), told(알려준 날) }

// 기다리는 일을 until이 가까운 순으로. 말풍선 알림과 오늘 화면이 같은 카드를 쓴다.
function listOf(ctx) {
  return ctx.box('items').list().filter((x) => x.until).sort((a, b) => a.until.localeCompare(b.until));
}
function shape(ctx, x) {
  const left = ctx.days.until(x.until) ?? 0;
  return {
    text: x.title,
    sub: `${x.who} · ${left < 0 ? `${-left}일 지남` : left === 0 ? '오늘까지' : `${left}일 남음`}`,
    tone: left < 0 ? 'warn' : '',
    buttons: [
      { id: 'came', label: '왔어', value: x.id },
      { id: 'more', label: '3일 더', value: x.id },
      { id: 'nudge', label: '재촉 초안', value: x.id }
    ]
  };
}
const listCard = (ctx) => {
  const all = listOf(ctx);
  return all.length ? { title: '답 기다리는 일', items: all.map((x) => shape(ctx, x)) } : null;
};
// 사람 이름은 저장되지 않아 "[이름] 책임"으로 남는다. 그럴 때는 누구 대신 제목으로 맞춰 본다.
const whoOf = (x) => (/\[이름/.test(x.who || '') ? '' : String(x.who || '').trim());
const matches = (x, feed, hay) => (whoOf(x).length >= 2 ? hay.includes(whoOf(x)) : /\[이름/.test(x.who || '') && x.title.length >= 4 && String(feed.title || '').includes(x.title));
const gone = (ctx) => ({ text: ctx.speak('그 일은 이미 정리했어.|그 일은 이미 정리했어요.') });

module.exports = {
  id: 'waiting', label: '답 기다리는 일', on: true, needs: ['feed'],
  about: '남의 답을 기다리는 일을 적어 두고, 늦어지거나 답이 온 것 같으면 알려줘.',
  tools: [
    {
      name: 'waiting_add', label: '기다리는 일 적기', risk: 'personal', confirmAfterReading: true,
      description: '다른 사람의 답이나 자료를 기다리는 일을 적어 둔다("고객A한테 메일 보냈는데 금요일까지 답 기다려 줘"). 내가 할 일이면 todo_add를 쓴다.',
      parameters: { type: 'object', required: ['title','who'], properties: { title: { type: 'string', description: '무엇을 기다리는지. 예: 샘플 일정 회신' }, who: { type: 'string', description: '어느 업체나 부서의 답인지. 예: 고객A. 사람 이름은 저장되지 않는다' }, until: { type: 'string', description: '언제까지 기다릴지 YYYY-MM-DD. 없으면 3일 뒤' } } },
      async run(args, ctx) {
        // 상자 items에 적는다. until이 없으면 ctx.days.add(3), 읽을 수 없는 날짜면 ok: false로 다시 불러 달라고 한다. summary에 누구의 무엇을 며칠까지(ctx.days.label) 기다리는지 적는다.
        const no = (text) => ({ ok: false, verified: false, summary: text });
        const until = args.until ? ctx.days.key(args.until) : ctx.days.add(3);
        if (!until) return no(`'${args.until}'은(는) 알아볼 수 없는 날짜야. 언제까지 기다릴지 '2026-12-25'처럼 YYYY-MM-DD로 다시 불러 줘.`);
        const box = ctx.box('items');
        const saved = box.put({ title: String(args.title).slice(0, 80), who: String(args.who).slice(0, 40), until, told: '' });
        return { ok: true, verified: Boolean(box.get(saved.id)), summary: `${saved.who}의 ${saved.title}을(를) ${ctx.days.label(until)}까지 기다릴게.`, data: '답이 오면 먼저 알려 줄게.' };
      }
    },
    {
      name: 'waiting_list', label: '기다리는 일 보기', risk: 'read',
      description: '답을 기다리는 일 목록을 본다.',
      parameters: { type: 'object', properties: {} },
      async run(_args, ctx) {
        // 상자 items를 { id, title, who, until, left: 남은 날 } 목록으로 돌려준다.
        const all = listOf(ctx);
        return {
          ok: true, verified: true,
          summary: all.length ? `기다리는 일이 ${all.length}건 있어.` : '기다리는 일이 아직 없어.',
          data: all.map((x) => ({ id: x.id, title: x.title, who: x.who, until: x.until, left: ctx.days.until(x.until) }))
        };
      }
    }
  ],
  rules: [
    {
      id: 'late', when: { at: '10:00', days: 'weekday' },
      async run(ctx) {
        // until이 지났고(오늘 포함 전날까지가 아니라 until < 오늘) 오늘 아직 안 알려준 것을 모아 알림 하나로. told에 오늘을 적는다. card는 아래 list와 같은 카드. 없으면 null.
        const box = ctx.box('items');
        const today = ctx.days.today();
        const late = box.list().filter((x) => x.until && ctx.days.until(x.until) < 0 && x.told !== today);
        if (!late.length) return null;
        for (const x of late) box.put({ id: x.id, told: today });
        return {
          text: late.length === 1
            ? ctx.speak('"{title}" 답이 늦어지고 있어.|"{title}" 답이 늦어지고 있어요.', { title: late[0].title })
            : ctx.speak('기다리던 답이 {n}건 늦어지고 있어.|기다리던 답이 {n}건 늦어지고 있어요.', { n: late.length }),
          card: { title: '답 기다리는 일', items: late.map((x) => shape(ctx, x)) }
        };
      }
    },
    {
      id: 'arrived', when: { event: 'feed_added' },
      async run(ctx, payload) {
        // 들어온 자료의 meta.from, 제목, 본문 앞 500자 가운데 who가 들어 있는 기다리는 일이 있으면 "답이 온 것 같아" 알림. buttons: 왔어(came, value: 항목 id), 아직(dismiss). 없으면 null.
        const feed = payload.feed;
        const all = listOf(ctx);
        if (!feed || !all.length) return null;
        const hay = [feed.meta?.from, feed.title, String(feed.text || '').slice(0, 500)].filter(Boolean).join('\n');
        // who가 두 글자보다 짧으면 아무 글에나 걸리니 자료와 맞춰 보지 않는다.
        const hit = all.find((x) => matches(x, feed, hay));
        if (!hit) return null;
        const say = ctx.speak('"{title}"의 답이 온 것 같아! 확인해 볼래?|"{title}"의 답이 온 것 같아요! 확인해 볼래요?', { title: hit.title });
        const buttons = [{ id: 'came', label: '왔어', value: hit.id }, { id: 'dismiss', label: '아직' }];
        return { text: say, buttons, card: { title: '답이 온 것 같아', text: say, buttons } };
      }
    }
  ],
  cards: [
    {
      id: 'list', order: 30,
      build(ctx) {
        // 기다리는 일 목록, until이 가까운 순. sub에 누구와 남은 날(늦었으면 며칠 지남, tone warn). 버튼 왔어(came), 3일 더(more), 재촉 초안(nudge). 없으면 null.
        return listCard(ctx);
      }
    }
  ],
  actions: {
    async came(ctx, value) {
      // 상자에서 지우고 잘됐다고 말한다.
      const box = ctx.box('items');
      const x = box.get(String(value));
      if (!x) return gone(ctx);
      box.remove(x.id);
      return { text: ctx.speak('잘됐다! "{title}"을 정리했어.|잘됐네요! "{title}"을 정리했어요.', { title: x.title }) };
    },
    async more(ctx, value) {
      // until을 오늘부터 3일 뒤로 미루고 바뀐 목록을 card로.
      const box = ctx.box('items');
      const x = box.get(String(value));
      if (!x) return gone(ctx);
      box.put({ id: x.id, until: ctx.days.add(3), told: '' });
      return { card: listCard(ctx) };
    },
    async nudge(ctx, value) {
      // ctx.ai.text(tone polite)로 부담 주지 않는 확인 메일 초안을 쓴다. 카드에 글을 보여주고 copy에도 넣는다. 실패하면 error를 text로.
      const box = ctx.box('items');
      const x = box.get(String(value));
      if (!x) return gone(ctx);
      const r = await ctx.ai.text({
        ask: `"${x.title}"에 대해 ${x.who}에게 보낼 정중한 확인 메일 초안을 써 줘. 재촉하는 느낌 없이, 지난 부탁을 가볍게 확인하는 한두 문장으로.`,
        materials: [{ title: '기다리는 일', text: `제목: ${x.title}\n상대: ${x.who}\n기한: ${ctx.days.label(x.until)}까지` }],
        tone: 'polite', maxChars: 300
      });
      if (!r.ok) return { text: r.error };
      return {
        card: {
          title: '확인 메일 초안',
          text: r.text,
          copy: r.text,
          note: ctx.speak('{who}에게 보내는 초안이야. 마음에 들면 복사해서 보내.|{who}에게 보내는 초안이에요. 마음에 들면 복사해서 보내세요.', { who: x.who })
        }
      };
    }
  }
};
