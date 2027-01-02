'use strict';
const { MAIN: CONTENT, esc, parse, each, child, attr, raw, content, inner, patch, replaceNode, addInside, opening } = require('./xml');
const { relPath, links, addLink, addPart } = require('./package');
const { tables } = require('./markdown');
const { corpus, replaceMatches } = require('./paragraphs');
const { book, cellText, cellValue, sheetXml, uniqueName, ref, colName, MAIN, MAX_COL, MAX_ROW } = require('./sheet');

function recalc(zip) {
  const { tree, map } = book(zip);
  const root = tree.roots[0], calc = child(root, 'calcPr');
  const successors = new Set(['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes',
    'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst']);
  const next = root.children.find((n) => successors.has(n.name));
  const fresh = '<calcPr fullCalcOnLoad="1"/>';
  if (attr(calc, 'fullCalcOnLoad') !== '1') zip.set(MAIN, patch(tree.xml, [calc
    ? [calc.start, calc.open, opening(tree.xml, calc, { fullCalcOnLoad: '1' }).replace(/>$/, calc.self ? '/>' : '>')]
    : next ? [next.start, next.start, fresh] : addInside(tree.xml, root, fresh)]));
  const rels = zip.text(relPath(MAIN)), paths = new Set();
  const nodes = parse(rels).roots[0]?.children ?? [];
  const chain = nodes.filter((n) => /\/calcChain$/.test(attr(n, 'Type')));
  for (const n of chain) {
    const file = map.get(attr(n, 'Id'))?.file;
    if (file) paths.add(file);
  }
  if (chain.length) zip.set(relPath(MAIN), patch(rels, chain.map((n) => replaceNode(n, ''))));
  if (zip.has('xl/calcChain.xml')) paths.add('xl/calcChain.xml');
  const types = zip.text('[Content_Types].xml');
  const typesTree = parse(types);
  const gone = (typesTree.roots[0]?.children ?? []).filter((n) => paths.has(attr(n, 'PartName').slice(1)) || /\.calcChain\+xml$/.test(attr(n, 'ContentType')));
  if (gone.length) zip.set('[Content_Types].xml', patch(types, gone.map((n) => replaceNode(n, ''))));
  for (const file of paths) zip.set(file, null);
}

function addSheet(zip, change, workbook) {
  const list = each(workbook.tree, 'sheets')[0];
  if (!list) return { why: '통합 문서에서 시트 목록을 못 찾았어' };
  let n = 1, id = 1;
  const file = () => 'worksheets/sheet' + n + '.xml';
  while (zip.has('xl/' + file())) n += 1;
  const ids = new Set(workbook.items.map((s) => Number(attr(s.node, 'sheetId'))));
  while (ids.has(id)) id += 1;
  const name = uniqueName(change.addSheet, new Set(workbook.items.map((s) => s.name.toLowerCase())));
  const xml = sheetXml(tables(change.text ?? ''));
  const link = addLink(zip, MAIN, 'worksheet', file());
  addPart(zip, 'xl/' + file(), CONTENT + 'spreadsheetml.worksheet+xml');
  zip.set('xl/' + file(), xml);
  zip.set(MAIN, patch(workbook.tree.xml, [addInside(workbook.tree.xml, list, '<sheet name="' + esc(name) + '" sheetId="' + id + '" r:id="' + link + '"/>')]));
  recalc(zip);
  return { did: '"' + name + '" 시트를 더했어' };
}

function cellXml(xml, current, address, data) {
  if (!current) return '<c r="' + address + '"' + (data.type ? ' t="' + data.type + '"' : '') + '>' + data.body + '</c>';
  const open = opening(xml, current, { t: data.type });
  if (current.self) return open + data.body + '</c>';
  const valueTags = current.children.filter((n) => ['f', 'v', 'is'].includes(n.name));
  const ext = child(current, 'extLst');
  const insertion = valueTags[0]?.start ?? ext?.start ?? current.close;
  const body = patch(raw(xml, current).slice(current.open - current.start, current.close - current.start),
    [[insertion - current.open, insertion - current.open, data.body], ...valueTags.map((n) => [n.start - current.open, n.end - current.open, ''])]);
  return open + body + xml.slice(current.close, current.end);
}

