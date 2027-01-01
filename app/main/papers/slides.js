'use strict';
const { decl, esc, parse, attr, each } = require('./xml');
const { relPath, rel, rels, links, packageOf } = require('./package');
const { markdown } = require('./markdown');
const { masters, TYPE, MAIN, LAYOUT, NOTES, NS, A, WIDTH, HEIGHT, group, background, inherited, features } = require('./slide-layout');

const PT = 12700, MARGIN = 610000, TOP = 1370000, BOTTOM = 320000;
const units = (ch) => /[\x00-\x7f]/.test(ch) ? 0.57 : 1.05;
function wrap(text, at) {
  const out = [];
  for (const value of String(text ?? '').split('\n')) {
    let line = '', w = 0;
    for (const ch of value) {
      const size = units(ch);
      if (line && w + size > at) { out.push(line); line = ''; w = 0; }
      line += ch;
      w += size;
    }
    out.push(line);
  }
  return out;
}
function measure(b, size, width) {
  if (b.rule) return 170000;
  if (b.type === 'table') {
    const cols = b.rows.reduce((n, r) => Math.max(n, r.length), 1);
    return b.rows.reduce((h, row) => h + rowHeight(row, cols, size, width), 0) + 100000;
  }
  return Math.ceil(wrap(b.text, width / PT / size - (b.type === 'li' ? (b.level + 1) * 2 : 0) - 1).length * size * PT * 1.42 + 98000);
}
const rowHeight = (row, cols, size, width) => row.reduce((m, value) =>
  Math.max(m, wrap(value, Math.max(1, (width / cols - 150000) / PT / size)).length), 1) * Math.ceil(size * PT * 1.38) + 120000;

function pages(text, title = '', width = WIDTH, height = HEIGHT) {
  const logical = [];
  let page = null;
  for (const b of markdown(text)) {
    if (b.type === 'h' && b.level <= 2) {
      page = { title: b.text, cover: b.level === 1, body: [], notes: [] };
      logical.push(page);
    } else {
      if (!page) { page = { title, body: [], notes: [] }; logical.push(page); }
      (b.type === 'note' ? page.notes : page.body).push(b);
    }
  }
  if (!logical.length) logical.push({ title, cover: Boolean(title), body: [], notes: [] });
  const available = height - TOP - BOTTOM, usable = width - MARGIN * 2;
  return logical.flatMap((item) => {
    let size = 22;
    let heights = item.body.map((b) => measure(b, size, usable));
    while (size > 12 && heights.reduce((a, b) => a + b, 0) > available) {
      size -= 1;
      heights = item.body.map((b) => measure(b, size, usable));
    }
    if (heights.reduce((a, b) => a + b, 0) <= available) return [{ ...item, size }];
    const result = [];
    let body = [], used = 0;
    const flush = () => {
      result.push({ title: item.title + (result.length ? ' (이어서)' : ''), cover: !result.length && item.cover, body, notes: result.length ? [] : item.notes, size });
      body = []; used = 0;
    };
    const add = (b, h = measure(b, size, usable)) => {
      if (body.length && used + h > available) flush();
      body.push(b);
      used += h;
    };
    for (const b of item.body) {
      if (measure(b, size, usable) <= available) { add(b); continue; }
      if (b.type === 'table') {
        // Keep cells readable on narrow columns and repeat the header on continuation slides.
        const columns = b.rows.reduce((n, row) => Math.max(n, row.length), 1);
        const maxCols = Math.max(1, Math.floor(usable / 850000));
        for (let from = 0; from < columns; from += maxCols) {
          const all = b.rows.map((r) => r.slice(from, from + maxCols));
          const cols = Math.min(maxCols, columns - from);
          const head = b.head ? all.shift() : null;
          const linesPerCell = Math.max(1, Math.floor((available - 460000) / (2 * size * PT * 1.42)));
          const chunks = (row) => {
            const wrapped = row.map((v) => wrap(v, Math.max(1, (usable / cols - 150000) / PT / size)));
            const n = wrapped.reduce((max, lines) => Math.max(max, Math.ceil(lines.length / linesPerCell)), 1);
            return Array.from({ length: n }, (_, i) => wrapped.map((lines) => lines.slice(i * linesPerCell, (i + 1) * linesPerCell).join('\n')));
          };
          const heads = head ? chunks(head) : [];
          const heading = heads.shift();
          let rows = heading ? [heading] : [], h = heading ? rowHeight(heading, cols, size, usable) : 0;
          const base = h;
          for (const row of [...heads, ...all.flatMap(chunks)]) {
            const next = rowHeight(row, cols, size, usable);
            if (rows.length > Number(Boolean(heading)) && h + next + 100000 > available) {
              add({ ...b, rows }, h + 100000);
              rows = heading ? [heading] : []; h = base;
            }
            rows.push(row); h += next;
          }
          if (rows.length) add({ ...b, rows }, h + 100000);
        }
      } else {
        const lines = wrap(b.text, usable / PT / size - (b.type === 'li' ? (b.level + 1) * 2 : 0) - 1);
        const perPage = Math.max(1, Math.floor((available - 98000) / (size * PT * 1.42)));
        for (let i = 0, offset = 0; i < lines.length; i += perPage) {
          const group = lines.slice(i, i + perPage);
          const length = group.reduce((sum, line) => sum + line.length, 0);
          // Formatting spans are retained across a split. Added line breaks do not consume original characters.
          const runs = [];
          if (b.runs) {
            const original = b.text;
            let end = offset;
            for (const line of group) {
              end += line.length;
              if (original[end] === '\n') end += 1;
            }
            let start = 0;
            for (const r of b.runs) {
              const stop = start + r.text.length;
              if (start < end && stop > offset) runs.push({ ...r, text: r.text.slice(Math.max(0, offset - start), end - start) });
              start = stop;
            }
            offset = end;
          } else offset += length;
          add({ ...b, text: group.join('\n'), ...(runs.length ? { runs } : {}) });
        }
      }
    }
    if (body.length || !result.length) flush();
    return result;
  });
}

