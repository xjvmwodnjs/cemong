/* 한눈에 보기: 붙인 자료 하나가 무엇이고 언제까지이고 할 일이 무엇인지. AI를 기다리지 않고 바로 보이며, 고른 할 일은 한 번에 담는다(ingest/glance.js) */
(function (root) {
  'use strict';

  const MANY = [
    { label: '한꺼번에 요약', prompt: '붙인 자료들을 각각 두 줄로 요약하고, 모두 합쳐 중요한 것 세 가지를 알려 줘.' },
    { label: '서로 다른 점', prompt: '붙인 자료들에서 서로 다른 점만 표로 정리해 줘.' },
    { label: '할 일 모두 뽑기', prompt: '붙인 자료들에서 내가 해야 할 일을 모두 모아 기한 차례로 뽑아줘.' }
  ];

  // opts: { ui, api, box, onAddTodos(rows) → 담겼으면 true, onChange() }
  function createGlance(opts) {
    const { ui, api, box } = opts;
    const known = new Map(); // 자료 번호 → 읽은 것. 읽는 중이거나 못 읽었으면 null
    const off = new Map(); // 자료 번호 → 빼기로 한 할 일의 이름
    let drawn = null;

    async function load(id, again) {
      if ((known.has(id) && !again) || !api || !api.feed || !api.feed.glance) return;
      if (!known.has(id)) known.set(id, null);
      const res = await api.feed.glance(id).catch(() => null);
      if (!res || res.ok === false || !res.item) return;
      known.set(id, res.item);
      if (opts.onChange) opts.onChange();
    }

    function todoBox(id, g) {
      const skip = off.get(id) || new Set(); off.set(id, skip);
      const picked = () => g.todos.filter((t) => !skip.has(t.title));
      const go = ui.el('button', { type: 'button', className: 'btn btn-sm btn-primary glance-go', onClick: async () => {
        go.disabled = true;
        await opts.onAddTodos(picked().map((t) => ({ title: t.title, due: t.due, customer: t.customer, feedId: id })));
        drawn = null; await load(id, true); go.disabled = false;
      } });
      const sync = () => { const n = picked().length; go.textContent = n ? '할 일 ' + n + '개 담기' : '담을 것을 골라 줘'; go.disabled = !n; };
      const row = (t) => {
        const check = ui.el('input', { type: 'checkbox', onChange: () => { if (check.checked) skip.delete(t.title); else skip.add(t.title); sync(); } });
        check.checked = !skip.has(t.title);
        return ui.el('label', { className: 'glance-todo' }, check, ui.el('span', { className: 'glance-name', text: t.title }),
          ...(t.when ? [ui.el('span', { className: 'glance-when' + (t.late ? ' is-late' : ''), text: t.when + (t.late ? ' 지남' : '') })] : []));
      };
      sync();
      return ui.el('div', { className: 'glance-todos', role: 'group', 'aria-label': '할 일로 보이는 것' }, ...g.todos.map(row), go);
    }

    // 하나만 붙였을 때 그린다. 그 밖에는 비운다. 같은 것이면 다시 그리지 않는다(고르던 칸을 잃지 않게)
    function draw(ids) {
      const id = ids.length === 1 ? ids[0] : ''; const g = id ? known.get(id) : null;
      if (id) load(id);
      if (g === drawn) return;
      drawn = g;
      ui.clear(box);
      box.classList.toggle('hidden', !g || (!g.facts.length && !g.todos.length && !g.taken));
      if (!g) return;
      box.appendChild(ui.el('p', { className: 'glance-head' }, ui.el('b', { text: g.label }), ui.el('span', { text: g.facts.join(' · ') })));
      if (g.taken) box.appendChild(ui.el('p', { className: 'glance-done' }, ui.icon('check', 13), ui.el('span', { text: '여기서 나온 할 일 ' + g.taken + '개를 담아 뒀어.' })));
      if (g.todos.length) box.appendChild(todoBox(id, g));
    }

    // 붙인 것에 맞는 부탁 단추. 아직 읽는 중이거나 모르면 usual
    function asks(ids, usual) { if (ids.length > 1) return MANY; const g = ids.length ? known.get(ids[0]) : null; return g && g.asks.length ? g.asks : usual; }
    // 할 일이 바뀌었다(말풍선에서 담기, 되돌리기, 지우기). 보고 있는 것만 다시 읽고 나머지는 잊는다
    function stale(ids) { const id = ids.length === 1 ? ids[0] : ''; for (const key of [...known.keys()]) if (key !== id) known.delete(key); if (id) load(id, true); }
    return { draw: draw, asks: asks, stale: stale };
  }

  const exported = { createGlance: createGlance, MANY: MANY };
  if (root && typeof root === 'object') root.CEmongChatGlance = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
