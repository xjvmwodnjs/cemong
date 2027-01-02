'use strict';
const { openZip } = require('../ingest/zip');
const { xmlText } = require('./zipwrite');
const { htmlToText } = require('../ingest/mime');
const { decode } = require('../folder/text');
const { attr, child, each, parse } = require('./xml');
const { markdown, sheets, csvRows } = require('./markdown');
const { readParagraphs } = require('./paragraphs');
const sheet = require('./sheet');
const slides = require('./slides');
const word = require('./word');
const hangul = require('./hangul');

// 화면에 보일 만큼과, AI가 고칠 곳을 찾을 때 볼 만큼(쪽을 나눠 읽는다)
const VIEW = { blocks: 600, rows: 100, cols: 40, chars: 2000, budget: 160000 };
const WHOLE = { blocks: 6000, rows: 2000, cols: 60, chars: 8000, budget: 1500000 };
const cutNotice = { type: 'note', text: '뒤가 더 있어. 여기에는 앞부분만 보여.', cut: true };

function limit(blocks, size, state = { chars: size.budget }) {
  const output = [];
  const text = (s, block) => {
    const value = String(s ?? '');
    const result = value.slice(0, Math.min(size.chars, state.chars)).replace(/[\uD800-\uDBFF]$/, '');
    state.chars -= result.length;
    if (result.length < value.length) block.cut = true;
    return result;
  };
  for (const [i, source] of blocks.entries()) {
    if (i >= size.blocks || state.chars <= 0) { output.push({ ...cutNotice }); break; }
    const block = { ...source };
    if (Object.hasOwn(source, 'text')) {
      block.text = text(source.text, block);
      if (source.runs) {
        let remaining = block.text.length;
        block.runs = [];
        for (const run of source.runs) {
          if (!remaining || block.runs.length === 200) break;
          const value = run.text.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, '');
          remaining -= value.length;
          block.runs.push({ ...run, text: value });
        }
        if (remaining) delete block.runs;
      }
    }
    if (source.rows) {
      if (source.rows.length > size.rows) block.cut = true;
      block.rows = [];
      for (const row of source.rows.slice(0, size.rows)) {
        if (state.chars <= 0) { block.cut = true; break; }
        if (row.length > size.cols) block.cut = true;
        block.rows.push(Array.from(row.slice(0, size.cols), (cell) => text(cell, block)));
      }
    }
    if (source.type === 'slide') {
      block.title = text(source.title, block);
      block.blocks = limit(source.blocks, size, state);
      if (block.blocks.some((b) => b.cut)) block.cut = true;
    }
    output.push(block);
  }
  return output;
}

