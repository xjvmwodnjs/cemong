/* 답을 읽고 이어서 누를 수 있게 만든다: 고르라는 물음은 단추로, 뽑아 준 할 일은 한꺼번에 넣기, 긴 표는 접고 복사하기, 찾아온 자료는 펼쳐 보기 */
(function (root) {
  'use strict';

  const ITEM = /^\s*(?:[-*•]|\d{1,2}[.)])\s+(.+)$/;
  const ASKS = /(어느|어떤|무엇|무얼|뭐|몇|골라|고를|원하|할까|좋을까|맞을까|말해 ?줘|알려 ?줘|which|what)/i;
  const TODOS = /(할 일|해야 할 (?:일|것)|챙길 (?:일|것)|액션 ?아이템|action items?|to-?dos?)/i;
  const HAVE = /(남은|밀린|오늘|적어 ?둔|등록|현재|지금)\s*할 일/; // 이미 적혀 있는 할 일을 읊은 것. 또 넣게 하지 않는다
  const MOST = 6;

  const plain = (s) => s.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').replace(/[*_`~]/g, '').trim();
  // 코드 칸을 뺀 줄들. 빈 줄은 빈 글로 남긴다.
  function linesOf(text) {
    let fence = false;
    return String(text || '').split(/\r?\n/).filter((line) => { if (/^\s*```/.test(line)) { fence = !fence; return false; } return !fence; }).map((l) => l.trimEnd());
  }
  // 이어진 목록들. { items, before(바로 앞의 글줄), after(뒤의 글줄들) }
  function listsOf(text) {
    const lines = linesOf(text); const out = []; let now = null; let last = '';
    for (const line of lines) {
      const hit = ITEM.exec(line);
      if (hit) { if (!now) { now = { items: [], before: last, after: [] }; out.push(now); } if (/^\s{0,1}\S/.test(line)) now.items.push(hit[1]); continue; }
      if (!line.trim()) continue;
      for (const l of out) l.after.push(line);
      now = null; last = line;
    }
    return out;
  }

  // "어느 걸로 할까?" 하고 짧은 것들을 늘어놓았으면 그 이름들. 마지막 목록이고, 물음이 바로 앞이나 바로 뒤에 있을 때만.
  function choicesIn(text) {
    const list = listsOf(text).at(-1);
    if (!list || list.items.length < 2 || list.items.length > MOST || list.after.length > 2) return [];
    const asks = (line) => ASKS.test(line) && (/\?\s*$/.test(line) || /골라 ?(?:줘|봐|주세요)/.test(line));
    if (!asks(plain(list.before)) && !list.after.some((l) => asks(plain(l)))) return [];
    const names = list.items.map((it) => plain(it).split(/\s+[-–—]\s+|:\s|\s+\(/)[0].trim());
    return names.every((n) => n && n.length <= 30) && new Set(names).size === names.length ? names : [];
  }

  // 답이 뽑아 준 할 일. "- [ ] …"이거나, "할 일"이라고 적은 줄 바로 아래의 목록.
  function todosIn(text) {
    let before = ''; const boxes = []; let any = false;
    for (const line of linesOf(text)) {
      const box = /^\s*(?:[-*•]|\d{1,2}[.)])\s+\[ \]\s+(.+)$/.exec(line);
      if (box) { any = true; if (!HAVE.test(before)) boxes.push(box[1]); } else if (line.trim() && !ITEM.test(line)) before = line;
    }
    const list = any ? null : listsOf(text).find((l) => TODOS.test(l.before) && !HAVE.test(l.before) && l.before.length <= 40);
    return (list ? list.items.filter((it) => !/^\[x\]/i.test(it)) : boxes).map((it) => plain(it).slice(0, 200)).filter(Boolean).slice(0, 12);
  }

  // 도구가 찾아온 목록을 접힌 한 줄로 붙인다. 답은 짧게, 원래 자료는 누르면 전부.
  function viewsOf(views, opts) {
    const { ui } = opts; const blocks = root.CEmongBlocks;
    if (!Array.isArray(views) || !blocks) return [];
    return views.filter((v) => v && Array.isArray(v.rows) && v.rows.length).map((v) => {
      const box = ui.el('div', { className: 'view-box hidden' });
      const total = Math.max(Number(v.total) || 0, v.rows.length);
      const name = v.label || '찾은 자료';
      const btn = ui.el('button', { type: 'button', className: 'view-line', 'aria-expanded': 'false', onClick: () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(open)); box.classList.toggle('hidden', !open);
        if (open && !box.childElementCount) box.appendChild(blocks.render({ type: 'rows', rows: v.rows, columns: v.columns, title: '', group: '', as: '', rowButtons: [], total: total }, { ui: ui, copy: opts.copy }));
        if (open && opts.onScroll) opts.onScroll();
      } }, ui.icon('next', 13), ui.el('span', { text: name + ' ' + total.toLocaleString('ko-KR') + '건 펼쳐 보기' }));
      return ui.el('div', { className: 'view-item' }, btn, box);
    });
  }

  const exported = { choicesIn: choicesIn, todosIn: todosIn, viewsOf: viewsOf };
  if (root && typeof root === 'object') root.CEmongChatAnswer = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