function paragraph(block, size, color, props = '') {
  let bullet = '';
  if (block.type === 'li') {
    const level = block.level;
    bullet = '<a:pPr lvl="' + level + '" marL="' + ((level + 1) * 280000) + '" indent="-220000">' +
      (block.ordered ? '<a:buAutoNum type="arabicPeriod" startAt="' + (block.listNumber ?? 1) + '"/>' : '<a:buChar char="•"/>') + '</a:pPr>';
  }
  const runs = (block.runs ?? [block]).map((r) => {
    const rPr = '<a:rPr lang="ko-KR" sz="' + size * 100 + '"' + (r.b ? ' b="1"' : '') + (r.i ? ' i="1"' : '') + '>' +
      (color ? '<a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill>' : '') + features + '</a:rPr>';
    return String(r.text).split('\n').map((line) => '<a:r>' + rPr + '<a:t>' + esc(line) + '</a:t></a:r>').join('<a:br/>');
  }).join('');
  return '<a:p>' + (bullet || props) + runs + '<a:endParaRPr lang="ko-KR" sz="' + size * 100 + '"/></a:p>';
}
function box(id, name, x, y, w, h, paragraphs, role = '', idx = '') {
  return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + esc(name) + '"/><p:cNvSpPr txBox="1"/><p:nvPr>' +
    (role ? '<p:ph type="' + role + '"' + (idx ? ' idx="' + idx + '"' : '') + '/>' : '') +
    '</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + w + '" cy="' + h + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>' +
    '<p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/>' + paragraphs + '</p:txBody></p:sp>';
}
function grid(id, b, x, y, w, size) {
  const cols = b.rows.reduce((n, row) => Math.max(n, row.length), 1);
  const cw = Math.floor(w / cols);
  const rows = b.rows.map((r, i) => {
    const head = b.head && i === 0;
    const h = rowHeight(r, cols, size, w);
    const line = (side) => '<a:ln' + side + ' w="6350"><a:solidFill><a:srgbClr val="B7C7D7"/></a:solidFill></a:ln' + side + '>';
    return { h, xml: '<a:tr h="' + h + '">' + Array.from({ length: cols }, (_, j) => '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>' +
      paragraph({ text: r[j] ?? '', b: head }, size) + '</a:txBody><a:tcPr marL="72000" marR="72000" marT="42000" marB="42000">' +
      ['L', 'R', 'T', 'B'].map(line).join('') + '<a:solidFill><a:srgbClr val="' + (head ? 'DEEAF5' : 'FFFFFF') + '"/></a:solidFill></a:tcPr></a:tc>').join('') + '</a:tr>' };
  });
  return '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + id + '" name="표"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="' + x + '" y="' + y +
    '"/><a:ext cx="' + cw * cols + '" cy="' + rows.reduce((sum, row) => sum + row.h, 0) + '"/></p:xfrm><a:graphic><a:graphicData uri="' + A + '/table"><a:tbl><a:tblPr firstRow="' + Number(Boolean(b.head)) +
    '"/><a:tblGrid>' + ('<a:gridCol w="' + cw + '"/>').repeat(cols) + '</a:tblGrid>' + rows.map((row) => row.xml).join('') + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
}
function shapes(blocks, size, y = TOP, firstId = 3, width = WIDTH) {
  const w = width - MARGIN * 2;
  const out = [];
  const counts = [0, 0, 0];
  for (const [i, b] of blocks.entries()) {
    const h = measure(b, size, w), id = firstId + i;
    if (b.type !== 'li') counts.fill(0);
    else counts.fill(0, b.level + 1);
    if (b.type === 'table') out.push(grid(id, b, MARGIN, y, w, size));
    else if (!b.rule) {
      const block = b.type === 'li' && b.ordered ? { ...b, listNumber: Math.min(32767, ++counts[b.level]) } : b;
      out.push(box(id, '본문', MARGIN, y, w, h, paragraph(block, size)));
    }
    y += h;
  }
  return out.join('');
}
function slideXml(item, width = WIDTH, height = HEIGHT) {
  const titleY = item.cover && !item.body.length ? Math.round(height * 0.38) : 370000;
  const available = width - MARGIN * 2;
  let size = item.cover ? 42 : 32;
  while (size > 12 && wrap(item.title, available / PT / size - 1).length * size * PT * 1.42 > 950000) size -= 1;
  const title = item.title ? box(2, '제목', MARGIN, titleY, available, 950000, paragraph({ text: item.title, b: true }, size, '285785'), item.cover ? 'ctrTitle' : 'title') : '';
  return decl + '<p:sld' + NS + '><p:cSld>' + background + '<p:spTree>' + group + title +
    shapes(item.body, item.size, TOP, 3, width) + '</p:spTree></p:cSld>' + inherited + '</p:sld>';
}
function notesXml(notes) {
  const body = box(2, '발표자 메모', MARGIN, TOP, 5500000, 5500000, notes.map((n) => paragraph(n, 14)).join(''), 'body', '1');
  return decl + '<p:notes' + NS + '><p:cSld><p:spTree>' + group + body + '</p:spTree></p:cSld>' + inherited + '</p:notes>';
}
function make(text, options) {
  const pagesToMake = pages(text, options.title);
  const withNotes = pagesToMake.some((page) => page.notes.length);
  const { parts, types } = masters(withNotes);
  const links = [rel('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml')];
  if (withNotes) links.push(rel('notes', 'notesMaster', 'notesMasters/notesMaster1.xml'));
  const ids = pagesToMake.map((item, i) => {
    const n = i + 1, file = 'ppt/slides/slide' + n + '.xml', id = 'rId' + (n + 1);
    const note = 'ppt/notesSlides/notesSlide' + n + '.xml';
    parts[file] = slideXml(item);
    types[file] = TYPE + 'slide';
    links.push(rel(id, 'slide', 'slides/slide' + n + '.xml'));
    const pageLinks = [rel('rId1', 'slideLayout', '../' + LAYOUT.slice(4))];
    if (item.notes.length) {
      parts[note] = notesXml(item.notes);
      types[note] = TYPE + 'notesSlide';
      parts[relPath(note)] = rels(rel('rId1', 'notesMaster', '../' + NOTES.slice(4)), rel('rId2', 'slide', '../slides/slide' + n + '.xml'));
      pageLinks.push(rel('rId2', 'notesSlide', '../notesSlides/notesSlide' + n + '.xml'));
    }
    parts[relPath(file)] = rels(...pageLinks);
    return '<p:sldId id="' + (255 + n) + '" r:id="' + id + '"/>';
  });
  parts[MAIN] = decl + '<p:presentation' + NS + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    (withNotes ? '<p:notesMasterIdLst><p:notesMasterId r:id="notes"/></p:notesMasterIdLst>' : '') +
    '<p:sldIdLst>' + ids.join('') + '</p:sldIdLst><p:sldSz cx="' + WIDTH + '" cy="' + HEIGHT + '" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>';
  parts[relPath(MAIN)] = rels(...links);
  types[MAIN] = TYPE + 'presentation.main';
  return packageOf(MAIN, parts, types, options);
}
function order(zip) {
  const tree = parse(zip.text(MAIN)), map = links(zip, MAIN);
  const ordered = each(tree, 'p:sldId').map((node) => ({ node, file: map.get(attr(node, 'r:id'))?.file })).filter((n) => n.file);
  const seen = new Set(ordered.map((r) => r.file));
  const extras = zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n) && !seen.has(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return { tree, list: [...ordered, ...extras.map((file) => ({ file }))] };
}
const notesOf = (zip, name) => [...links(zip, name).values()].filter((l) => l.type === 'notesSlide').map((l) => l.file);
module.exports = { make, order, notesOf, pages, paragraph, shapes, slideXml, notesXml, MAIN, TOP, MARGIN };
