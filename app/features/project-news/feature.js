'use strict';
const ORDER = ['decision', 'result', 'risk'];
module.exports = {
  id: 'project-news', label: '월요일 과제 소식', on: true, needs: ['team'], about: '소식을 받기로 한 과제에서 지난주에 새로 정해진 것과 나온 결과를 월요일 아침에 모아 보여 줘.',
  rules: [{ id: 'monday', when: { at: '09:25', days: [1] }, run(ctx) {
    const mine = new Set(ctx.ledger.projects({ follow: true, done: true }).map((p) => p.id));
    const list = ctx.ledger.records({ kind: ORDER, from: ctx.days.add(-7), to: ctx.days.add(-1), limit: 200 }).filter((r) => !r.mine && mine.has(r.project)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    if (!list.length) return null;
    return { text: ctx.speak('지난주에 과제에서 새로 나온 소식이 {n}건 있어!|지난주에 과제에서 새로 나온 소식이 {n}건 있어요!', { n: list.length }), card: { title: '지난주 과제 소식', text: list.length > 6 ? ctx.speak('모두 {n}건 가운데 6건이야.|모두 {n}건 가운데 6건이에요.', { n: list.length }) : '', items: list.slice(0, 6).map((r) => ({ text: r.title, sub: `${r.projectName} · ${r.kindLabel} · ${ctx.days.label(r.day)}`, buttons: [{ id: 'open', label: '열기', value: r.id }] })) } };
  } }],
  actions: { open(ctx, value) { ctx.ledger.show({ record: value }); return { text: '' }; } }
};
