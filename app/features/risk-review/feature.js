'use strict';
module.exports = {
  id: 'risk-review', label: '위험 되짚기', on: true, needs: ['team'], about: '소식을 받기로 한 과제에 기한 없이 2주 넘게 열려 있는 위험을 수요일 오후에 하나씩 되짚어 줘.',
  rules: [{ id: 'wednesday', when: { at: '14:05', days: [3] }, run(ctx) {
    const told = ctx.box('told');
    const mine = new Set(ctx.ledger.projects({ follow: true }).filter((p) => p.stage !== 'hold').map((p) => p.id));
    const [r] = ctx.ledger.records({ kind: 'risk', status: 'open', limit: 200 }).filter((x) => mine.has(x.project) && !x.due && ctx.days.until(x.day) <= -14 && !(told.get(x.id) && ctx.days.until(told.get(x.id).on) > -21)).sort((a, b) => a.day.localeCompare(b.day));
    if (!r) return null;
    told.put({ id: r.id, on: ctx.days.today() });
    const buttons = [{ id: 'solved', label: '해결됐어', value: r.id }, { id: 'still', label: '아직이야', value: r.id }];
    return { text: ctx.speak('"{t}", 아직 그대로야?|"{t}", 아직 그대로예요?', { t: r.title }), buttons, card: { title: '위험 되짚기', items: [{ text: r.title, sub: `${r.projectName} · ${ctx.days.label(r.day)}`, buttons: [...buttons, { id: 'open', label: '열기', value: r.id }] }] } };
  } }],
  actions: {
    async solved(ctx, value) { const r = await ctx.use('project_update', { record: value, status: 'done' }); return { text: r.ok ? ctx.speak('하나 해결! 잘했어.|하나 해결! 잘하셨어요.') : r.summary }; },
    still(ctx, value) { ctx.box('told').put({ id: value, on: ctx.days.today() }); return { text: ctx.speak('알겠어. 나중에 또 물어볼게.|알겠어요. 나중에 또 여쭤볼게요.') }; },
    open(ctx, value) { ctx.ledger.show({ record: value }); return { text: '' }; }
  }
};
