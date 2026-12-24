'use strict';
// 내가 소식을 받기로 한 과제에서 기한이 다가온 일만 본다. 누가 늦었는지는 말하지 않고, 무엇이 남았는지만 말한다.
// 상자 ctx.box('told'): { id: 기록 id, due, late, on: 날짜 }, ctx.box('todos'): { id: 기록 id, todo: 할 일 id }

const SOON = 2; // 이만큼 남았을 때부터
const AGAIN = 3; // 같은 일을 다시 말하기까지의 날 수

function look(ctx) {
  const out = [];
  for (const p of ctx.ledger.projects({ follow: true })) {
    if (p.stage === 'hold') continue;
    for (const r of ctx.ledger.project(p.id)?.openItems || []) {
      const left = r.due ? ctx.days.until(r.due) : null;
      if (left !== null && left <= SOON) out.push({ r, left, name: p.name });
    }
  }
  return out.sort((a, b) => a.left - b.left || a.r.title.localeCompare(b.r.title, 'ko'));
}
const when = (left) => (left < 0 ? `${-left}일 지남` : left ? `${left}일 남음` : '오늘까지');

function cardOf(ctx, list) {
  return {
    title: '챙길 과제', text: list.length > 6 ? ctx.speak('급한 것부터 6개만 보여 줄게.|급한 것부터 6개만 보여 드릴게요.') : '',
    items: list.slice(0, 6).map(({ r, left, name }) => ({ text: r.title, sub: `${name} · ${r.kindLabel} · ${when(left)}`, tone: left < 0 ? 'warn' : '', buttons: [{ id: 'open', label: '열기', value: r.id }, { id: 'todo', label: '내 할 일로', value: r.id }] }))
  };
}

module.exports = {
  id: 'project-watch', label: '관심 과제 챙기기', on: true, needs: ['team'],
  about: '소식을 받기로 한 과제에서 기한이 다가오거나 지난 위험, 요청, 일정을 평일 아침에 알려줘.',
  cards: [{ id: 'list', order: 36, build(ctx) { const list = look(ctx); return list.length ? cardOf(ctx, list) : null; } }],
  rules: [
    {
      id: 'morning', when: { at: '09:10', days: 'weekday' },
      run(ctx) {
        const list = look(ctx);
        const told = ctx.box('told');
        const fresh = list.filter(({ r, left }) => { const t = told.get(r.id); return !t || t.due !== r.due || t.late !== left < 0 || -ctx.days.until(t.on) >= AGAIN; });
        for (const old of told.list()) if (!list.some(({ r }) => r.id === old.id)) told.remove(old.id);
        if (!fresh.length) return null;
        for (const { r, left } of fresh) told.put({ id: r.id, due: r.due, late: left < 0, on: ctx.days.today() });
        const [first] = fresh;
        const text = fresh.length === 1
          ? ctx.speak('"{title}", {when}이야. 같이 챙겨 볼까?|"{title}", {when}이에요. 같이 챙겨 볼까요?', { title: first.r.title.slice(0, 40), when: when(first.left) })
          : ctx.speak('오늘 챙길 과제 일이 {n}개 있어. 급한 것부터 보자!|오늘 챙길 과제 일이 {n}개 있어요. 급한 것부터 봐요!', { n: fresh.length });
        return { text, card: cardOf(ctx, list) };
      }
    }
  ],
  actions: {
    open(ctx, value) { ctx.ledger.show({ record: value }); return { text: '' }; },
    todo(ctx, value) {
      const box = ctx.box('todos');
      const old = box.get(value);
      if (old && ctx.todos.get(old.todo)?.status === 'open') return { text: ctx.speak('이미 할 일에 있어!|이미 할 일에 있어요!') };
      const found = look(ctx).find(({ r }) => r.id === value);
      if (!found) return { text: ctx.speak('그사이 끝났거나 바뀌었어.|그사이 끝났거나 바뀌었어요.') };
      const { r, left, name } = found;
      const todo = ctx.todos.add({ title: r.title, note: `과제: ${name}`, due: left < 0 ? null : new Date(`${r.due}T09:00:00`).toISOString() }); // 이미 지난 기한은 옮기지 않는다
      box.put({ id: value, todo: todo.id });
      return { text: ctx.speak('할 일에 넣었어!|할 일에 넣었어요!') };
    }
  }
};
