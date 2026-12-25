'use strict';
// 화면의 표를 사람이 보는 대로 줄과 칸으로 묶는다. 어느 줄의 단추인지 알아야 "E-202의 상세"를 누를 수 있다.
// 표의 줄 번호를 알려 주지 않는 프로그램도 많아서, 그때는 놓인 자리로 줄을 가른다.
const { plain } = require('./guard');
const MAX_ROWS = 40; const MAX_CELL = 80; const MAX_CHARS = 6000;
const ADDRESS = /^[A-Z]{1,3}\d{1,7}$/; // 엑셀의 칸 이름
const NOISE = /^(?:행 \d+|Row \d+|왼쪽 위 머리글 셀|Top Left Header Cell|모두 선택|Select All)$/;
const HEAD = new Set(['Header', 'HeaderItem']);
const MARK = { Button: '단추', SplitButton: '단추', Hyperlink: '링크', CheckBox: '체크', RadioButton: '하나 고르기', Edit: '입력칸', ComboBox: '고르는 칸', Spinner: '숫자칸', MenuItem: '메뉴' };

const short = (v) => { const t = plain(v).replace(/ ?\| ?/g, ' / '); return t.length > MAX_CELL ? `${t.slice(0, MAX_CELL)}…` : t; };
const mid = (r) => (r ? (r[1] + r[3]) / 2 : 0);
const inside = (a, b) => a && b && (b[0] + b[2]) / 2 >= a[0] && (b[0] + b[2]) / 2 <= a[2] && mid(b) >= a[1] && mid(b) <= a[3];
const area = (r) => (r ? (r[2] - r[0]) * (r[3] - r[1]) : 0);
const words = (i) => plain(i.cell && i.value ? i.value : i.name);

// 표 하나의 줄들. [{ row, cells: [{ col, text, rect, item, controls }] }]
function rowsOf(s, grid) {
  const all = s.items.filter((i) => i.grid === grid && !(HEAD.has(i.type) && NOISE.test(plain(i.name)))); const texts = (s.cells ?? []).filter((c) => c.grid === grid && !NOISE.test(plain(c.text)));
  // 줄 전체를 감싼 것은 칸이 아니다. 안에 든 칸이 없으면(메일 목록) 그 줄이 곧 한 칸이다.
  const holds = (i) => i.type === 'DataItem' && i.col < 0 && [...all, ...texts].filter((x) => x !== i && area(x.rect) < area(i.rect) && inside(i.rect, x.rect)).length > 1;
  const parts = [...all.filter((i) => !holds(i)).map((i) => ({ row: i.row, col: i.col, rect: i.rect, item: i, own: i.cell || HEAD.has(i.type) || ['DataItem', 'ListItem', 'TreeItem'].includes(i.type) })),
    ...texts.map((c) => ({ row: c.row, col: c.col, rect: c.rect, text: c.text, own: true }))];
  const rows = [];
  if (parts.some((p) => p.row >= 0)) {
    const by = new Map(); for (const p of parts) { if (p.row < 0) continue; if (!by.has(p.row)) by.set(p.row, []); by.get(p.row).push(p); }
    for (const [row, list] of [...by].sort((a, b) => a[0] - b[0])) rows.push({ row, list });
  } else {
    for (const p of parts.sort((a, b) => mid(a.rect) - mid(b.rect))) {
      const last = rows.at(-1); const tall = Math.min(...[p, last?.list[0]].filter(Boolean).map((x) => (x.rect ? x.rect[3] - x.rect[1] : 0)));
      if (last && mid(p.rect) - last.at < Math.max(4, tall / 2)) last.list.push(p); else rows.push({ row: rows.length, at: mid(p.rect), list: [p] });
    }
  }
  return rows.map(({ row, list }) => {
    const cells = [];
    for (const p of [...list].sort((a, b) => Number(b.own) - Number(a.own) || area(b.rect) - area(a.rect))) {
      const home = cells.find((c) => (p.col >= 0 && c.col >= 0 ? c.col === p.col : inside(c.rect, p.rect)));
      const cell = home ?? { col: p.col, rect: p.rect, text: '', item: null, controls: [] };
      if (!home) cells.push(cell);
      if (p.own) { const t = p.item ? words(p.item) : plain(p.text); if (!cell.text) cell.text = t; else if (!cell.text.includes(t)) cell.text += ` ${t}`; cell.item ??= p.item ?? null; } else cell.controls.push(p.item);
    }
    return { row, cells: cells.sort((a, b) => (a.col >= 0 && b.col >= 0 ? a.col - b.col : (a.rect?.[0] ?? 0) - (b.rect?.[0] ?? 0))) };
  });
}
const isSheet = (rows) => rows.some((r) => r.cells.some((c) => c.item && ADDRESS.test(c.item.name)));

