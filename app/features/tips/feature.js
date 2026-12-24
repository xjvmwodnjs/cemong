'use strict';
// 기능이 많아도 몰라서 못 쓰면 없는 것과 같다. 하루에 하나만 가볍게 알려 준다.
// 상자 ctx.box('seen'): { id: 사용법 id } 이미 알려준 것
const TIPS = require('./tips');

module.exports = {
  id: 'tips', label: '하루 하나 사용법', on: true, needs: [],
  about: '평일 점심 뒤에 CE몽 사용법을 하나씩 알려줘. 다 알려주면 스스로 조용해져.',
  rules: [
    {
      id: 'daily', when: { at: '13:10', days: 'weekday' },
      async run(ctx) {
        // 아직 안 알려준 사용법 하나를 순서대로 골라 상자 seen에 적고 알림으로 돌려준다.
        // 알림 text는 사용법 한 문장, buttons는 바로 해보기(ask)와 그만 볼래(stop). 상자 seen에 stop이 있거나 다 알려줬으면 null.
        const seen = ctx.box('seen');
        const told = new Set(seen.list().map((x) => x.id));
        if (told.has('stop')) return null;
        const tip = TIPS.find((t) => !told.has(t.id));
        if (!tip) return null;
        seen.put({ id: tip.id });
        const sentence = ctx.speak(tip.text);
        const stop = { id: 'stop', label: ctx.speak('그만 볼래|그만 볼게요') };
        return {
          text: sentence,
          buttons: [{ ask: tip.ask, label: tip.label }, stop],
          card: {
            title: '오늘의 사용법',
            text: sentence,
            note: ctx.speak('하루에 하나씩만 알려 줄게.|하루에 하나씩만 알려 드릴게요.'),
            buttons: [{ ask: tip.ask, label: tip.label }, stop]
          }
        };
      }
    }
  ],
  actions: {
    async stop(ctx) {
      // 상자 seen에 { id: 'stop' }을 적고 앞으로 알려주지 않겠다고 말한다.
      if (!ctx.box('seen').get('stop')) ctx.box('seen').put({ id: 'stop' });
      return { text: ctx.speak('알겠어, 사용법은 더 알려주지 않을게.|알겠어요, 사용법은 더 알려드리지 않을게요.') };
    }
  }
};
