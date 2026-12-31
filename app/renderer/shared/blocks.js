/* 내용 조각 넷(글, 줄 목록, 고르기, 적는 칸)을 그린다. 카드와 답이 함께 쓴다.
   줄 목록은 무엇이 들었는지 보고 목록·날짜별·막대·표·한 건 자세히 가운데 맞는 모양을 고른다(shape.js의 planRows). */
(function (root) {
  'use strict';

  const DONE_MS = 1800;
  const shape = () => root.CEmongShape || require('./shape');
  const pile = () => root.CEmongPile || require('./pile');

  // 화면을 보고 있는 동안만 바뀌었다가 돌아오는 단추. 복사에 쓴다.
  function copyBtn(ctx, textOf) {
    const btn = ctx.ui.el('button', { type: 'button', className: 'link-btn blk-copy', text: '엑셀용 복사', title: '엑셀에 붙이면 칸이 나뉘어 들어가', onClick: async () => {
      const res = await Promise.resolve(ctx.copy(textOf())).catch(() => ({ ok: false }));
      btn.textContent = res && res.ok === false ? '복사하지 못했어' : '복사했어';
      setTimeout(() => { btn.textContent = '엑셀용 복사'; }, DONE_MS);
    } });
    return btn;
  }

  // 표. 머리글을 누르면 차례가 바뀌고, 길면 접고, 첫 칸은 옆으로 밀어도 남는다. 답 속의 표도 이것으로 다시 짠다.
  // rowNode(row): <tr>, headOf(column): 머리글 안에 넣을 것, group: 묶을 칸
  function table(ctx, t) {
    const { ui } = ctx; const S = shape();
    const most = S.AMOUNT.tableFold;
    let by = null; let down = false; let all = Boolean(t.all);
    const body = ui.el('tbody');
    const more = ui.el('button', { type: 'button', className: 'link-btn pile-more', onClick: () => { all = !all; paint(); } });
    const heads = t.columns.map((c) => {
      const sort = ui.el('button', { type: 'button', className: 'blk-sort', title: '눌러서 차례 바꾸기', onClick: () => { if (by !== c) { by = c; down = false; } else if (!down) down = true; else { by = null; down = false; } paint(); } },
        t.headOf ? t.headOf(c) : ui.el('span', { text: c.label }), ui.el('span', { className: 'blk-arrow', 'aria-hidden': 'true' }));
      return ui.el('th', { className: ['number', 'percent'].includes(c.kind) ? 'is-num' : '' }, t.rows.length > 2 ? sort : t.headOf ? t.headOf(c) : c.label);
    });
    function paint() {
      ui.clear(body);
      const groups = t.group ? S.byValue(t.rows, (r) => r[t.group.key]) : [{ label: '', items: t.rows }];
      let left = all || t.rows.length <= most + 2 ? t.rows.length : most;
      for (const g of groups) {
        if (left <= 0) break;
        if (g.label) body.appendChild(ui.el('tr', { className: 'blk-table-group' }, ui.el('th', { colspan: String(t.columns.length + (t.extra ? 1 : 0)), text: g.label + ' ' + g.items.length })));
        for (const r of (by ? S.sortRows(g.items, by, down) : g.items).slice(0, left)) body.appendChild(t.rowNode(r));
        left -= g.items.length;
      }
      heads.forEach((th, i) => { const on = t.columns[i] === by; if (on) th.setAttribute('aria-sort', down ? 'descending' : 'ascending'); else th.removeAttribute('aria-sort'); });
      more.textContent = all ? '접기' : (t.rows.length - most) + '줄 더 보기';
      more.classList.toggle('hidden', t.rows.length <= most + 2 || Boolean(t.all));
    }
    paint();
    return ui.el('div', { className: 'blk-table-box' },
      ui.el('div', { className: 'md-table-wrap blk-table-wrap', tabindex: '0', role: 'region', 'aria-label': t.label || '표' },
        ui.el('table', { className: 'md-table blk-table' + (t.columns.length > 2 ? ' is-pinned' : '') }, ui.el('thead', null, ui.el('tr', null, ...heads, t.extra ? ui.el('th', { 'aria-label': '단추' }) : null)), body)),
      ui.el('div', { className: 'blk-foot' }, more, t.rows.length > 1 && ctx.copy ? copyBtn(ctx, () => S.toTsv(by ? S.sortRows(t.rows, by, down) : t.rows, t.columns)) : null));
  }

  // 답 속에 이미 그려진 표를 위의 표로 바꾼다. 칸 안의 굵은 글씨 같은 꾸밈은 그대로 옮긴다.
  function dress(ctx, wrap) {
    const old = wrap.querySelector('table'); const { ui } = ctx; const S = shape();
    const heads = Array.from(old ? old.querySelectorAll('th') : []); const lines = Array.from(old ? old.querySelectorAll('tbody tr') : []);
    if (heads.length < 2 || lines.length < 2) return;
    const made = new Map(lines.map((tr) => [Object.fromEntries(Array.from(tr.children).map((td, i) => ['c' + i, td.textContent])), tr]));
    const rows = [...made.keys()];
    const columns = heads.map((th, i) => ({ key: 'c' + i, label: th.textContent, kind: S.kindOf(rows.map((r) => r['c' + i]), th.textContent) }));
    for (const tr of lines) columns.forEach((c, i) => { if (tr.children[i] && (c.kind === 'number' || c.kind === 'percent')) tr.children[i].classList.add('is-num'); });
    const headOf = (c) => ui.el('span', null, ...Array.from(heads[columns.indexOf(c)].childNodes));
    wrap.replaceWith(table(ctx, { columns: columns, rows: rows, rowNode: (r) => made.get(r), headOf: headOf }));
  }

  const tagOf = (ui, value) => { const S = shape(); const tone = S.toneOf(value); return S.say(value) ? ui.el('span', { className: 'blk-tag' + (tone ? ' is-' + tone : ''), text: S.say(value) }) : null; };

  // 한 건 자세히: 칸 이름과 값. 긴 글은 이름 아래에 풀어 놓는다.
  function facts(ctx, row, columns) {
    const { ui } = ctx; const S = shape(); const list = ui.el('dl', { className: 'blk-facts' });
    for (const c of columns) {
      const text = S.cell(row[c.key], c.kind, ctx.now()); if (!text) continue;
      const long = text.length > 40 || text.includes('\n');
      list.appendChild(ui.el('div', { className: 'blk-fact' + (long ? ' is-long' : '') }, ui.el('dt', { text: c.label }), ui.el('dd', null, S.toneOf(row[c.key]) ? tagOf(ui, row[c.key]) : text)));
    }
    return list;
  }

  function rowsBlock(ctx, block) {
    const { ui } = ctx; const S = shape(); const now = ctx.now();
    const plan = S.planRows(block, Math.min(root.innerWidth || 760, 760) - 64); const { title } = plan; const rows = block.rows || [];
    const box = ui.el('div', { className: 'blk blk-rows is-' + (plan.as || 'list') });
    if (block.title) box.appendChild(ui.el('h4', { className: 'blk-title', text: block.title }));
    if (!rows.length || !title) { box.appendChild(ui.el('p', { className: 'sub-empty', text: '아직 아무것도 없어.' })); return box; }
    const btns = (r) => (block.rowButtons || []).filter((b) => S.say(r[b.value])).map((b) => ctx.action({ id: b.id, label: b.label, value: S.say(r[b.value]) }, true));
    const every = plan.columns.concat(plan.same); // 자세히 볼 때는 뺐던 칸도 보여 준다
    const group = plan.columns.find((c) => c.key === block.group);

    if (plan.as === 'facts') {
      for (const r of rows) { const own = btns(r); box.appendChild(facts(ctx, r, every)); if (own.length) box.appendChild(ui.el('div', { className: 'blk-row-btns' }, ...own)); }
      return box;
    }

    // 글이 길어 다 못 보인 줄은 제목을 누르면 그 자리에서 펼친다.
    const hides = (r) => every.some((c) => S.say(r[c.key]).length > 60);
    function openable(r, name, spot) {
      if (!hides(r)) return ui.el('span', { className: 'blk-name', text: name });
      const btn = ui.el('button', { type: 'button', className: 'blk-name blk-open', 'aria-expanded': 'false', text: name, onClick: () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(open)); spot(open ? facts(ctx, r, every.filter((c) => c !== title)) : null);
      } });
      return btn;
    }

    const bars = plan.bar ? rows.map((r) => r[plan.bar.key]) : [];
    const right = plan.as === 'time' ? plan.due : plan.date;
    const rest = plan.others.filter((c) => c !== right && c !== plan.tag && c !== plan.sub && c !== group && !(plan.as === 'bars' && c === plan.bar));
    function line(r, g) {
      const detail = ui.el('div', { className: 'blk-detail' });
      const sub = [plan.sub && plan.sub !== group ? S.cell(r[plan.sub.key], plan.sub.kind, now) : '', ...rest.map((c) => { const v = S.cell(r[c.key], c.kind, now); return v && c.label + ' ' + v; })].filter(Boolean).join(' · ');
      const percent = plan.as === 'bars' ? S.percentOf(r[plan.bar.key], bars) : null;
      const fill = percent === null ? null : ui.el('span', { className: 'blk-bar-fill' }); if (fill) fill.style.width = percent + '%';
      const own = btns(r);
      return ui.el('div', { className: 'blk-row' },
        ui.el('div', { className: 'blk-line' },
          ui.el('div', { className: 'blk-main' }, openable(r, S.say(r[title.key]) || '이름 없음', (node) => detail.replaceChildren(...(node ? [node] : []))), sub ? ui.el('span', { className: 'blk-sub', text: sub }) : null),
          plan.tag && plan.tag !== group ? tagOf(ui, r[plan.tag.key]) : null,
          percent === null ? null : ui.el('span', { className: 'blk-num', text: Math.round(percent) + '%' }),
          right && S.say(r[right.key]) ? ui.el('span', { className: 'blk-when' + (g && g.id === 'late' && plan.as === 'time' ? ' is-late' : ''), text: S.cell(r[right.key], 'date', now) }) : null, own.length === 1 ? own[0] : null),
        fill ? ui.el('div', { className: 'blk-bar', 'aria-hidden': 'true' }, fill) : null,
        detail, own.length > 1 ? ui.el('div', { className: 'blk-row-btns' }, ...own) : null);
    }

    const columns = plan.columns.filter((c) => c !== group);
    function rowNode(r) {
      let opened = null; const own = btns(r);
      const tr = ui.el('tr', null, ...columns.map((c) => ui.el('td', { className: ['number', 'percent'].includes(c.kind) ? 'is-num' : c === title ? 'is-title' : c.kind === 'long' ? 'is-long' : 'is-short' },
        c === title ? openable(r, S.cell(r[c.key], c.kind, now), (node) => {
          if (opened) opened.remove(); opened = null;
          if (node) { opened = ui.el('tr', { className: 'blk-table-detail' }, ui.el('td', { colspan: String(columns.length + (own.length ? 1 : 0)) }, node)); tr.after(opened); }
        }) : c.kind === 'tag' && (c.status || S.toneOf(r[c.key])) ? tagOf(ui, r[c.key]) : c.kind === 'long' ? ui.el('span', { className: 'blk-clip', text: S.say(r[c.key]) }) : S.cell(r[c.key], c.kind, now))),
      block.rowButtons && block.rowButtons.length ? ui.el('td', { className: 'blk-td-btns' }, ...own) : null);
      return tr;
    }

    // 끝난 것은 기한이 지났어도 밀린 것이 아니다. 맨 뒤에 따로 모은다.
    function byDue(list) {
      const over = plan.tag ? list.filter((r) => S.toneOf(r[plan.tag.key]) === 'good') : [];
      return S.byTime(list.filter((r) => !over.includes(r)), (r) => S.toDate(r[plan.due.key]), now).concat(over.length ? [{ id: 'done', label: '끝난 것', items: over }] : []);
    }
    const holder = ui.el('div', { className: 'pile' });
    const facet = group || plan.tag;
    pile().createPile({
      ui: ui, holder: holder, rowOf: line, textOf: (r) => every.map((c) => S.say(r[c.key])).join(' '),
      facetOf: facet ? (r) => r[facet.key] : null,
      groupsOf: group ? (list) => S.byValue(list, (r) => r[group.key]) : plan.as === 'time' ? byDue : null,
      bodyOf: plan.as === 'table' ? (list, word) => table(ctx, { columns: columns, rows: list, rowNode: rowNode, group: group, all: Boolean(word), extra: Boolean(block.rowButtons && block.rowButtons.length), label: block.title }) : null
    }).set(rows);
    box.appendChild(holder);

    const total = Number(block.total) || rows.length;
    const same = plan.same.map((c) => c.label + ' ' + S.cell(rows[0][c.key], c.kind, now)).join(' · ');
    const copies = plan.as !== 'table' && rows.length > 2 && ctx.copy;
    if (same || total > rows.length || copies) box.appendChild(ui.el('div', { className: 'blk-foot' },
      ui.el('span', { className: 'blk-note', text: [total > rows.length ? '모두 ' + total.toLocaleString('ko-KR') + '건 가운데 ' + rows.length + '건' : '', same && '모두 같은 것: ' + same].filter(Boolean).join(' · ') }),
      copies ? copyBtn(ctx, () => S.toTsv(rows, every)) : null));
    return box;
  }

  function pickBlock(ctx, block) {
    const { ui } = ctx; const chosen = new Set();
    const box = ui.el('div', { className: 'blk blk-pick', role: 'group', 'aria-label': block.ask || '고르기' });
    if (block.ask) box.appendChild(ui.el('p', { className: 'blk-ask', text: block.ask }));
    const inside = (o) => [ui.el('span', { className: 'blk-opt-text' }, ui.el('span', { className: 'blk-opt-label', text: o.label }), o.sub ? ui.el('span', { className: 'blk-opt-sub', text: o.sub }) : null)];
    // 하나만 고르는 것은 누르면 바로 한다. 고르고 또 확인을 누르게 하지 않는다.
    if (!block.many) {
      box.appendChild(ui.el('div', { className: 'blk-opts' }, ...block.options.map((o) => ui.el('button', { type: 'button', className: 'blk-opt fcard-btn', onClick: (e) => ctx.press({ id: block.button.id, label: block.button.label, value: o.value }, e.currentTarget || e.target) }, ...inside(o)))));
      return box;
    }
    const go = ui.el('button', { type: 'button', className: 'fcard-btn is-main', disabled: true, onClick: () => chosen.size && ctx.press({ id: block.button.id, label: block.button.label, value: block.options.filter((o) => chosen.has(o)).map((o) => o.value) }, go) }, block.button.label);
    const name = () => { go.disabled = !chosen.size; go.textContent = block.button.label + (chosen.size ? ' (' + chosen.size + ')' : ''); };
    box.appendChild(ui.el('div', { className: 'blk-opts' }, ...block.options.map((o) => {
      const tick = ui.el('input', { type: 'checkbox', className: 'blk-tick', onChange: () => { if (tick.checked) chosen.add(o); else chosen.delete(o); name(); } });
      return ui.el('label', { className: 'blk-opt' }, tick, ...inside(o));
    })));
    box.appendChild(ui.el('div', { className: 'fcard-actions' }, go));
    return box;
  }

  let seq = 0;
  // 적는 칸 하나. { node, get, ok }
  function field(ctx, f) {
    const { ui } = ctx; const id = 'blk-field-' + (++seq); const first = f.value === null || f.value === undefined ? '' : f.value;
    const wrap = (input, inline) => ui.el('div', { className: 'blk-field' + (inline ? ' is-inline' : '') },
      ui.el('label', { for: id, className: 'blk-field-label' }, f.label, f.required ? ui.el('span', { className: 'blk-must', text: ' 꼭' }) : null), input, f.hint ? ui.el('span', { className: 'blk-hint', text: f.hint }) : null);
    if (f.kind === 'yesno') { const tick = ui.el('input', { id: id, type: 'checkbox', className: 'blk-tick', checked: first === true || first === '예' }); return { node: wrap(tick, true), get: () => tick.checked, focus: () => tick.focus() }; }
    if (f.kind === 'choice' && f.options.length <= 4) {
      let value = String(first);
      const btns = f.options.map((o) => ui.el('button', { type: 'button', className: 'pile-chip', text: o, onClick: () => { value = value === o && !f.required ? '' : o; paint(); } }));
      const paint = () => btns.forEach((b, i) => { b.classList.toggle('is-on', f.options[i] === value); b.setAttribute('aria-pressed', String(f.options[i] === value)); });
      paint();
      const node = ui.el('div', { className: 'blk-field', role: 'group', 'aria-label': f.label }, ui.el('span', { className: 'blk-field-label' }, f.label, f.required ? ui.el('span', { className: 'blk-must', text: ' 꼭' }) : null), ui.el('div', { className: 'pile-chips' }, ...btns), f.hint ? ui.el('span', { className: 'blk-hint', text: f.hint }) : null);
      return { node: node, get: () => value, focus: () => btns[0].focus() };
    }
    const input = f.kind === 'choice' ? ui.el('select', { id: id, className: 'select' }, ...(f.required && first ? [] : [ui.el('option', { value: '', text: '고르기' })]), ...f.options.map((o) => ui.el('option', { value: o, text: o })))
      : f.kind === 'long' ? ui.el('textarea', { id: id, className: 'textarea', rows: '3', maxlength: '2000' })
        : ui.el('input', Object.assign({ id: id, type: f.kind === 'date' ? 'date' : 'text', max: f.kind === 'date' ? '9999-12-31' : null, className: 'input', maxlength: '2000', autocomplete: 'off' }, f.kind === 'number' ? { inputmode: 'decimal' } : {}));
    input.value = String(first);
    return { node: wrap(input), get: () => input.value.trim(), focus: () => input.focus(), bad: (v) => (f.kind === 'number' && v && !Number.isFinite(Number(v.replace(/,/g, ''))) ? '"' + f.label + '"에는 숫자를 적어 줘.' : '') };
  }
  function formBlock(ctx, block) {
    const { ui } = ctx; const parts = block.fields.map((f) => [f, field(ctx, f)]);
    const note = ui.el('p', { className: 'fcard-status is-error hidden', role: 'alert' });
    const go = ui.el('button', { type: 'submit', className: 'fcard-btn is-main', text: block.button.label });
    return ui.el('form', { className: 'blk blk-form', novalidate: 'novalidate', onSubmit: (e) => {
      e.preventDefault();
      const value = Object.fromEntries(parts.map(([f, p]) => [f.id, p.get()]));
      const wrong = parts.map(([f, p]) => [f.required && value[f.id] === '' ? '"' + f.label + '" 칸을 채워 줘.' : p.bad ? p.bad(value[f.id]) : '', p]).find(([text]) => text);
      note.textContent = wrong ? wrong[0] : ''; note.classList.toggle('hidden', !wrong);
      if (wrong) { wrong[1].focus(); return; }
      ctx.press({ id: block.button.id, label: block.button.label, value: value }, go);
    } }, block.ask ? ui.el('p', { className: 'blk-ask', text: block.ask }) : null, ...parts.map(([, p]) => p.node), note, ui.el('div', { className: 'fcard-actions' }, go));
  }

  const textBlock = (ctx, block) => ctx.ui.el('div', { className: 'blk blk-text' }, ...String(block.text || '').split(/\n{2,}/).filter((p) => p.trim()).map((p) => ctx.ui.el('p', { className: 'fcard-text', text: p.trim() })));

  // opts: { ui, now, copy(text), press(button, el), action(button, small) }. 모르는 조각은 그리지 않는다(새 기능을 옛 틀에서 연 때).
  function render(block, opts) {
    const o = opts || {}; const ui = o.ui || root.CEmongUI;
    const press = o.press || (() => {});
    const ctx = { ui: ui, now: o.now || (() => new Date()), copy: o.copy || null, press: press,
      action: o.action || ((b) => ui.el('button', { type: 'button', className: 'fcard-btn fcard-btn-sm', text: b.label, onClick: (e) => press(b, e.currentTarget || e.target) })) };
    const draw = { text: textBlock, rows: rowsBlock, pick: pickBlock, form: formBlock }[block && block.type];
    return draw ? draw(ctx, block) : null;
  }
  // 다 그려진 답 속의 표를 접고, 차례를 바꾸고, 복사할 수 있게 한다.
  function dressTables(holder, opts) {
    const o = opts || {}; const ctx = { ui: o.ui || root.CEmongUI, now: o.now || (() => new Date()), copy: o.copy || null };
    for (const wrap of Array.from(holder.querySelectorAll('.md-table-wrap'))) dress(ctx, wrap);
  }

  const exported = { render: render, dressTables: dressTables };
  if (root && typeof root === 'object') root.CEmongBlocks = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
