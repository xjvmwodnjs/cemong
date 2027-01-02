'use strict';
const { esc, attr, child, patch, replaceNode, addInside } = require('./xml');
const { corpus, replaceMatches, removeText, writePiece } = require('./paragraphs');
const { ref } = require('./sheet');

const names = (zip) => zip.names.filter((n) => /^Contents\/section\d+\.xml$/i.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
function edit(zip, change, set) {
  const parts = corpus(zip, names(zip), 'hwpx');
  if (Object.hasOwn(change, 'find')) return replaceMatches(parts, change, set);
  if (typeof change.remove === 'string') return removeText(parts, change.remove, set);
  if (!Object.hasOwn(change, 'value')) return { why: '한글에서 할 수 없는 고치기야' };
  const address = ref(change.cell) ?? (Number.isInteger(change.row) && Number.isInteger(change.col) ? { row: change.row + 1, col: change.col } : null);
  if (!address) return { why: '칸 주소가 맞지 않아' };
  const section = change.section === undefined ? parts : parts.slice(Number(change.section) - 1, Number(change.section));
  const tables = section.flatMap((part) => (part.tree.byName.get('hp:tbl') ?? []).map((node) => ({ part, node })));
  const selected = change.table === undefined && tables.length === 1 ? tables[0] : tables[Number(change.table) - 1];
  if (!selected) return { why: '어느 표인지 모르겠어' };
  const { part, node } = selected;
  const rows = part.rows.filter((r) => r.node.parent === node);
  let target;
  for (const [i, row] of rows.entries()) {
    for (const [j, cell] of row.cells.entries()) {
      const addr = child(cell.node, 'hp:cellAddr');
      if (Number(attr(addr, 'rowAddr') || i) === address.row - 1 && Number(attr(addr, 'colAddr') || j) === address.col) target = cell;
    }
  }
  if (!target) return { why: '그 칸을 못 찾았어' };
  const value = String(change.value ?? ''), edits = [];
  let written = false;
  for (const p of target.paras) for (const piece of p.pieces) {
    if (piece.node || piece.start !== undefined) {
      edits.push(writePiece(part.xml, piece, [[0, piece.text.length, written ? '' : value]]));
      written = true;
    }
  }
  if (!written) {
    const p = target.paras[0]?.node;
    const run = child(p, 'hp:run');
    if (!run) return { why: '그 칸에서 글을 넣을 자리를 못 찾았어' };
    edits.push(addInside(part.xml, run, '<hp:t>' + esc(value) + '</hp:t>'));
  }
  set(part.name, patch(part.xml, edits));
  return { did: '표의 한 칸을 고쳤어' };
}
module.exports = { edit, names };