function update(xml, editsByRow, from1904, tree = parse(xml)) {
  const sheetData = each(tree, 'sheetData')[0];
  if (!sheetData) return { why: '시트에서 칸을 못 찾았어' };
  const edits = [];
  const rows = sheetData.children.filter((n) => n.name === 'row');
  let rowNo = 0, rowIndex = 0, lastRow = 1, lastCol = 0, firstRow = MAX_ROW, firstCol = MAX_COL, overwritten = 0;
  const track = (row, col) => {
    lastRow = Math.max(lastRow, row); lastCol = Math.max(lastCol, col);
    firstRow = Math.min(firstRow, row); firstCol = Math.min(firstCol, col);
  };
  for (const cell of each(tree, 'c')) {
    const where = ref(attr(cell, 'r'));
    if (where) track(where.row, where.col);
  }
  const ordered = [...editsByRow].sort((a, b) => a[0] - b[0]);
  let added = '';
  for (const [r, values] of ordered) {
    while (rowIndex < rows.length && (Number(attr(rows[rowIndex], 'r')) || rowNo + 1) < r) {
      rowNo = Number(attr(rows[rowIndex], 'r')) || rowNo + 1;
      rowIndex += 1;
    }
    const next = rows[rowIndex], current = next && (Number(attr(next, 'r')) || rowNo + 1) === r ? next : null;
    const cells = current?.children.filter((n) => n.name === 'c') ?? [];
    let cellIndex = 0, col = -1;
    const fresh = [];
    for (const [c, value] of [...values].sort((a, b) => a[0] - b[0])) {
      track(r, c);
      const address = colName(c) + r;
      while (cellIndex < cells.length && (ref(attr(cells[cellIndex], 'r'))?.col ?? col + 1) < c) {
        col = ref(attr(cells[cellIndex], 'r'))?.col ?? col + 1;
        cellIndex += 1;
      }
      const nextCell = cells[cellIndex];
      const cell = nextCell && (ref(attr(nextCell, 'r'))?.col ?? col + 1) === c ? nextCell : null;
      const formula = child(cell, 'f');
      if (formula && /^(shared|array|dataTable)$/.test(attr(formula, 't'))) return { why: '여러 칸이 함께 쓰는 수식이라 이 칸만 못 바꿨어' };
      const data = cellValue(value, from1904);
      if (formula && !data.body.startsWith('<f>')) overwritten += 1;
      const newCell = cellXml(xml, cell, address, data);
      if (cell) edits.push(replaceNode(cell, newCell));
      else if (nextCell) edits.push([nextCell.start, nextCell.start, newCell]);
      else fresh.push(newCell);
    }
    if (current && fresh.length) {
      const ext = child(current, 'extLst');
      edits.push(ext ? [ext.start, ext.start, fresh.join('')] : addInside(xml, current, fresh.join('')));
    }
    if (!current) {
      const newRow = '<row r="' + r + '">' + fresh.join('') + '</row>';
      if (next) edits.push([next.start, next.start, newRow]);
      else added += newRow;
    }
  }
  if (added) edits.push(addInside(xml, sheetData, added));
  const dimension = each(tree, 'dimension')[0];
  if (dimension && firstRow <= lastRow && firstCol <= lastCol) {
    const old = attr(dimension, 'ref').split(':').map(ref);
    const [lo, hi = lo] = old;
    if (!lo || !hi || lo.col > firstCol || lo.row > firstRow || hi.col < lastCol || hi.row < lastRow) {
      const range = colName(Math.min(lo?.col ?? firstCol, firstCol)) + Math.min(lo?.row ?? firstRow, firstRow) +
        ':' + colName(Math.max(hi?.col ?? lastCol, lastCol)) + Math.max(hi?.row ?? lastRow, lastRow);
      edits.push([dimension.start, dimension.open, opening(xml, dimension, { ref: range }).replace(/>$/, dimension.self ? '/>' : '>')]);
    }
  }
  return { xml: patch(xml, edits), overwritten };
}

function gridEdit(zip, change, workbook) {
  const selected = change.sheet === undefined && workbook.items.length === 1
    ? workbook.items[0] : workbook.items.find((s) => typeof change.sheet === 'string' && s.name.toLowerCase() === change.sheet.toLowerCase());
  if (!selected?.file) return { why: '그 시트를 못 찾았어' };
  const xml = zip.text(selected.file), tree = parse(xml);
  const append = Object.hasOwn(change, 'append');
  let last = 0, previous = 0;
  if (append) for (const row of each(tree, 'row')) {
    previous = Number(attr(row, 'r')) || previous + 1;
    last = Math.max(last, previous);
  }
  const where = append ? { row: last + 1, col: 0 } : ref(change.cell);
  const values = append ? change.append : Object.hasOwn(change, 'rows') ? change.rows : [[change.value]];
  if (!where || !Array.isArray(values) || !values.length || values.some((r) => !Array.isArray(r)) ||
      where.row + values.length - 1 > MAX_ROW || values.some((r) => where.col + r.length > MAX_COL)) return { why: '칸 주소나 범위가 맞지 않아' };
  const edits = new Map();
  let count = 0;
  for (const [i, row] of values.entries()) {
    if (!row.length) continue;
    edits.set(where.row + i, new Map(Array.from(row, (v, j) => [where.col + j, v])));
    count += row.length;
  }
  if (!count) return { why: '더할 칸이 없어' };
  const result = update(xml, edits, workbook.from1904, tree);
  if (result.why) return result;
  zip.set(selected.file, result.xml);
  recalc(zip);
  return { did: count + '칸을 ' + (append ? '더했어' : '고쳤어') + (result.overwritten ? ' (수식 ' + result.overwritten + '칸을 값으로 바꿨어)' : '') };
}

