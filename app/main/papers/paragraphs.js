'use strict';
const { parse, raw, attr, child, content, esc, patch, replaceNode, opening } = require('./xml');
const { decodeEntities } = require('../ingest/mime');

const formats = {
  docx: { p: 'w:p', t: 'w:t', row: 'w:tr', cell: 'w:tc', join: new Map([['w:tab', '\t'], ['w:br', '\n'], ['w:cr', '\n']]), skip: new Set(['mc:Fallback', 'w:del']) },
  pptx: { p: 'a:p', t: 'a:t', row: 'a:tr', cell: 'a:tc', join: new Map([['a:br', '\n']]), skip: new Set(['mc:Fallback']) },
  hwpx: { p: 'hp:p', t: 'hp:t', row: 'hp:tr', cell: 'hp:tc', join: new Map([['hp:tab', '\t'], ['hp:lineBreak', '\n']]), skip: new Set(['hp:secPr']) },
  xlsx: { p: 'text', t: 't', skip: new Set(['rPh']) }
};

function readParagraphs(xml, kind, tree = parse(xml)) {
  const format = formats[kind], paras = [], rows = [];
  const stack = tree.roots.toReversed().map((node) => ({ node }));
  while (stack.length) {
    let { node, para, row, cell } = stack.pop();
    if (format.skip.has(node.name)) continue;
    if (node.name === format.row) {
      row = { node, cells: [] };
      rows.push(row);
    }
    if (node.name === format.cell && row) {
      cell = { node, paras: [] };
      row.cells.push(cell);
    }
    if (node.name === format.p) {
      para = { node, row, cell, pieces: [] };
      paras.push(para);
      if (cell) cell.paras.push(para);
    }
    if (para && node.name === format.t) {
      if (!node.children.length) para.pieces.push({ node, text: content(xml, node) });
      else {
        // HWPX can place line breaks and tabs inside the text element.
        let at = node.open;
        for (const control of node.children) {
          para.pieces.push({ text: decodeEntities(xml.slice(at, control.start)), start: at, end: control.start });
          para.pieces.push({ text: format.join?.get(control.name) ?? '\u0000' });
          at = control.end;
        }
        para.pieces.push({ text: decodeEntities(xml.slice(at, node.close)), start: at, end: node.close });
      }
      continue;
    }
    if (para && format.join?.has(node.name)) para.pieces.push({ text: format.join.get(node.name) });
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push({ node: node.children[i], para, row, cell });
  }
  for (const p of paras) p.text = p.pieces.map((piece) => piece.text).join('');
  return { xml, paras, rows, tree };
}

function match(corpus, find) {
  const found = [];
  if (!find) return found;
  for (const part of corpus) {
    for (const para of part.paras) {
      const offsets = [];
      for (let at = para.text.indexOf(find); at >= 0; at = para.text.indexOf(find, at + find.length)) offsets.push(at);
      if (offsets.length) found.push({ part, para, offsets });
    }
  }
  return found;
}

function byteOffsets(source) {
  const offsets = [0];
  const refs = /&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]*);|<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/gi;
  let at = 0;
  for (const m of source.matchAll(refs)) {
    while (at < m.index) offsets.push(++at);
    const end = at + m[0].length;
    const value = m[0][0] === '&' ? decodeEntities(m[0]) : m[0].startsWith('<![CDATA[') ? m[0].slice(9, -3) : '';
    if (value === m[0]) while (at < end) offsets.push(++at);
    else {
      for (let i = 1; i < value.length; i += 1) offsets.push(null);
      if (value.length) offsets.push(end);
      at = end;
    }
  }
  while (at < source.length) offsets.push(++at);
  return offsets;
}

function writePiece(xml, piece, edits) {
  const n = piece.node;
  if (n?.self) return replaceNode(n, opening(xml, n, n.name === 'w:t' ? { 'xml:space': 'preserve' } : {}) + esc(edits[0][2]) + '</' + n.name + '>');
  const start = n?.open ?? piece.start, end = n?.close ?? piece.end;
  const source = xml.slice(start, end);
  let updated;
  if (!/[&<]/.test(source)) updated = patch(source, edits.map(([a, b, text]) => [a, b, esc(text)]));
  else {
    const offsets = byteOffsets(source);
    updated = source.includes('<![CDATA[') || edits.some(([a, b]) => offsets[a] == null || offsets[b] == null)
      ? esc(patch(piece.text, edits))
      : patch(source, edits.map(([a, b, text]) => [offsets[a], offsets[b], esc(text)]));
  }
  if (n?.name === 'w:t' && (/^\s|\s$/.test(decodeEntities(updated))) && !n.attrs.has('xml:space')) {
    return replaceNode(n, opening(xml, n, { 'xml:space': 'preserve' }) + updated + xml.slice(n.close, n.end));
  }
  return [start, end, updated];
}

