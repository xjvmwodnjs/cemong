'use strict';
module.exports = {
  id: 'project-deadline', label: '과제 마감 준비', on: true, needs: ['team'], about: '소식을 받기로 한 과제의 기한이 2주 앞이면 남은 일을 한 번에 모아 보여 줘.',
  rules: [{ id: 'ahead', when: { at: '09:30', days: 'weekday' }, run(ctx) {
    const told = ctx.box('told');
    const [p] = ctx.ledger.projects({ follow: true }).filter((x) => ['ready', 'doing'].includes(x.stage) && x.due).map((x) => ({ ...x, left: ctx.days.until(x.due) })).filter((x) => x.left >= 0 && x.left <= 14 && told.get(x.id)?.due !== x.due).sort((a, b) => a.left - b.left);
    if (!p) return null;
    told.put({ id: p.id, due: p.due });
    const items = ctx.ledger.project(p.id)?.openItems || [];
    return {
      text: items.length ? ctx.speak('"{p}" 기한까지 {n}일, 남은 일은 {m}개야. 같이 볼까?|"{p}" 기한까지 {n}일, 남은 일은 {m}개예요. 같이 볼까요?', { p: p.name, n: p.left, m: items.length }) : ctx.speak('"{p}" 기한까지 {n}일인데 남은 일이 없어. 든든하다!|"{p}" 기한까지 {n}일인데 남은 일이 없어요. 든든해요!', { p: p.name, n: p.left }),
      card: { title: '마감 준비', text: p.name, items: items.slice(0, 8).map((r) => ({ text: r.title, sub: [r.kindLabel, r.due ? ctx.days.label(r.due) : ''].filter(Boolean).join(' · '), buttons: [{ id: 'todo', label: '내 할 일로', value: r.id }] })), buttons: [{ id: 'open', label: '열기', value: p.id }] }
    };
  } }],
  actions: {
    todo(ctx, value) {
      const box = ctx.box('todos');
      const old = box.get(value);
      if (old && ctx.todos.get(old.todo)?.status === 'open') return { text: ctx.speak('이미 할 일에 있어!|이미 할 일에 있어요!') };
      const r = ctx.ledger.records({ status: 'open', limit: 200 }).find((x) => x.id === value);
      if (!r) return { text: ctx.speak('그사이 끝났어.|그사이 끝났어요.') };
      const todo = ctx.todos.add({ title: r.title, note: `과제: ${r.projectName}`, due: r.due && ctx.days.until(r.due) >= 0 ? new Date(`${r.due}T09:00:00`).toISOString() : null });
      box.put({ id: value, todo: todo.id });
      return { text: ctx.speak('할 일에 넣었어!|할 일에 넣었어요!') };
    },
    open(ctx, value) { ctx.ledger.show({ project: value }); return { text: '' }; }
  }
};
