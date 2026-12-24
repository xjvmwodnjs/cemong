'use strict';
// 담을 거리는 내 PC에만 있는 제안이다. 여기서는 모였다고 알리기만 하고, 담는 일은 팀 보관함 창에서 글을 다 보고 고른다.
// 상자 ctx.box('told'): { id: 담을 거리 id }

const many = '{n}개를 골라 뒀어. 보고 고른 것만 팀에 담겨.|{n}개를 골라 뒀어요. 보고 고른 것만 팀에 담겨요.';

module.exports = {
  id: 'basket', label: '과제에 담을 거리', on: true, needs: ['team', 'feed'],
  about: '먹인 자료에서 과제에 남길 만한 것을 모아 두고, 저녁에 한 번 같이 보자고 해.',
  cards: [
    {
      id: 'today', order: 35,
      build(ctx) {
        const list = ctx.ledger.basket();
        if (!list.length) return null;
        return {
          title: '과제에 담을 거리', text: ctx.speak(many, { n: list.length }),
          items: list.slice(0, 4).map((p) => ({ text: p.title, sub: [p.projectName, p.kindLabel, p.due ? `${ctx.days.label(p.due)}까지` : ''].filter(Boolean).join(' · ') })),
          buttons: [{ id: 'look', label: '같이 보기' }]
        };
      }
    }
  ],
  rules: [
    {
      id: 'evening', when: { at: '16:40', days: 'weekday' },
      run(ctx) {
        const list = ctx.ledger.basket();
        const told = ctx.box('told');
        // 어제 말한 것만 남았으면 또 말하지 않는다.
        if (!list.some((p) => !told.get(p.id))) return null;
        told.clear();
        for (const p of list) told.put({ id: p.id });
        return { text: ctx.speak('과제에 담아 둘 만한 게 {n}개 모였어. 같이 볼까?|과제에 담아 둘 만한 게 {n}개 모였어요. 같이 볼까요?', { n: list.length }), buttons: [{ id: 'look', label: '같이 보기' }] };
      }
    },
    {
      // 묻지 않고 담기로 한 과제라도, 담았다는 것은 꼭 알려 준다.
      id: 'taken', when: { event: 'ledger_offer' },
      run(ctx, { state, id, title }) {
        if (state !== 'taken') return null;
        return { text: ctx.speak('"{title}", 약속한 대로 과제에 담아 뒀어.|"{title}", 약속한 대로 과제에 담아 뒀어요.', { title: String(title).slice(0, 40) }), buttons: [{ id: 'open', label: '볼래', value: id }] };
      }
    }
  ],
  actions: {
    look(ctx) {
      if (!ctx.ledger.basket().length) return { text: ctx.speak('이미 다 봤어. 지금은 담을 게 없어.|이미 다 봤어요. 지금은 담을 게 없어요.') };
      ctx.ledger.show({ basket: true });
      return { text: ctx.speak('팀 보관함에 펼쳐 뒀어.|팀 보관함에 펼쳐 뒀어요.') };
    },
    open(ctx, value) {
      ctx.ledger.show({ record: value });
      return { text: '' };
    }
  }
};
