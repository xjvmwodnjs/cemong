'use strict';
const { decl, REL, MAIN: CONTENT, namespaces, FONT, ACCENT, esc, parse, each, child, attr, raw, patch, afterNode, addInside } = require('./xml');
const { packageOf, rel, rels, links, addPart, addLink } = require('./package');
const { markdown } = require('./markdown');
const { corpus, replaceMatches, removeText } = require('./paragraphs');

const W = namespaces.word;
const NS = ' xmlns:w="' + W + '" xmlns:r="' + REL + '"';
const MAIN = 'word/document.xml';
const font = '<w:rFonts w:ascii="' + FONT + '" w:hAnsi="' + FONT + '" w:eastAsia="' + FONT + '" w:cs="' + FONT + '"/>';
const styles = decl + '<w:styles' + NS + '><w:docDefaults><w:rPrDefault><w:rPr>' + font + '<w:sz w:val="22"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="' + ACCENT + '"/><w:sz w:val="56"/></w:rPr></w:style>' +
  [1, 2, 3, 4].map((n) => '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="220" w:after="100"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:color w:val="' + ACCENT + '"/><w:sz w:val="' + (38 - n * 4) + '"/></w:rPr></w:style>').join('') +
  '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="480"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:fill="F1F4F7"/></w:pPr></w:style></w:styles>';
