'use strict';

function splitTodos(todos, date) {
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const tomorrow = new Date(midnight);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const end = new Date(midnight);
  end.setDate(end.getDate() + 8);
  const overdue = [], today = [], upcoming = [];
  const dated = todos.filter((t) => t.due && Number.isFinite(Date.parse(t.due))).sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
  for (const todo of dated) {
    const due = Date.parse(todo.due);
    if (due < midnight) overdue.push(todo);
    else if (due < tomorrow) today.push(todo);
    else if (due < end) upcoming.push(todo);
  }
  return { overdue, today, upcoming };
}

function urgentTodo(todos) {
  let first = todos[0];
  let soonest = Infinity;
  for (const todo of todos) {
    const due = Date.parse(todo.due);
    if (due < soonest) {
      first = todo;
      soonest = due;
    }
  }
  return first;
}

function createToday({ store, getConfig, focus, care, lines, now = () => new Date() }) {
  return {
    get() {
      const date = now();
      const open = getConfig().capabilities.todo ? store.todos.list({ status: 'open' }) : [];
      const groups = splitTodos(open, date);
      const title = urgentTodo(open)?.title;
      const fresh = !open.length && care.get().days <= 1 && !store.todos.list({}).length && !store.feeds.list({ limit: 1 }).length;
      return { greeting: fresh ? lines.welcome() : lines.greeting({ date, title }), dateLabel: date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }),
        ...groups, openCount: open.length, focus: focus.get(), care: care.get() };
    }
  };
}

module.exports = { createToday, splitTodos, urgentTodo };