function sheetBlocks(text) {
  return sheets(text).map(({ name, tables }) => ({
    type: 'sheet', name, rows: tables.flatMap((r, i) => i ? [[], ...r] : r), cut: false
  }));
}
function slideBlocks(text) {
  return slides.pages(text).map((p, i) => ({ type: 'slide', n: i + 1, title: p.title, blocks: [...p.body, ...p.notes] }));
}
function blocksOf(text, kind, { whole = false } = {}) {
  const value = String(text ?? '');
  const clipped = value.slice(0, 2 * 1024 * 1024);
  const blocks = limit(kind === 'xlsx' ? sheetBlocks(clipped) : kind === 'pptx' ? slideBlocks(clipped) :
    kind === 'csv' ? markdown(clipped).filter((b) => b.type === 'table').slice(0, 1) : markdown(clipped), whole ? WHOLE : VIEW);
  if (clipped.length < value.length) blocks.push({ ...cutNotice });
  return blocks;
}
function richParagraph(p, kind, listFormats) {
  const block = { type: 'p', text: p.text };
  const props = child(p.node, kind === 'docx' ? 'w:pPr' : 'a:pPr');
  if (kind === 'docx') {
    const style = attr(child(props, 'w:pStyle'), 'w:val');
    const head = /^heading\s*([1-4])$/i.exec(style);
    const level = attr(child(props, 'w:outlineLvl'), 'w:val');
    const num = child(props, 'w:numPr');
    if (head || /^[0-3]$/.test(level) || /^title$/i.test(style)) Object.assign(block, { type: 'h', level: Number(head?.[1] ?? (level ? Number(level) + 1 : 1)) });
    else if (num && attr(child(num, 'w:numId'), 'w:val') !== '0') {
      const depth = Math.min(2, Math.max(0, Number(attr(child(num, 'w:ilvl'), 'w:val')) || 0));
      const id = attr(child(num, 'w:numId'), 'w:val');
      Object.assign(block, { type: 'li', level: depth, ordered: listFormats.get(id + ':' + depth) ?? false });
    }
  } else if (kind === 'pptx' && (child(props, 'a:buChar') || child(props, 'a:buAutoNum'))) {
    Object.assign(block, { type: 'li', level: Math.min(2, Number(attr(props, 'lvl')) || 0), ordered: Boolean(child(props, 'a:buAutoNum')) });
  }
  if (kind === 'docx' || kind === 'pptx') {
    const runs = p.pieces.map((piece) => {
      const style = child(piece.node?.parent, kind === 'docx' ? 'w:rPr' : 'a:rPr');
      const enabled = (n) => Boolean(n) && !/^(?:0|false|off)$/.test(attr(n, 'w:val'));
      return { text: piece.text, b: kind === 'docx' ? enabled(child(style, 'w:b')) : /^(?:1|true)$/.test(attr(style, 'b')),
        i: kind === 'docx' ? enabled(child(style, 'w:i')) : /^(?:1|true)$/.test(attr(style, 'i')) };
    });
    if (runs.some((r) => r.b || r.i)) block.runs = runs;
  }
  return block;
}
function listFormats(zip) {
  const tree = parse(zip.text('word/numbering.xml'));
  const formats = new Map();
  const defs = new Map(each(tree, 'w:abstractNum').map((n) => [attr(n, 'w:abstractNumId'), n]));
  for (const num of each(tree, 'w:num')) {
    const id = attr(num, 'w:numId');
    const abstract = defs.get(attr(child(num, 'w:abstractNumId'), 'w:val'));
    for (const level of abstract?.children ?? []) {
      const fmt = attr(child(level, 'w:numFmt'), 'w:val');
      if (fmt) formats.set(id + ':' + attr(level, 'w:ilvl'), !/^(bullet|none)$/.test(fmt));
    }
  }
  return formats;
}
function paragraphsToBlocks(part, kind, size, numbering = new Map(), exclude = new Set()) {
  const { rows, paras } = part;
  const grouped = new Map(), out = [];
  for (const row of rows) {
    if (!grouped.has(row.node.parent)) grouped.set(row.node.parent, []);
    grouped.get(row.node.parent).push(row);
  }
  for (const [table, tableRows] of grouped) {
    const data = [];
    let cut = tableRows.length > size.rows;
    for (const row of tableRows.slice(0, size.rows)) {
      cut ||= row.cells.length > size.cols;
      data.push(row.cells.slice(0, size.cols).map((cell) => cell.paras.slice(0, size.blocks).map((p) => p.text).join('\n')));
    }
    const head = Boolean(child(child(tableRows[0].node, 'w:trPr'), 'w:tblHeader')) || /^(1|true)$/.test(attr(child(table, 'a:tblPr'), 'firstRow'));
    out.push({ at: table.start, block: { type: 'table', rows: data, head, ...(cut ? { cut } : {}) } });
  }
  for (const p of paras) if (!p.row && !exclude.has(p.node) && (p.text || !p.node.children.length)) {
    out.push({ at: p.node.start, block: richParagraph(p, kind, numbering) });
  }
  return out.sort((a, b) => a.at - b.at).map((b) => b.block);
}

