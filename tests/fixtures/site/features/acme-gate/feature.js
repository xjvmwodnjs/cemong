'use strict';
// 사내에서 만든 기능의 고정 견본. 틀을 고치다가 이 파일을 고쳐야 할 것 같으면, 진짜 사내 기능도 모두 깨진다는 뜻이다. 이 파일은 고치지 않는다.
const { label } = require('./label');

module.exports = {
  id: 'acme-gate', label: '점검 문 챙기기', about: '점검 문이 열리는 날을 적어 두고 그날 아침에 알려 줘.', on: true, needs: ['todo'],
  tools: [{
    name: 'acme_gate_add', label: '점검 문 적기', risk: 'personal', confirmAfterReading: true, description: '사용자가 점검 문이 열리는 날을 말하면 적는다.',
    parameters: { type: 'object', required: ['name', 'day'], properties: { name: { type: 'string', maxLength: 40 }, day: { type: 'string', description: 'YYYY-MM-DD' } } },
    async run({ name, day }, ctx) {
      const key = ctx.days.key(day);
      if (!key) return { ok: false, verified: false, summary: 'day를 YYYY-MM-DD로 다시 부를 것.' };
      const saved = ctx.box('gates').put({ name, day: key });
      return { ok: true, verified: Boolean(ctx.box('gates').get(saved.id)), summary: `적었어: ${label(name)} ${ctx.days.label(key)}`, data: { id: saved.id } };
    }
  }],
  rules: [{
    id: 'morning', when: { at: '09:00', days: 'daily' },
    async run(ctx) {
      const today = ctx.box('gates').list({ where: (g) => g.day === ctx.days.today() });
      if (!today.length) return null;
      return { text: ctx.speak('오늘 {name} 열려!|오늘 {name} 열려요!', { name: label(today[0].name) }), card: { title: '오늘 열리는 문', items: today.map((g) => ({ text: g.name, sub: ctx.days.label(g.day), buttons: [{ id: 'todo', label: '할 일로', value: g.id }] })) } };
    }
  }],
  cards: [{ id: 'gates', order: 90, build(ctx) { const all = ctx.box('gates').list({ limit: 5 }); return all.length ? { title: '점검 문', items: all.map((g) => ({ text: g.name, sub: String(ctx.days.until(g.day)) })) } : null; } }],
  actions: {
    async todo(ctx, id) {
      const g = ctx.box('gates').get(id);
      if (!g) return { text: ctx.speak('이미 없어졌어.|이미 없어졌어요.') };
      ctx.todos.add({ title: label(g.name), due: new Date(`${g.day}T09:00:00`).toISOString() });
      ctx.box('gates').remove(id);
      return { text: ctx.speak('할 일에 넣었어.|할 일에 넣었어요.') };
    }
  }
};
