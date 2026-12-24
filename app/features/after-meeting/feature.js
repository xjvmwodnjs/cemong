'use strict';
const MIN = 60000;
module.exports = {
  id: 'after-meeting', label: '회의 끝난 뒤 한 번', on: true, needs: ['feed', 'todo'],
  about: '일정이 연결되어 있으면 회의가 끝났을 때 정한 것을 적어 둘지 한 번 물어봐.',
  rules: [{
    id: 'ended', when: { every: 1 },
    async run(ctx) {
      const now = ctx.now().getTime();
      const asked = ctx.box('asked');
      const today = ctx.days.today();
      if (asked.list({ where: (a) => a.day === today }).length >= 4) return null;
      const ev = ctx.events({ from: new Date(now - 6 * MIN).toISOString(), to: new Date(now).toISOString() }).find((e) => {
        if (!e.end || asked.get(e.id)) return false;
        const end = new Date(e.end).getTime();
        const long = end - new Date(e.start).getTime();
        return now >= end && now - end <= 5 * MIN && long >= 15 * MIN && long <= 240 * MIN;
      });
      if (!ev) return null;
      asked.put({ id: ev.id, day: today });
      const buttons = [
        { label: '적어 둘래', ask: `방금 끝난 "${ev.title}"에서 정한 것을 적어 둘게. 내가 말하는 걸 정리하고 할 일은 등록할지 물어봐 줘.` },
        { id: 'none', label: '없어', value: ev.id }
      ];
      return {
        text: ctx.speak('"{t}" 끝났지? 정한 거 있으면 적어 둘까?|"{t}" 끝나셨죠? 정한 게 있으면 적어 둘까요?', { t: ev.title }),
        card: { title: ev.title, text: ctx.speak('정한 것이 있으면 지금 적어 두자.|정한 것이 있으면 지금 적어 두세요.'), buttons },
        buttons
      };
    }
  }],
  actions: { async none(ctx) { return { text: ctx.speak('알았어!|알겠어요!') }; } }
};