function control(i) {
  const state = i.type === 'CheckBox' || i.type === 'RadioButton' ? (['on', 'selected'].includes(i.state) ? ' (켜짐)' : ' (꺼짐)') : '';
  return `[${MARK[i.type] ?? '누를 수 있는 글'}] ${short(i.name)}${i.value && i.type !== 'Hyperlink' ? ` = ${short(i.value)}` : ''}${state}${i.enabled ? '' : ' (못 누름)'} #${i.id}`;
}
// AI가 볼 표. { title, lines }. 번호는 단추·링크처럼 누를 것과, 적을 수 있는 칸, 그리고 줄마다 첫 칸에만 붙인다.
function tables(s) {
  return (s.grids ?? []).map((g, n) => {
    const rows = rowsOf(s, n + 1); const sheet = isSheet(rows);
    const empty = (c) => !c.text && !c.controls.length;
    const lines = []; let cut = false; let used = 0; const real = rows.filter((r) => r.cells.some((c) => !(sheet && (c.col === 0 || r.row === 0)) && !(sheet && !c.item?.value) && !empty(c)));
    const wide = Math.max(0, ...real.flatMap((r) => r.cells.filter((c) => (sheet ? c.item?.value : !empty(c))).map((c) => c.col)));
    const drawn = sheet && real.length ? [rows.find((r) => r.row === 0), ...real].filter(Boolean) : real;
    for (const r of drawn) {
      let first = true; const out = []; let col = -1;
      for (const c of r.cells) {
        if (c.col >= 0 && wide && c.col > wide) break;
        while (c.col >= 0 && col >= 0 && ++col < c.col) out.push(''); // 빠진 칸이 있어도 줄이 어긋나지 않게
        if (c.col >= 0) col = c.col;
        const text = sheet && c.item && ADDRESS.test(c.item.name) ? c.item.value ?? '' : c.text;
        const names = c.controls.map((i) => plain(i.name)).filter(Boolean);
        const said = names.some((x) => x === plain(text)) || !text ? '' : short(text);
        const id = !sheet && c.item && said && !c.controls.length && !HEAD.has(c.item.type) && (c.item.writable || first) ? ` #${c.item.id}` : !sheet && c.item?.writable && !said && !c.controls.length ? `(빈칸 #${c.item.id})` : '';
        if (said) first = false;
        out.push(`${said}${id}${c.item?.state === 'selected' && !sheet ? ' (선택됨)' : ''}${c.controls.map((i) => ` ${control(i)}`).join('')}`.trim());
      }
      while (out.length && !out.at(-1)) out.pop();
      const line = out.join(' | '); used += line.length;
      if (lines.length >= MAX_ROWS || used > MAX_CHARS) { cut = true; break; }
      lines.push(line);
    }
    const more = cut || (!sheet && g.rows > rows.length + 1);
    if (sheet && !lines.length) lines.push('(비어 있음)');
    const title = `표 ${n + 1}${g.name && !/^(?:눈금|Grid)$/.test(g.name) ? ` "${short(g.name)}"` : ''}${sheet ? ' (칸은 B3처럼 이름으로 부른다. 빈 칸도 된다)' : ''}${more ? ` (${g.rows > rows.length ? `모두 ${g.rows}줄, ` : ''}더 있음. scroll로 넘길 것)` : ''}`;
    return { title, lines };
  }).filter((t) => t.lines.length);
}

// "E-202 상세", "E-202 줄의 상세 단추"처럼 줄과 이름을 함께 말한 것을 찾는다.
function inRow(s, target, norm) {
  const wanted = norm(target).replace(/(?:단추|버튼|링크|체크|칸)$/, ''); const hits = [];
  (s.grids ?? []).forEach((_, n) => { for (const r of rowsOf(s, n + 1)) {
    const keys = r.cells.map((c) => norm(c.text)).filter((t) => t.length > 1);
    for (const c of r.cells) for (const i of c.controls) { const name = norm(i.name); if (name && keys.some((k) => k !== name && [k, `${k}줄`, `${k}행`, `${k}의`, `${k}줄의`, `${k}행의`].some((x) => x + name === wanted))) hits.push(i); }
  } });
  return hits;
}
// 그 줄이 무엇의 줄인지. 같은 이름의 단추가 여럿일 때 가려 보게 한다.
function rowName(s, item) {
  if (!item.grid) return '';
  const row = rowsOf(s, item.grid).find((r) => r.cells.some((c) => c.item === item || c.controls.includes(item)));
  return short(row?.cells.find((c) => c.text && !c.controls.length)?.text ?? '').slice(0, 30);
}
module.exports = { tables, inRow, rowName, ADDRESS };
