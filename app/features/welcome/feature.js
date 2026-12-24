'use strict';
// 처음 켜면 무엇을 할 수 있는지 몰라 한두 번 쓰고 끈다.
// 상자 ctx.box('state'): { id: "me", start: 처음 본 날(YYYY-MM-DD), done: 직접 체크한 id 목록, closed: true/false }

const STEPS = [
  {
    id: 'todo',
    text: '할 일 하나 적기',
    sub: '기억해야 할 일을 하나만 적어 봐|기억해야 할 일을 하나만 적어 보세요',
    buttons: () => [{ ask: '오늘 할 일 하나 적어줘', label: '적어보기' }]
  },
  {
    id: 'feed',
    text: '메일이나 글 먹이기',
    sub: '업무 메일이나 메모를 붙여 넣어 봐|업무 메일이나 메모를 붙여 넣어 보세요',
    buttons: () => [{ ask: '메일이나 글을 어떻게 먹이면 돼?', label: '알아보기' }]
  },
  {
    id: 'ask',
    text: '물어보기',
    sub: '지금 뭐부터 하면 좋을지 가볍게 물어봐|지금 뭐부터 하면 좋을지 가볍게 물어보세요',
    buttons: () => [
      { ask: '나 뭐부터 하면 좋을까?', label: '물어보기' },
      { id: 'check', label: '해봤어', value: 'ask' }
    ]
  },
  {
    id: 'routine',
    text: '예약 맡기기',
    sub: '매일 챙길 일을 정해진 시각에 맡겨 봐|매일 챙길 일을 정해진 시각에 맡겨 보세요',
    buttons: () => [
      { ask: '평일 아침 9시마다 오늘 할 일 알려줘', label: '맡겨보기' },
      { id: 'check', label: '해봤어', value: 'routine' }
    ]
  },
  {
    id: 'pat',
    text: '쓰다듬어 주기',
    sub: 'CE몽과 첫 인사를 나눠 봐|CE몽과 첫 인사를 나눠 보세요',
    buttons: () => [{ id: 'check', label: '쓰다듬기', value: 'pat' }]
  }
];

const VALID_IDS = new Set(STEPS.map((s) => s.id));

function isDone(stepId, doneSet, hasTodo, hasFeed) {
  if (doneSet.has(stepId)) return true;
  if (stepId === 'todo') return hasTodo;
  if (stepId === 'feed') return hasFeed;
  return false;
}

function buildStepsCard(ctx, state) {
  if (!state || state.closed) return null;
  const elapsed = state.start ? -ctx.days.until(state.start) : null;
  if (elapsed !== null && Number.isFinite(elapsed) && elapsed >= 7) return null;

  const doneSet = new Set(Array.isArray(state.done) ? state.done : []);
  const hasTodo = (ctx.todos.list({}) || []).length > 0;
  const hasFeed = (ctx.feeds.list({ limit: 1 }) || []).length > 0;

  let doneCount = 0;
  const items = STEPS.map((step) => {
    const done = isDone(step.id, doneSet, hasTodo, hasFeed);
    if (done) {
      doneCount += 1;
      return {
        text: step.text,
        sub: ctx.speak('해봤어|해봤어요'),
        tone: 'good'
      };
    }
    return {
      text: step.text,
      sub: ctx.speak(step.sub),
      buttons: step.buttons()
    };
  });

  if (doneCount >= STEPS.length) return null;

  return {
    title: '처음 온 사람 길잡이',
    text: ctx.speak(
      '천천히 둘러봐도 돼. 다섯 가지 가운데 {n}가지 해봤어.|천천히 둘러보셔도 돼요. 다섯 가지 가운데 {n}가지 해봤어요.',
      { n: doneCount }
    ),
    items,
    buttons: [{ id: 'close', label: '그만 볼래' }]
  };
}

module.exports = {
  id: 'welcome', label: '처음 온 사람 길잡이', on: true, needs: [],
  about: '처음 일주일 동안 CE몽과 친해지는 다섯 가지를 알려줘.',
  rules: [
    {
      id: 'begin', when: { event: 'app_start' },
      async run(ctx) {
        const box = ctx.box('state');
        if (!box.get('me')) {
          box.put({ id: 'me', start: ctx.days.today(), done: [], closed: false });
        }
        return null;
      }
    }
  ],
  cards: [
    {
      id: 'steps', order: 5,
      build(ctx) {
        const state = ctx.box('state').get('me');
        return buildStepsCard(ctx, state);
      }
    }
  ],
  actions: {
    async check(ctx, value) {
      const box = ctx.box('state');
      const prev = box.get('me') || { id: 'me', start: ctx.days.today(), done: [], closed: false };
      const done = Array.isArray(prev.done) ? [...prev.done] : [];
      const id = String(value || '').trim();
      if (VALID_IDS.has(id) && !done.includes(id)) done.push(id);
      const next = box.put({ id: 'me', start: prev.start || ctx.days.today(), done, closed: Boolean(prev.closed) });

      const card = buildStepsCard(ctx, next);
      if (!card) {
        return {
          text: ctx.speak(
            '다섯 가지를 모두 해봤네! 이제 편하게 써 봐.|다섯 가지를 모두 해봤네요! 이제 편하게 써 보세요.'
          )
        };
      }
      return { card };
    },
    async close(ctx) {
      const box = ctx.box('state');
      const prev = box.get('me');
      box.put({
        id: 'me',
        start: (prev && prev.start) || ctx.days.today(),
        done: (prev && Array.isArray(prev.done) ? prev.done : []),
        closed: true
      });
      return {
        text: ctx.speak(
          '알겠어! 궁금한 게 생기면 언제든 물어봐.|알겠어요! 궁금한 게 생기면 언제든 물어보세요.'
        )
      };
    }
  }
};
