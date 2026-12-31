/* 얼마나 쌓이든 보기 편한 목록. 할 일, 자료, 카드, 답이 모두 이것을 쓴다.
   적으면 다 보이고, 많아지면 묶음마다 접고, 더 많아지면 거르는 칸과 고르는 단추가 생긴다(기준은 shape.js의 AMOUNT). */
(function (root) {
  'use strict';

  const shape = () => root.CEmongShape || require('./shape');

  // rowOf(item) 한 줄, groupsOf(items) 묶음, textOf(item) 거를 때 볼 글, facetOf(item) 고르는 단추의 값.
  // bodyOf(items, word)를 주면 줄 목록 대신 그것을 그린다(표). 거르는 칸과 고르는 단추는 똑같이 붙는다.
  function createPile(opts) {
    const { ui, holder, rowOf } = opts;
    const S = shape();
    const amount = Object.assign({}, S.AMOUNT, opts.amount);
    const textOf = opts.textOf || ((x) => String(x));
    let items = [];
    let word = '';
    let facet = '';
    const opened = new Set(); // 펼친 묶음. 다시 그려도 그대로 둔다

    const tools = ui.el('div', { className: 'pile-tools hidden' });
    const chips = ui.el('div', { className: 'pile-chips hidden', role: 'group', 'aria-label': '골라 보기' });
    const search = ui.el('input', { type: 'search', className: 'input pile-find hidden', placeholder: '이 안에서 찾기', 'aria-label': '이 안에서 찾기', onInput: () => { word = search.value.trim().toLowerCase(); paint(); } });
    const body = ui.el('div', { className: 'pile-body' });
    tools.appendChild(chips); tools.appendChild(search);
    holder.replaceChildren(tools, body);

    function paintTools() {
      const found = opts.facetOf ? S.facets(items, opts.facetOf) : [];
      if (!found.some((f) => f.label === facet)) facet = '';
      ui.clear(chips);
      const chip = (label, count, value) => ui.el('button', { type: 'button', className: 'pile-chip' + (facet === value ? ' is-on' : ''), 'aria-pressed': String(facet === value), onClick: () => { facet = facet === value ? '' : value; paintTools(); paint(); } },
        ui.el('span', { text: label }), ui.el('span', { className: 'pile-chip-count', text: String(count) }));
      if (found.length) { chips.appendChild(chip('전체', items.length, '')); for (const f of found) chips.appendChild(chip(f.label, f.count, f.label)); }
      chips.classList.toggle('hidden', !found.length);
      const many = opts.findable !== false && (items.length > amount.filter || Boolean(word));
      search.classList.toggle('hidden', !many);
      if (!many) { word = ''; search.value = ''; }
      tools.classList.toggle('hidden', !found.length && !many);
    }

    function paint() {
      ui.clear(body);
      const words = word.split(/\s+/).filter(Boolean);
      const shown = items.filter((x) => (!facet || S.say(opts.facetOf(x)) === facet) && words.every((w) => textOf(x).toLowerCase().includes(w)));
      if (!shown.length) { body.appendChild(ui.el('p', { className: 'sub-empty', text: items.length ? '여기에는 맞는 것이 없어.' : opts.empty || '아직 아무것도 없어.' })); return; }
      if (opts.bodyOf) { body.appendChild(opts.bodyOf(shown, word)); return; }
      const groups = opts.groupsOf ? opts.groupsOf(shown) : [{ id: 'all', label: '', items: shown }];
      // 모두 합쳐 적으면 접지 않는다. 거르고 있을 때도 접지 않는다(찾는 중이다). 하나만 남기고 접지는 않는다.
      const folds = shown.length > amount.all && !word;
      for (const g of groups) {
        const most = !folds || opened.has(g.id) || g.items.length <= amount.fold + 2 ? g.items.length : amount.fold;
        const list = ui.el('div', { className: 'pile-list', role: 'list' }, ...g.items.slice(0, most).map((x) => { const node = rowOf(x, g); if (node.setAttribute) node.setAttribute('role', 'listitem'); return node; }));
        body.appendChild(ui.el('section', { className: 'pile-group is-' + g.id },
          g.label ? ui.el('h3', { className: 'pile-head' }, ui.el('span', { text: g.label }), ui.el('span', { className: 'pile-count', text: String(g.items.length) })) : null,
          list,
          most < g.items.length ? ui.el('button', { type: 'button', className: 'link-btn pile-more', text: (g.items.length - most) + '개 더 보기', onClick: () => { opened.add(g.id); paint(); } })
            : folds && opened.has(g.id) && g.items.length > amount.fold + 2 ? ui.el('button', { type: 'button', className: 'link-btn pile-more', text: '접기', onClick: () => { opened.delete(g.id); paint(); } }) : null));
      }
    }

    return {
      set(next) { items = next || []; paintTools(); paint(); },
      // 접히거나 걸러져 안 보이는 것도 보이게 한다(찾기에서 골랐을 때)
      reveal(test) { word = ''; search.value = ''; facet = ''; const hit = items.find(test); if (!hit) return false; for (const g of opts.groupsOf ? opts.groupsOf(items) : [{ id: 'all', items }]) if (g.items.includes(hit)) opened.add(g.id); paintTools(); paint(); return true; }
    };
  }

  const exported = { createPile: createPile };
  if (root && typeof root === 'object') root.CEmongPile = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