function findEdit(zip, change, workbook) {
  const find = String(change.find ?? ''), replacement = String(change.replace ?? '');
  if (!find) return { why: '그 글을 못 찾았어' };
  const cells = new Map();
  const sharedFile = [...workbook.map.values()].find((l) => l.type === 'sharedStrings')?.file ?? 'xl/sharedStrings.xml';
  const stringsXml = zip.text(sharedFile);
  const strings = each(parse(stringsXml), 'si');
  const inline = [], original = new Map();
  const sharedMatches = new Map();
  function richPieces(xml, node) {
    const pieces = [];
    for (const item of node?.children ?? []) {
      const t = item.name === 't' ? item : item.name === 'r' ? child(item, 't') : null;
      if (t) pieces.push({ node: t, text: content(xml, t) });
    }
    return { pieces, text: pieces.map((p) => p.text).join('') };
  }
  for (const { file, name } of workbook.items) {
    if (!file || change.sheet && change.sheet !== name) continue;
    const xml = zip.text(file), tree = parse(xml);
    const part = { name: file, xml, paras: [] };
    original.set(file, xml);
    for (const cell of each(tree, 'c')) {
      const type = attr(cell, 't');
      if (child(cell, 'f')) continue;
      if (type === 'inlineStr') {
        part.paras.push(richPieces(xml, child(cell, 'is')));
      } else if (type === 's') {
        const index = Number(content(xml, child(cell, 'v')));
        if (!sharedMatches.has(index)) {
          const fragment = '<is>' + inner(stringsXml, strings[index]) + '</is>';
          const para = richPieces(fragment, parse(fragment).roots[0]);
          let updated = '';
          if (para.text.includes(find)) replaceMatches([{ name: '', xml: fragment, paras: [para] }],
            { ...change, all: true }, (_, value) => { updated = value; });
          sharedMatches.set(index, { count: para.text.split(find).length - 1, updated });
        }
        const hit = sharedMatches.get(index);
        if (hit.count) cells.set(cell, { file, cell, count: hit.count, body: hit.updated });
      } else if (type === 'str') {
        const text = cellText(xml, cell, []);
        const count = text.split(find).length - 1;
        if (count) cells.set(cell, { file, cell, count, body: '<is><t xml:space="preserve">' + esc(text.replaceAll(find, () => replacement)) + '</t></is>' });
      }
    }
    inline.push(part);
  }
  const linkedComments = new Set();
  for (const item of workbook.items) if (item.file && (!change.sheet || change.sheet === item.name)) {
    for (const link of links(zip, item.file).values()) if (link.type === 'comments') linkedComments.add(link.file);
  }
  const comments = change.sheet ? [...linkedComments] : [...new Set([...linkedComments, ...zip.names.filter((n) => /^xl\/comments(?:\d*|\/[^/]+)\.xml$/.test(n))])];
  // Shared-string hits take part in the same ambiguity check. The actual cell is rewritten as inline text.
  let count = [...cells.values()].reduce((sum, item) => sum + item.count, 0);
  for (const part of inline) for (const p of part.paras) count += p.text.split(find).length - 1;
  const commentParts = corpus(zip, comments, 'xlsx');
  for (const part of commentParts) for (const p of part.paras) count += p.text.split(find).length - 1;
  if (!count || count > 1 && !change.all) return { why: count ? count + '곳이라 어디인지 모르겠어' : '그 글을 못 찾았어' };
  const changed = new Map();
  replaceMatches([...inline, ...commentParts], change, (file, xml) => changed.set(file, xml));
  const modifications = new Map();
  for (const { file, cell, body } of cells.values()) {
    if (!modifications.has(file)) modifications.set(file, new Map());
    modifications.get(file).set(attr(cell, 'r'), body);
  }
  for (const [file, values] of modifications) {
    const xml = changed.get(file) ?? original.get(file);
    const edits = [];
    for (const cell of each(parse(xml), 'c')) {
      const address = attr(cell, 'r');
      if (values.has(address)) edits.push(replaceNode(cell, cellXml(xml, cell, address, {
        type: 'inlineStr', body: values.get(address)
      })));
    }
    changed.set(file, patch(xml, edits));
  }
  for (const [file, xml] of changed) zip.set(file, xml);
  recalc(zip);
  return { did: '"' + find.replace(/\s+/g, ' ').slice(0, 40) + '"을(를) "' + replacement.replace(/\s+/g, ' ').slice(0, 40) + '"(으)로 바꿨어' + (count > 1 ? '(' + count + '곳)' : '') };
}

function edit(zip, change) {
  const workbook = book(zip);
  if (typeof change.addSheet === 'string') return addSheet(zip, change, workbook);
  if (Object.hasOwn(change, 'cell') || Object.hasOwn(change, 'append')) return gridEdit(zip, change, workbook);
  if (Object.hasOwn(change, 'find')) return findEdit(zip, change, workbook);
  return { why: '엑셀에서 할 수 없는 고치기야' };
}
module.exports = { edit };
