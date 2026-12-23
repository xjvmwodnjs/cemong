'use strict';
// 할 일. 내 PC 안에만 저장되고 언제든 지울 수 있어서 승인 없이 바로 한다.
const DUE = '기한. YYYY-MM-DD 또는 YYYY-MM-DDTHH:mm (현지 시각). 모르면 비운다';

// 시간이 없는 날짜는 그날 아침 9시에 알려준다.
function toIso(due) {
  if (!due) return null;
  const m = String(due).trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!m) return undefined;
  const d = new Date(`${m[1]}T${m[2] || '09:00'}:00`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
const brief = (t) => ({ id: t.id, title: t.title, due: t.due, customer: t.customer, note: t.note });

module.exports = [
  {
    name: 'todo_add', label: '할 일 챙기기', risk: 'personal', capability: 'todo',
    description: '사용자의 할 일이나 알림을 추가한다. 기한이 있으면 그 시각에 CE몽이 알려준다.',
    parameters: { type: 'object', properties: { title: { type: 'string', description: '짧고 분명한 할 일' }, due: { type: 'string', description: DUE }, note: { type: 'string' }, customer: { type: 'string' } }, required: ['title'] },
    async run(args, { store, bus }) {
      const due = toIso(args.due);
      if (due === undefined) return { ok: false, verified: false, summary: `기한 형식을 못 읽었어: ${args.due}` };
      const todo = store.todos.add({ title: args.title.slice(0, 200), due, note: args.note || '', customer: args.customer || '' });
      bus.emit('data', { kind: 'todo' });
      return { ok: true, verified: Boolean(store.todos.get(todo.id)), summary: `할 일에 넣어뒀어: ${todo.title}`, data: brief(todo) };
    }
  },
  {
    name: 'todo_list', label: '할 일 보기', risk: 'read', capability: 'todo',
    description: '할 일 목록을 가져온다.',
    parameters: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'done'] } } },
    async run(args, { store }) {
      const items = store.todos.list({ status: args.status || 'open' });
      return { ok: true, verified: true, summary: items.length ? `${items.length}개 있어: ${items.slice(0, 5).map((t) => t.title).join(', ')}` : '지금은 없어!', data: items.slice(0, 50).map(brief) };
    }
  },
  {
    name: 'todo_done', label: '할 일 끝내기', risk: 'personal', confirmAfterReading: true, capability: 'todo',
    description: '할 일을 완료로 표시한다. id는 todo_list나 "남은 할 일"에서 확인한다.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    preview: (a, { store }) => ({ title: '이 할 일을 끝낸 걸로 할까?', body: store.todos.get(a.id)?.title || a.id, confirmLabel: '끝냈어' }),
    async run(args, { store, bus }) {
      if (!store.todos.get(args.id)) return { ok: false, verified: false, summary: '그 할 일을 못 찾았어.' };
      store.todos.update(args.id, { status: 'done' });
      bus.emit('data', { kind: 'todo' });
      const done = store.todos.get(args.id).status === 'done';
      return { ok: done, verified: done, summary: `완료! ${store.todos.get(args.id).title}` };
    }
  }
];
module.exports.toIso = toIso;