const numLevel = (i, ordered) => {
  const left = 480 * (i + 1);
  return '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + (ordered ? 'decimal' : 'bullet') + '"/><w:lvlText w:val="' + (ordered ? '%' + (i + 1) + '.' : ['•', '◦', '▪'][i]) +
    '"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="' + left + '"/></w:tabs><w:ind w:left="' + left + '" w:hanging="240"/></w:pPr><w:rPr>' + font + '</w:rPr></w:lvl>';
};
const abstract = (id, ordered) => '<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="multilevel"/>' + [0, 1, 2].map((i) => numLevel(i, ordered)).join('') + '</w:abstractNum>';
const numbering = (ids) => decl + '<w:numbering' + NS + '>' + abstract(0, false) + abstract(1, true) +
  ids.map(([id, ordered]) => '<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + Number(ordered) + '"/></w:num>').join('') + '</w:numbering>';
const tableBorder = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((edge) => '<w:' + edge + ' w:val="single" w:sz="4" w:color="ACBBCA"/>').join('') + '</w:tblBorders>';

function runsOf(block) {
  return (block.runs ?? [block]).map(({ text, b, i }) => '<w:r>' +
    (b || i ? '<w:rPr>' + (b ? '<w:b/>' : '') + (i ? '<w:i/>' : '') + '</w:rPr>' : '') +
    String(text).split(/([\n\t])/).map((s) => s === '\n' ? '<w:br/>' : s === '\t' ? '<w:tab/>' : '<w:t xml:space="preserve">' + esc(s) + '</w:t>').join('') + '</w:r>').join('');
}
function paragraph(b, pPr, num) {
  const style = b.style ?? (b.type === 'h' ? 'Heading' + b.level : b.quote ? 'Quote' : b.code ? 'Code' : '');
  const border = b.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="' + ACCENT + '"/></w:pBdr>' : '';
  const props = pPr ?? ((style ? '<w:pStyle w:val="' + esc(style) + '"/>' : '') +
    (num ? '<w:numPr><w:ilvl w:val="' + b.level + '"/><w:numId w:val="' + num + '"/></w:numPr>' : '') + border);
  return '<w:p>' + (props && (props.startsWith('<w:pPr>') || props === '<w:pPr/>' ? props : '<w:pPr>' + props + '</w:pPr>')) + runsOf(b) + '</w:p>';
}
function table(b, tablePr) {
  const columns = b.rows.reduce((max, r) => Math.max(max, r.length), 1);
  const grid = '<w:tblGrid>' + '<w:gridCol/>'.repeat(columns) + '</w:tblGrid>';
  const out = b.rows.map((r, i) => {
    const header = b.head && i === 0;
    return '<w:tr>' + (header ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
      Array.from({ length: columns }, (_, j) => '<w:tc>' + (header ? '<w:tcPr><w:shd w:val="clear" w:fill="DEEAF5"/></w:tcPr>' : '') +
        paragraph({ text: r[j] ?? '', b: header }) + '</w:tc>').join('') + '</w:tr>';
  }).join('');
  return '<w:tbl>' + (tablePr || '<w:tblPr><w:tblW w:w="0" w:type="auto"/>' + tableBorder + '</w:tblPr>') + grid + out + '</w:tbl>';
}
function make(text, options) {
  const blocks = markdown(text), ids = [];
  if (options.title) blocks.unshift({ type: 'p', style: 'Title', text: options.title });
  const group = new Map();
  const body = blocks.map((b) => {
    let num;
    if (b.type === 'li') {
      num = group.get(b.ordered);
      if (!num) {
        num = ids.length + 1;
        ids.push([num, b.ordered]);
        group.set(b.ordered, num);
      }
    } else group.clear();
    return b.type === 'table' ? table(b) : paragraph(b, undefined, num);
  }).join('');
  const parts = {
    [MAIN]: decl + '<w:document' + NS + '><w:body>' + body + '<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>',
    'word/_rels/document.xml.rels': rels(rel('rId1', 'styles', 'styles.xml'), rel('rId2', 'numbering', 'numbering.xml'), rel('rId3', 'footer', 'footer1.xml')),
    'word/styles.xml': styles,
    'word/numbering.xml': numbering(ids),
    'word/footer1.xml': decl + '<w:ftr' + NS + '><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>'
  };
  return packageOf(MAIN, parts, {
    [MAIN]: 'wordprocessingml.document.main', 'word/styles.xml': 'wordprocessingml.styles',
    'word/numbering.xml': 'wordprocessingml.numbering', 'word/footer1.xml': 'wordprocessingml.footer'
  }, options);
}
const names = (zip) => {
  const linked = [...links(zip, MAIN).values()].filter((l) => /^(header|footer|footnotes|endnotes|comments)$/.test(l.type)).map((l) => l.file);
  return [...new Set([MAIN, ...linked, ...zip.names.filter((n) => /^word\/(?:header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(n))])];
};

function listIds(zip, blocks) {
  const types = new Set(blocks.filter((b) => b.type === 'li').map((b) => b.ordered));
  const ids = new Map();
  if (!types.size) return ids;
  const linked = [...links(zip, MAIN).values()].find((l) => l.type === 'numbering');
  const file = linked?.file ?? 'word/numbering.xml';
  const xml = zip.text(file);
  if (!xml) {
    if (!zip.has('[Content_Types].xml')) return ids;
    for (const ordered of types) ids.set(ordered, ids.size + 1);
    zip.set(file, numbering([...ids].map(([ordered, id]) => [id, ordered])));
    addLink(zip, MAIN, 'numbering', 'numbering.xml');
    addPart(zip, file, CONTENT + 'wordprocessingml.numbering+xml');
    return ids;
  }
  const tree = parse(xml), root = tree.roots[0];
  const defs = each(tree, 'w:abstractNum'), numbers = each(tree, 'w:num');
  const defIds = new Set(defs.map((n) => Number(attr(n, 'w:abstractNumId'))));
  const numIds = new Set(numbers.map((n) => Number(attr(n, 'w:numId'))));
  let def = 0, id = 1, newDefs = '', newNums = '';
  for (const ordered of types) {
    const existing = defs.find((n) => {
      const levels = n.children.filter((l) => l.name === 'w:lvl');
      return levels.length >= 3 && levels.slice(0, 3).every((l) => attr(child(l, 'w:numFmt'), 'w:val') === (ordered ? 'decimal' : 'bullet'));
    });
    while (defIds.has(def)) def += 1;
    while (numIds.has(id)) id += 1;
    const use = existing ? attr(existing, 'w:abstractNumId') : def;
    if (!existing) newDefs += abstract(def++, ordered);
    newNums += '<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + use + '"/></w:num>';
    ids.set(ordered, id++);
  }
  const end = child(root, 'w:numIdMacAtCleanup');
  const at = numbers[0] ?? end;
  const edits = at ? [[at.start, at.start, newDefs], end ? [end.start, end.start, newNums] : addInside(xml, root, newNums)]
    : [addInside(xml, root, newDefs + newNums)];
  zip.set(file, patch(xml, edits));
  return ids;
}

function add(zip, part, change, set) {
  const { xml, tree, paras } = part;
  const body = each(tree, 'w:body')[0];
  const hits = change.end ? [] : paras.filter((p) => p.text === change.after);
  if (!change.end && hits.length !== 1) return { why: hits.length ? hits.length + '곳이라 어디인지 모르겠어' : '그 글을 못 찾았어' };
  let anchor = hits[0]?.node;
  if (anchor) while (anchor.parent && anchor.parent !== body) anchor = anchor.parent;
  const models = new Map();
  const styleFile = [...links(zip, MAIN).values()].find((l) => l.type === 'styles')?.file ?? 'word/styles.xml';
  const known = new Set(each(parse(zip.text(styleFile)), 'w:style').map((n) => attr(n, 'w:styleId')));
  for (const p of paras) {
    const props = child(p.node, 'w:pPr'), key = attr(child(props, 'w:pStyle'), 'w:val') || 'Normal';
    if (props && !child(props, 'w:sectPr') && !models.has(key)) models.set(key, raw(xml, props));
  }
  const existingTable = child(each(tree, 'w:tbl')[0], 'w:tblPr');
  const anchorProps = child(hits[0]?.node, 'w:pPr');
  const ordinary = anchorProps && !child(anchorProps, 'w:sectPr') && !child(anchorProps, 'w:numPr') &&
    !/^Heading/i.test(attr(child(anchorProps, 'w:pStyle'), 'w:val')) ? raw(xml, anchorProps) : models.get('Normal');
  const blocks = markdown(change.add), ids = listIds(zip, blocks);
  const inserted = blocks.map((b) => {
    if (b.type === 'table') return table(b, existingTable && raw(xml, existingTable));
    if (b.type === 'li' && ids.has(b.ordered)) return paragraph(b, undefined, ids.get(b.ordered));
    if (b.type === 'li') return paragraph({ ...b, text: (b.ordered ? '1. ' : '• ') + b.text, runs: undefined }, ordinary);
    const key = b.type === 'h' ? 'Heading' + b.level : b.quote ? 'Quote' : b.code ? 'Code' : '';
    return paragraph(b, models.get(key) ?? (key && known.has(key) || b.rule ? undefined : ordinary ?? (key ? '<w:pPr/>' : undefined)));
  }).join('');
  if (!inserted) return { why: '더할 글이 없어' };
  const section = child(body, 'w:sectPr');
  const edit = anchor ? afterNode(anchor, inserted) : section ? [section.start, section.start, inserted] : addInside(xml, body, inserted);
  set(MAIN, patch(xml, [edit]));
  return { did: '문서에 글을 더했어' };
}
function edit(zip, change, set) {
  if (Object.hasOwn(change, 'find')) return replaceMatches(corpus(zip, names(zip), 'docx'), change, set);
  if (typeof change.remove === 'string') return removeText(corpus(zip, names(zip), 'docx'), change.remove, set);
  if (typeof change.add === 'string' && (change.end || typeof change.after === 'string')) return add(zip, corpus(zip, [MAIN], 'docx')[0], change, set);
  return { why: '워드에서 할 수 없는 고치기야' };
}
module.exports = { make, edit, names, MAIN };
