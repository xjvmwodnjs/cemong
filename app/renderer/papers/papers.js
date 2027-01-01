/* 뒤에서 쓰는 문서를 보는 창. 보기만 하고, 고치는 것은 대화창에서 말로 한다. 그림 파일이나 문서 속 주소는 불러오지 않고 글만 그린다(main의 papers/desk.js) */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const NUMBER = /^[-+]?[\d,]+(?:\.\d+)?%?$/;
  const column = (i) => (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
  const rich = (b) => (b.runs && b.runs.length ? b.runs.map((r) => (r.b ? ui.el('strong', { text: r.text }) : r.i ? ui.el('em', { text: r.text }) : ui.el('span', { text: r.text }))) : [ui.el('span', { text: b.text || '' })]);
  const cell = (tag, value) => ui.el(tag, { text: value, className: NUMBER.test(value) ? 'is-number' : '' });

  function table(b) {
    const rows = b.rows || []; const head = b.head === false ? [] : rows.slice(0, 1); const wide = Math.max(0, ...rows.map((r) => r.length));
    const line = (r, tag) => ui.el('tr', null, ...Array.from({ length: wide }, (_, i) => cell(tag, String(r[i] ?? ''))));
    return ui.el('div', { className: 'paper-scroll' }, ui.el('table', { className: 'paper-table' }, head.length ? ui.el('thead', null, line(head[0], 'th')) : null, ui.el('tbody', null, ...rows.slice(head.length).map((r) => line(r, 'td')))));
  }
  function sheet(b) {
    const rows = b.rows || []; const wide = Math.max(1, ...rows.map((r) => r.length));
    return ui.el('div', { className: 'paper-sheet' }, ui.el('table', { className: 'paper-table' },
      ui.el('thead', null, ui.el('tr', null, ui.el('th', { className: 'is-index', text: '' }), ...Array.from({ length: wide }, (_, i) => ui.el('th', { text: column(i) })))),
      ui.el('tbody', null, ...rows.map((r, n) => ui.el('tr', null, ui.el('th', { className: 'is-index', text: String(n + 1) }), ...Array.from({ length: wide }, (_, i) => cell('td', String(r[i] ?? ''))))))),
    b.cut ? ui.el('p', { className: 'paper-note', text: '뒤가 더 있어. 여기에는 앞부분만 보여.' }) : null);
  }
  // 글 조각들을 차례로. 번호 목록은 이어지는 동안만 센다
  function flow(blocks) {
    const count = [0, 0, 0];
    return blocks.map((b) => {
      const level = Math.max(0, Math.min(2, b.level || 0));
      if (b.type !== 'li') count.fill(0);
      if (b.type === 'h') return ui.el('h' + Math.min(5, (b.level || 1) + 1), null, ...rich(b));
      if (b.type === 'table') return table(b);
      if (b.type === 'note') return ui.el('p', { className: 'paper-note', text: b.text });
      if (b.type !== 'li') return ui.el('p', null, ...rich(b));
      count.fill(0, level + 1); count[level] += 1;
      const item = ui.el('div', { className: 'paper-li is-' + level }, ui.el('span', null, ...rich(b)));
      if (b.ordered) item.setAttribute('data-n', String(count[level]));
      return item;
    });
  }
  const slide = (b) => ui.el('section', { className: 'paper-slide', 'aria-label': b.n + '쪽' }, ui.el('div', { className: 'paper-slide-no', text: b.n + '쪽' }), b.title ? ui.el('h2', { text: b.title }) : null, ...flow(b.blocks || []));

  // 지금 모습에 맞는 말: 쓰는 중, 저장 전, 저장함
  function stepText(v) {
    if (v.running) return v.step || '쓰는 중';
    if (v.dirty) return '아직 저장하지 않았어.';
    return v.saved ? '저장했어.' : '아직 고친 곳이 없어.';
  }

  function createPaperView(opts) {
    const { api, doc } = opts; const $ = (id) => doc.getElementById(id); const body = $('paperBody');
    let tab = 0; let last = ''; let id = ''; let asking = false; let again = false;
    function actions(v) {
      const box = $('paperActions'); ui.clear(box);
      const button = (text, main, onClick) => box.appendChild(ui.el('button', { type: 'button', className: 'btn btn-sm' + (main ? ' btn-primary' : ''), text: text, onClick: onClick }));
      const go = async (what, sure) => { const r = await api[what](sure); if (!r || r.ok) return; $('paperStep').textContent = r.error; if (r.sealed) { ui.clear(box); button('그래도 저장', false, () => go('save', true)); button('그만두기', true, () => refresh()); } };
      if (v.dirty && !v.running) button('저장', true, () => go('save'));
      if (!v.saved) return;
      button('문서 열기', true, () => go('launch')); button('폴더에서 보기', false, () => go('reveal'));
    }
    function paint(blocks) {
      const sheets = blocks.filter((b) => b.type === 'sheet'); const tabs = $('paperTabs'); ui.clear(tabs); tabs.classList.toggle('hidden', sheets.length < 2);
      tab = Math.min(tab, Math.max(0, sheets.length - 1));
      if (sheets.length > 1) sheets.forEach((s, i) => tabs.appendChild(ui.el('button', { type: 'button', className: 'paper-tab', 'aria-pressed': String(i === tab), title: s.name, text: s.name, onClick: () => { tab = i; paint(blocks); tabs.children[i].focus(); } })));
      const near = body.scrollHeight - body.scrollTop - body.clientHeight < 60; const at = body.scrollTop; // 맨 아래를 보고 있었으면 새로 쓰는 글을 따라간다
      ui.clear(body);
      if (!blocks.length) body.appendChild(ui.el('p', { className: 'paper-empty', text: '아직 쓴 것이 없어. 쓰는 대로 여기에 보여 줄게.' }));
      else if (sheets.length) body.appendChild(sheet(sheets[tab]));
      else if (blocks[0].type === 'slide') body.append(...blocks.map((b) => (b.type === 'slide' ? slide(b) : ui.el('p', { className: 'paper-note', text: b.text }))));
      else body.appendChild(ui.el('article', { className: 'paper-page' }, ...flow(blocks)));
      body.scrollTop = near && at > 0 ? body.scrollHeight : at;
    }
    function draw(v) {
      if (!v || !v.on) { $('paperName').textContent = '문서'; $('paperStep').textContent = '지금 쓰고 있는 문서가 없어. 대화창에 "보고서 만들어 줘"라고 말해 봐.'; $('paperStep').classList.remove('is-busy'); actions({}); $('paperDid').classList.add('hidden'); last = ''; ui.clear($('paperTabs')); ui.clear(body); return; }
      if (v.id !== id) { id = v.id; tab = 0; last = ''; body.scrollTop = 0; }
      $('paperName').textContent = v.name; doc.title = v.name + ' · CE몽이 쓰는 문서';
      $('paperStep').textContent = stepText(v); $('paperStep').classList.toggle('is-busy', v.running === true); actions(v);
      const did = v.did || []; $('paperDid').classList.toggle('hidden', !did.length); $('paperDidTitle').textContent = '고친 것 ' + did.length + '가지'; ui.clear($('paperDidList')); did.forEach((d) => $('paperDidList').appendChild(ui.el('li', { text: d })));
      const key = JSON.stringify(v.blocks || []); if (key !== last) { last = key; paint(v.blocks || []); }
    }
    // 쓰는 동안 소식이 잇달아 온다. 한 번에 하나씩만 물어보고, 그사이 온 것은 마지막 한 번으로 합친다
    async function refresh() {
      if (asking) { again = true; return; }
      asking = true;
      try { do { again = false; const r = await api.view(); draw(r && r.ok ? r.item : null); } while (again); } finally { asking = false; }
    }
    return { refresh: refresh, draw: draw };
  }

  const exported = { createPaperView: createPaperView, stepText: stepText, column: column };
  root.CEmongPaperView = exported;
  if (root.cemong && root.cemong.papers && root.document && root.document.getElementById('paperBody')) {
    const view = createPaperView({ api: root.cemong.papers, doc: root.document });
    root.cemong.on('papers:state', () => { void view.refresh(); });
    void view.refresh();
  }
})(window);
