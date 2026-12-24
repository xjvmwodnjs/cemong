'use strict';
module.exports = {
  id: 'project-quiet', label: '조용한 과제 깨우기', on: true, needs: ['team'], about: '소식을 받기로 한 과제가 열흘 넘게 조용하면 화요일과 목요일에 하나만 골라 안부를 물어.',
  rules: [{ id: 'hello', when: { at: '10:50', days: [2, 4] }, run(ctx) {
    const told = ctx.box('told');
    const [p] = ctx.ledger.projects({ follow: true }).filter((x) => x.stage === 'doing' && x.lastDay).map((x) => ({ ...x, quiet: -ctx.days.until(x.lastDay) }))
      .filter((x) => x.quiet >= 10 && !(told.get(x.id) && -ctx.days.until(told.get(x.id).on) < 14)).sort((a, b) => b.quiet - a.quiet);
    if (!p) return null;
    told.put({ id: p.id, on: ctx.days.today() });
    return { text: ctx.speak('"{name}", {n}일째 조용하네. 잘 되고 있어?|"{name}", {n}일째 조용하네요. 잘 되고 있어요?', { name: p.name, n: p.quiet }), buttons: [{ ask: `${p.name} 과제에 요즘 진행을 한 줄 남기고 싶어.`, label: '한 줄 남길래' }, { id: 'hold', label: '잠깐 멈춤', value: p.id }] };
  } }],
  actions: { async hold(ctx, value) { const r = await ctx.use('project_update', { project: value, stage: 'hold' }); return { text: r.ok ? ctx.speak('멈춤으로 바꿔 뒀어.|멈춤으로 바꿔 뒀어요.') : r.summary }; } }
};
