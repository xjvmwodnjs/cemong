/* 할 일 탭: 한 줄로 적기(날짜와 고객은 메인이 읽는다), 때에 따라 묶어 보기, 날짜 알약, 제목 고치기, 끝낸 것 보기 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const HINT_MS = 160;
  const shape = () => root.CEmongShape || require('../shared/shape');
  const pile = () => root.CEmongPile || require('../shared/pile');

  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const keyOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  // 날짜만 있는 값(YYYY-MM-DD)은 현지 날짜로 읽는다. 그대로 Date에 넣으면 하루가 밀리는 시간대가 있다.
  const dateOf = (due) => { if (!due) return null; const s = String(due); const d = new Date(s.includes('T') ? s : s + 'T09:00:00'); return Number.isNaN(d.getTime()) ? null : d; };

  // 밀린 것 → 오늘 → 이번 주(일요일까지) → 그다음 → 날짜 없음
  const groupTodos = (items, now) => shape().byTime(items, (t) => dateOf(t.due), now, { late: '밀린 것' });

  // 알약에 적는 때. 아침 9시는 "시각을 안 정함"이다. 지난 날의 시각은 뜻이 없어 날짜만 적는다.
  function dueLabel(due, now) {
    const at = dateOf(due);
    if (!at) return '';
    const days = Math.round((midnight(at) - midnight(now)) / DAY);
    const day = days === 0 ? '오늘' : days === 1 ? '내일' : days === -1 ? '어제' : (at.getMonth() + 1) + '/' + at.getDate() + '(' + '일월화수목금토'[at.getDay()] + ')';
    const h = at.getHours(); const m = at.getMinutes();
    return (h === 9 && !m) || days < 0 ? day : day + ' ' + (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + String(m).padStart(2, '0');
  }

  // 날짜를 옮겨도 정해 둔 시각은 그대로 둔다.
  function moveTo(day, due) {
    const at = dateOf(due);
    const timed = at && (at.getHours() !== 9 || at.getMinutes());
    return timed ? day + 'T' + String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0') + ':00' : day;
  }

  function createTodosController(opts) {
    const { ui, api, menu, form, input, hint, list, doneBtn } = opts;
    const now = opts.now || (() => new Date());
    const toast = opts.onToast || (() => {});
    const tellUndo = (message, res) => ui.toastUndo(toast, message, res && res.undo);
    let showing = 'open'; // 'open' | 'done'
    let editing = false;
    let late = null; // 안 보이거나 제목을 고치는 동안에는 미뤄 두었다가 그린다
    let found = null; // 찾기에서 고른 할 일
    let round = 0;
    let plain = false; // 이번 줄은 날짜로 읽지 않는다
    let adding = false; // 넣는 중. 엔터를 두 번 눌러도 하나만 들어간다
    let hintTimer = null;
    // 몇 개든 같은 목록이다. 많아지면 접고, 고객별로 고르고, 거를 수 있다.
    const holder = ui.el('div', { className: 'pile' });
    const rows = pile().createPile({
      ui: ui, holder: holder, rowOf: (item, g) => row(item, g.id), textOf: (t) => t.title + ' ' + (t.customer || ''), facetOf: (t) => t.customer,
      groupsOf: (items) => (showing === 'done' ? shape().bySince(items, (t) => new Date(t.doneAt || t.updatedAt || t.createdAt), now()) : groupTodos(items, now()))
    });

    function draw(paint) { if (editing || !opts.isVisible()) late = paint; else { late = null; paint(); } }
    function flush() { if (late) draw(late); }

    async function load() {
      if (!api || !api.todo) return;
      const mine = round += 1;
      const openTask = api.todo.list({ status: 'open' });
      const [shown, open] = await Promise.all([showing === 'open' ? openTask : api.todo.list({ status: showing }), openTask]);
      if (mine !== round) return; // 그 사이 다시 읽었으면 늦게 온 것은 버린다
      if (opts.onCount && open && open.ok) opts.onCount((open.items || []).length);
      draw(() => render(shown));
    }

    function render(res) {
      ui.clear(list);
      doneBtn.textContent = showing === 'open' ? '끝낸 것 보기' : '할 일로 돌아가기';
      const note = (text) => list.appendChild(ui.el('p', { className: 'sub-empty', text: text }));
      if (!res || res.ok === false) { note((res && res.error) || '할 일을 못 불러왔어. 잠시 뒤 다시 열어봐.'); return; }
      const items = res.items || [];
      if (!items.length) { note(showing === 'done' ? '아직 끝낸 할 일이 없어.' : '남은 할 일이 없어! 위에 한 줄로 적거나, 대화에서 말해 줘.'); return; }
      rows.set(items);
      list.appendChild(holder);
      if (found && !rows.reveal((t) => t.id === found)) found = null;
      const at = found && holder.querySelector('.is-found'); found = null;
      if (at) setTimeout(() => at.scrollIntoView({ block: 'center' }), 0);
    }

    async function change(id, patch, message) {
      const res = await api.todo.update(id, patch);
      if (res && res.ok === false) toast(res.error || '할 일을 못 바꿨어. 다시 눌러봐.', 'error'); else if (message) tellUndo(message, res);
      load();
    }

    function row(item, group) {
      const done = item.status === 'done';
      const check = ui.el('input', { type: 'checkbox', className: 'todo-check', checked: done, 'aria-label': item.title + (done ? ' 다시 할 일로' : ' 끝냄'),
        onChange: () => change(item.id, { status: check.checked ? 'done' : 'open' }, check.checked ? '다 했구나! 멋지다.' : '다시 할 일에 넣었어.') });
      const title = ui.el('button', { type: 'button', className: 'todo-title', title: '눌러서 고치기', text: item.title, onClick: () => edit(item, title) });
      const pill = done ? null : ui.el('button', { type: 'button', className: 'todo-due' + (item.due ? '' : ' is-empty') + (group === 'late' ? ' is-late' : group === 'today' ? ' is-today' : ''),
        'aria-label': item.title + ' 날짜 ' + (item.due ? dueLabel(item.due, now()) + ', 바꾸기' : '정하기'), onClick: () => pickDate(item, pill) },
      item.due ? null : ui.icon('calendar', 13), ui.el('span', { text: item.due ? dueLabel(item.due, now()) : '날짜' }));
      return ui.el('div', { className: 'todo-item' + (done ? ' is-done' : '') + (found === item.id ? ' is-found' : '') }, check,
        ui.el('div', { className: 'todo-body' }, title, item.customer && !item.title.includes(item.customer) ? ui.el('span', { className: 'todo-who', text: item.customer }) : null),
        pill,
        ui.el('button', { type: 'button', className: 'btn btn-ghost btn-icon todo-del', 'aria-label': item.title + ' 지우기', title: '지우기', onClick: async () => {
          const res = await api.todo.remove(item.id);
          if (res && res.ok === false) toast(res.error || '할 일을 못 지웠어.', 'error'); else tellUndo('할 일을 지웠어.', res);
          load();
        } }, ui.icon('trash', 14)));
    }

    // 제목을 그 자리에서 고친다. Enter나 다른 곳을 누르면 저장, Esc면 그만둔다.
    function edit(item, title) {
      let over = false;
      const box = ui.el('input', { type: 'text', className: 'input todo-edit', value: item.title, maxlength: '200', 'aria-label': '할 일 고치기',
        onKeydown: (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        },
        onBlur: () => finish(true) });
      function finish(save) {
        if (over) return;
        over = true; editing = false;
        const next = box.value.trim();
        box.replaceWith(title);
        if (save && next && next !== item.title) change(item.id, { title: next }, '할 일을 고쳤어.'); else flush();
      }
      editing = true;
      title.replaceWith(box);
      box.focus();
      if (box.select) box.select();
    }

    function pickDate(item, pill) {
      const today = midnight(now());
      const friday = addDays(today, (12 - today.getDay()) % 7); // 다가오는 금요일. 오늘이 금요일이면 오늘
      const nextMonday = addDays(today, 7 - ((today.getDay() + 6) % 7));
      const set = (day) => () => change(item.id, { due: day ? moveTo(keyOf(day), item.due) : null }, day ? dueLabel(keyOf(day), now()) + ' 할 일로 옮겼어.' : '날짜를 지웠어.');
      const say = (day) => (day.getMonth() + 1) + '/' + day.getDate();
      // 달력에서 고르면 바로 옮긴다. 숫자로 적을 때는 한 자마다 값이 바뀌므로 엔터나 "정하기"를 기다린다.
      let typing = false;
      const commit = () => { if (!other.value || !/^2\d{3}-/.test(other.value)) { other.focus(); return; } made.close(false); change(item.id, { due: moveTo(other.value, item.due) }, dueLabel(other.value, now()) + ' 할 일로 옮겼어.'); };
      const other = ui.el('input', { type: 'date', max: '9999-12-31', className: 'input menu-date', value: item.due ? keyOf(dateOf(item.due)) : '', 'aria-label': '다른 날 고르기',
        onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (/^(\d|Arrow(Up|Down)|Backspace|Delete)$/.test(e.key)) typing = true; },
        onChange: () => { if (!typing) commit(); } });
      const fix = ui.el('button', { type: 'button', className: 'btn btn-sm', text: '정하기', onClick: commit });
      const quick = [['오늘', today], ['내일', addDays(today, 1)], ['금요일', friday], ['다음 주 월요일', nextMonday]];
      const seen = new Set();
      const made = menu.show(pill, [
        ...quick.filter(([, day]) => !seen.has(+day) && seen.add(+day)).map(([label, day]) => ({ label: label, desc: say(day), onClick: set(day) })),
        ui.el('label', { className: 'menu-field' }, ui.el('span', { text: '다른 날' }), other, fix),
        item.due ? { icon: 'close', label: '날짜 지우기', onClick: set(null) } : null
      ], { ui: ui, label: '날짜 고르기', doc: opts.doc });
    }

    // 적는 동안 날짜와 고객을 어떻게 읽었는지 보여 준다. 잘못 읽었으면 눌러서 끈다.
    async function readHint() {
      const line = input.value.trim();
      const res = line && api.todo.read ? await api.todo.read({ line: line, plain: plain }) : null;
      if (line !== input.value.trim()) return;
      const got = res && res.ok && res.item;
      ui.clear(hint);
      const has = Boolean(got && (got.when || got.customer));
      hint.classList.toggle('hidden', !has);
      if (!has) return;
      if (got.when) hint.appendChild(ui.el('button', { type: 'button', className: 'hint-pill', title: '날짜로 읽지 않기', 'aria-label': '날짜 ' + got.when + ', 눌러서 빼기', onClick: () => { plain = true; readHint(); input.focus(); } },
        ui.icon('calendar', 12), ui.el('span', { text: got.when }), ui.icon('close', 10)));
      if (got.customer) hint.appendChild(ui.el('span', { className: 'hint-pill is-still' }, ui.icon('team', 12), ui.el('span', { text: got.customer })));
    }

    async function add() {
      const line = input.value.trim();
      if (!line || !api || !api.todo) { input.focus(); return; }
      if (adding) return;
      adding = true;
      const res = await api.todo.add({ line: line, plain: plain }).finally(() => { adding = false; });
      if (res && res.ok === false) { toast(res.error || '할 일을 못 넣었어. 다시 시도해 봐.', 'error'); return; }
      if (input.value.trim() === line) input.value = ''; // 그 사이에 다음 것을 적기 시작했으면 그대로 둔다
      plain = false;
      ui.clear(hint); hint.classList.add('hidden');
      if (input.value) readHint();
      const due = res && res.item && res.item.due;
      toast(due ? '할 일에 적었어. ' + dueLabel(due, now()) + '에 챙길게!' : '할 일에 적었어!');
      showing = 'open';
      load();
      input.focus();
    }

    // 답이 뽑아 준 할 일을 한꺼번에. 날짜와 고객은 메인이 줄에서 읽는다(line).
    async function addFrom(todos) {
      if (!api || !api.todo) return false;
      let added = 0; let failed = '';
      for (const todo of todos) { const res = await api.todo.add(todo); if (res && res.ok === false) failed = res.error || '할 일을 못 넣었어.'; else added += 1; }
      if (!added) toast(failed, 'error');
      else toast(todos.length > 1 ? '할 일 ' + added + '개를 넣었어.' + (failed ? ' 나머지는 못 넣었어.' : '') : '할 일에 적어뒀어: ' + (todos[0].title || todos[0].line), failed ? 'warn' : undefined, { label: '보기', onClick: opts.onOpen });
      load();
      if (opts.onAdded) opts.onAdded();
      return added > 0;
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); add(); });
    input.addEventListener('input', () => { if (!input.value.trim()) plain = false; clearTimeout(hintTimer); hintTimer = setTimeout(readHint, opts.hintMs === undefined ? HINT_MS : opts.hintMs); });
    doneBtn.addEventListener('click', () => { showing = showing === 'open' ? 'done' : 'open'; load(); });

    return {
      load: load,
      addFrom: addFrom,
      shown: flush,
      // 찾기에서 고른 할 일로 간다. 끝낸 것이면 끝낸 목록을 연다.
      reveal: (id, status) => { found = id; showing = status === 'done' ? 'done' : 'open'; return load(); }
    };
  }

  const exported = { createTodosController: createTodosController, groupTodos: groupTodos, dueLabel: dueLabel, moveTo: moveTo };
  if (root && typeof root === 'object') root.CEmongChatTodos = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