function lookSheet(zip, size) {
  const workbook = sheet.book(zip);
  const shared = sheet.shared(zip, workbook), styles = sheet.displayStyles(zip, workbook);
  const result = [];
  for (const item of workbook.items.slice(0, size.blocks + 1)) {
    if (!item.file) continue;
    const tree = parse(zip.text(item.file), { prefix: 'row', limit: size.rows + 1 }), rows = [];
    let cut = false, r = 0;
    for (const row of each(tree, 'row')) {
      r = Number(attr(row, 'r')) || r + 1;
      if (r > size.rows || rows.length >= size.rows) { cut = true; break; }
      while (rows.length < r - 1) rows.push([]);
      const values = [];
      let c = -1;
      for (const cell of row.children) {
        if (cell.name !== 'c') continue;
        c = sheet.ref(attr(cell, 'r'))?.col ?? c + 1;
        if (c >= size.cols) { cut = true; continue; }
        while (values.length < c) values.push('');
        values[c] = sheet.cellText(tree.xml, cell, shared, styles, workbook.from1904);
      }
      rows.push(values);
    }
    result.push({ type: 'sheet', name: item.name, rows, cut });
  }
  return result;
}

function lookSlides(zip, size) {
  return slides.order(zip).list.slice(0, size.blocks + 1).map(({ file }, i) => {
    const part = readParagraphs(zip.text(file), 'pptx'), title = new Set();
    const shapes = new Set(each(part.tree, 'p:sp').filter((n) => /^(title|ctrTitle)$/.test(attr(child(child(child(n, 'p:nvSpPr'), 'p:nvPr'), 'p:ph'), 'type'))).map((n) => child(n, 'p:txBody')));
    const titles = [];
    for (const p of part.paras) if (shapes.has(p.node.parent)) { title.add(p.node); titles.push(p.text); }
    const blocks = paragraphsToBlocks(part, 'pptx', size, undefined, title);
    for (const n of slides.notesOf(zip, file)) {
      const notes = readParagraphs(zip.text(n), 'pptx');
      const skip = new Set(each(notes.tree, 'p:sp').filter((s) => /^(sldNum|sldImg|dt|hdr|ftr)$/.test(attr(child(child(child(s, 'p:nvSpPr'), 'p:nvPr'), 'p:ph'), 'type'))).map((s) => child(s, 'p:txBody')));
      for (const p of notes.paras) if (p.text && !skip.has(p.node.parent)) blocks.push({ type: 'note', text: p.text });
    }
    return { type: 'slide', n: i + 1, title: titles.join('\n'), blocks };
  });
}

function look(bytes, kind, { whole = false } = {}) {
  const size = whole ? WHOLE : VIEW;
  try {
    if (['docx', 'xlsx', 'pptx', 'hwpx'].includes(kind)) {
      const source = openZip(bytes);
      const zip = { ...source, text: (name) => xmlText(source, name) };
      const blocks = kind === 'xlsx' ? lookSheet(zip, size) : kind === 'pptx' ? lookSlides(zip, size) :
        kind === 'docx' ? paragraphsToBlocks(readParagraphs(zip.text(word.MAIN), 'docx'), 'docx', size, listFormats(zip)) :
          hangul.names(zip).slice(0, size.blocks + 1).flatMap((file) => paragraphsToBlocks(readParagraphs(zip.text(file), 'hwpx'), 'hwpx', size));
      return limit(blocks, size);
    }
    const clipped = bytes.length > 2 * 1024 * 1024; let end = 2 * 1024 * 1024;
    while (clipped && (bytes[end] & 0xc0) === 0x80) end -= 1; // 한글 한 글자의 가운데를 자르지 않는다
    const decoded = decode(clipped ? bytes.subarray(0, end) : bytes);
    if (!decoded.ok) return [{ type: 'note', text: decoded.error }];
    const text = decoded.text;
    const blocks = kind === 'csv' ? [{ type: 'table', rows: csvRows(text), head: true }] : kind === 'md' ? markdown(text) :
      (kind === 'html' ? htmlToText(text) : text).split(/\r?\n/).filter(Boolean).map((line) => ({ type: 'p', text: line }));
    return [...limit(blocks, size), ...(clipped ? [{ ...cutNotice }] : [])];
  } catch {
    return [{ type: 'note', text: '문서를 읽을 수 없어. 파일이 깨졌는지 확인해 줘.' }];
  }
}
module.exports = { look, blocksOf };