function replaceMatches(corpus, change, set, { onPart } = {}) {
  const find = String(change.find ?? ''), replacement = String(change.replace ?? '');
  const found = match(corpus, find);
  const count = found.reduce((sum, x) => sum + x.offsets.length, 0);
  if (!count) return { why: '그 글을 못 찾았어' };
  if (count > 1 && !change.all) return { why: count + '곳이라 어디인지 모르겠어' };
  const pending = new Map();
  for (const { part, para, offsets } of found) {
    if (!pending.has(part)) pending.set(part, []);
    const edits = pending.get(part);
    let start = 0, index = 0;
    for (const piece of para.pieces) {
      const end = start + piece.text.length;
      const local = [];
      while (index < offsets.length && offsets[index] + find.length <= start) index += 1;
      let j = index;
      while (j < offsets.length && offsets[j] < end) {
        const from = offsets[j], to = from + find.length;
        if (piece.node || piece.start !== undefined) {
          local.push([Math.max(0, from - start), Math.min(end, to) - start, from >= start ? replacement : '']);
        } else if (from < end && to > start) return { why: '줄바꿈이나 탭이 걸쳐 있어서 못 바꿨어' };
        j += 1;
      }
      if (local.length) edits.push(writePiece(part.xml, piece, local));
      start = end;
    }
  }
  for (const [part, edits] of pending) {
    set(part.name, patch(part.xml, edits));
    onPart?.(part);
  }
  return { did: '"' + find.replace(/\s+/g, ' ').slice(0, 40) + '"을(를) "' + replacement.replace(/\s+/g, ' ').slice(0, 40) + '"(으)로 바꿨어' + (count > 1 ? '(' + count + '곳)' : '') };
}

function removeText(corpus, text, set) {
  const hits = [];
  for (const part of corpus) {
    const rows = new Set();
    for (const row of part.rows) {
      const said = row.cells.map((cell) => cell.paras.map((p) => p.text).join('\n'));
      if (said.join('\t') === text || said.join(' ') === text || said.includes(text)) {
        hits.push({ part, node: row.node, row });
        rows.add(row);
      }
    }
    for (const p of part.paras) if (p.text === text && !rows.has(p.row)) hits.push({ part, node: p.node, para: p });
  }
  if (hits.length !== 1) return { why: hits.length ? hits.length + '곳이라 어디인지 모르겠어' : '그 글을 못 찾았어' };
  const { part, node, row, para } = hits[0], parent = node.parent;
  let value = '';
  if (row && parent?.children.filter((n) => n.name === node.name).length === 1) {
    if (node.name === 'a:tr') {
      const frame = parent.parent?.parent;
      if (frame?.name === 'p:graphicFrame') {
        set(part.name, patch(part.xml, [replaceNode(frame, '')]));
        return { did: '"' + text + '" 지웠어' };
      }
    } else if (parent.name === 'w:tbl' || parent.name === 'hp:tbl') {
      value = parent.parent?.name === 'w:tc' ? '<w:p/>' : '';
      set(part.name, patch(part.xml, [replaceNode(parent, value)]));
      return { did: '"' + text + '" 지웠어' };
    }
  }
  if (row && node.name === 'hp:tr') {
    const siblings = part.rows.filter((r) => r.node.parent === parent);
    const at = siblings.indexOf(row), oldCount = Number(attr(parent, 'rowCnt')) || siblings.length;
    if (siblings.some((r, i) => r.cells.some((c) => {
      const start = Number(attr(child(c.node, 'hp:cellAddr'), 'rowAddr') || i);
      const span = Number(attr(child(c.node, 'hp:cellSpan'), 'rowSpan')) || 1;
      return span > 1 && start <= at && at < start + span;
    }))) return { why: '합쳐진 칸이 걸쳐 있어서 그 줄을 못 지웠어' };
    const edits = [replaceNode(node, '')];
    if (attr(parent, 'rowCnt')) edits.push([parent.start, parent.open, opening(part.xml, parent, { rowCnt: oldCount - 1 })]);
    for (const r of siblings.slice(at + 1)) for (const c of r.cells) {
      const addr = child(c.node, 'hp:cellAddr');
      if (addr && attr(addr, 'rowAddr')) {
        edits.push([addr.start, addr.open, opening(part.xml, addr, { rowAddr: Number(attr(addr, 'rowAddr')) - 1 }).replace(/>$/, addr.self ? '/>' : '>')]);
      }
    }
    set(part.name, patch(part.xml, edits));
    return { did: '"' + text + '" 지웠어' };
  }
  if (para && ['w:tc', 'p:txBody', 'a:txBody', 'hp:subList', 'hs:sec'].includes(parent?.name) &&
      parent.children.filter((n) => n.name === node.name).length === 1) {
    value = raw(part.xml, node);
    value = patch(value, para.pieces.filter((p) => p.node || p.start !== undefined).map((p) => [
      (p.node?.open ?? p.start) - node.start, (p.node?.self ? p.node.open : p.node?.close ?? p.end) - node.start, ''
    ]));
  }
  set(part.name, patch(part.xml, [replaceNode(node, value)]));
  return { did: '"' + text + '" 지웠어' };
}

function corpus(zip, names, kind) {
  return names.map((name) => ({ name, ...readParagraphs(zip.text(name), kind) }));
}
module.exports = { readParagraphs, replaceMatches, removeText, corpus, writePiece };
