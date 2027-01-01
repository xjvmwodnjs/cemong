'use strict';
const { decl, MAIN: CONTENT, esc, attr, raw, each, child, patch, replaceNode, addInside, afterNode } = require('./xml');
const { relPath, rel, rels, links, addLink, addPart } = require('./package');
const { markdown } = require('./markdown');
const { corpus, replaceMatches, removeText } = require('./paragraphs');
const { order, notesOf, pages, paragraph, shapes, slideXml, notesXml, MAIN, TOP } = require('./slides');
const { noteMaster, TYPE, WIDTH, HEIGHT } = require('./slide-layout');

function freeName(zip, prefix) {
  let n = 1;
  while (zip.has(prefix + n + '.xml') || zip.has(relPath(prefix + n + '.xml'))) n += 1;
  return prefix + n + '.xml';
}
function dimensions(tree) {
  const size = each(tree, 'p:sldSz')[0];
  return {
    width: Math.max(3000000, Number(attr(size, 'cx')) || WIDTH),
    height: Math.max(3000000, Number(attr(size, 'cy')) || HEIGHT)
  };
}

function notesLink(zip) {
  const map = links(zip, MAIN);
  for (const { file, type } of map.values()) if (type === 'notesMaster') return file;
  let theme;
  for (const { file, type } of map.values()) if (type === 'slideMaster') {
    theme = [...links(zip, file).values()].find((l) => l.type === 'theme')?.file;
    if (theme) break;
  }
  if (!theme) return '';
  const file = freeName(zip, 'ppt/notesMasters/notesMaster');
  zip.set(file, noteMaster);
  zip.set(relPath(file), rels(rel('rId1', 'theme', '/' + theme)));
  addPart(zip, file, CONTENT + TYPE + 'notesMaster+xml');
  const id = addLink(zip, MAIN, 'notesMaster', '/' + file);
  const { tree } = order(zip);
  const masterList = each(tree, 'p:sldMasterIdLst')[0];
  const notesList = each(tree, 'p:notesMasterIdLst')[0];
  const node = '<p:notesMasterId r:id="' + id + '"/>';
  const next = tree.roots[0]?.children[0];
  const edit = notesList ? addInside(tree.xml, notesList, node) : masterList
    ? afterNode(masterList, '<p:notesMasterIdLst>' + node + '</p:notesMasterIdLst>')
    : [next.start, next.start, '<p:notesMasterIdLst>' + node + '</p:notesMasterIdLst>'];
  zip.set(MAIN, patch(tree.xml, [edit]));
  return file;
}
function saveNotes(zip, file, notes) {
  if (!notes.length) return true;
  const master = notesLink(zip);
  if (!master) return false;
  const name = freeName(zip, 'ppt/notesSlides/notesSlide');
  zip.set(name, notesXml(notes));
  zip.set(relPath(name), rels(rel('rId1', 'notesMaster', '/' + master), rel('rId2', 'slide', '/' + file)));
  addPart(zip, name, CONTENT + TYPE + 'notesSlide+xml');
  addLink(zip, file, 'notesSlide', '/' + name);
  return true;
}

function insertSlides(zip, change, presentation) {
  const reference = presentation.list[Number(change.slideAfter) - 1];
  if (!reference?.node) return { why: '그 장을 못 찾았어' };
  const layout = [...links(zip, reference.file).values()].find((x) => x.type === 'slideLayout');
  if (!layout) return { why: '그 장에서 새 장에 쓸 레이아웃을 못 찾았어' };
  const { width, height } = dimensions(presentation.tree);
  const added = pages(change.add, '', width, height);
  if (added.some((p) => p.notes.length) && !notesLink(zip)) return { why: '발표자 메모 틀을 못 찾았어' };
  const used = new Set(presentation.list.map((x) => Number(attr(x.node, 'id'))));
  const nodes = [];
  let slideId = 256;
  for (const page of added) {
    while (used.has(slideId)) slideId += 1;
    const file = freeName(zip, 'ppt/slides/slide');
    zip.set(file, slideXml(page, width, height));
    zip.set(relPath(file), rels(rel('rId1', 'slideLayout', '/' + layout.file)));
    addPart(zip, file, CONTENT + TYPE + 'slide+xml');
    const id = addLink(zip, MAIN, 'slide', '/' + file);
    saveNotes(zip, file, page.notes);
    nodes.push('<p:sldId id="' + slideId++ + '" r:id="' + id + '"/>');
  }
  const fresh = order(zip).tree;
  const anchor = each(fresh, 'p:sldId').find((n) => attr(n, 'id') === attr(reference.node, 'id'));
  zip.set(MAIN, patch(fresh.xml, [afterNode(anchor, nodes.join(''))]));
  return { did: added.length + '장을 더했어' };
}

function addText(zip, presentation, selected, change) {
  const scope = corpus(zip, selected.map((s) => s.file), 'pptx');
  const matches = change.end ? [] : scope.flatMap((part) => part.paras.filter((p) => p.text === change.after).map((p) => ({ part, p })));
  if (!change.end && matches.length !== 1) return { why: matches.length ? matches.length + '곳이라 어디인지 모르겠어' : '그 글을 못 찾았어' };
  const part = matches[0]?.part ?? scope.at(-1);
  if (!part) return { why: '그 장을 못 찾았어' };
  const { tree, xml, name } = part;
  const blocks = markdown(change.add);
  const notes = blocks.filter((b) => b.type === 'note');
  const body = blocks.filter((b) => b.type !== 'note');
  if (!blocks.length) return { why: '더할 글이 없어' };
  if (notes.length) {
    const file = notesOf(zip, name)[0];
    if (file) {
      const existing = corpus(zip, [file], 'pptx')[0];
      const placeholder = each(existing.tree, 'p:sp').find((n) => attr(child(child(child(n, 'p:nvSpPr'), 'p:nvPr'), 'p:ph'), 'type') === 'body');
      const tx = child(placeholder, 'p:txBody');
      if (!tx) return { why: '발표자 메모 자리를 못 찾았어' };
      zip.set(file, patch(existing.xml, [addInside(existing.xml, tx, notes.map((n) => paragraph(n, 14)).join(''))]));
    } else if (!saveNotes(zip, name, notes)) return { why: '발표자 메모 틀을 못 찾았어' };
  }
  if (body.length) {
    const anchor = matches[0]?.p.node ?? [...part.paras].reverse().find((p) => p.node.parent?.name === 'p:txBody')?.node;
    const spTree = each(tree, 'p:spTree')[0];
    const { width } = dimensions(presentation.tree);
    let id = 1;
    for (const n of each(tree, 'p:cNvPr')) id = Math.max(id, Number(attr(n, 'id')) || 0);
    const props = child(anchor, 'a:pPr');
    const size = Math.max(12, Math.min(32, Math.round(Number(attr(child(child(anchor, 'a:r'), 'a:rPr'), 'sz')) / 100) || 18));
    const plain = body.every((b) => b.type !== 'table');
    if (plain && anchor && ['p:txBody', 'a:txBody'].includes(anchor.parent?.name)) {
      const inserted = body.filter((b) => !b.rule).map((b) => paragraph(b, size, '', props ? raw(xml, props) : '')).join('');
      zip.set(name, patch(xml, [afterNode(anchor, inserted)]));
    } else {
      let bottom = TOP;
      let owner = anchor;
      while (owner?.parent && owner.parent !== spTree) owner = owner.parent;
      for (const n of spTree.children) {
        const transform = child(child(n, 'p:spPr'), 'a:xfrm') ?? child(n, 'p:xfrm');
        bottom = Math.max(bottom, (Number(attr(child(transform, 'a:off'), 'y')) || 0) + (Number(attr(child(transform, 'a:ext'), 'cy')) || 0));
      }
      const extra = shapes(body, 12, bottom + 100000, id + 1, width);
      const ext = child(spTree, 'p:extLst');
      const place = !change.end && owner?.parent === spTree ? afterNode(owner, extra) :
        ext ? [ext.start, ext.start, extra] : addInside(xml, spTree, extra);
      zip.set(name, patch(xml, [place]));
    }
  }
  return { did: '장에 글을 더했어' };
}

function edit(zip, change, set) {
  const presentation = order(zip);
  if (Object.hasOwn(change, 'slideAfter') && typeof change.add === 'string') return insertSlides(zip, change, presentation);
  const selected = change.slide === undefined ? presentation.list : [presentation.list[Number(change.slide) - 1]].filter(Boolean);
  if (!selected.length) return { why: '그 장을 못 찾았어' };
  if (Object.hasOwn(change, 'find') || typeof change.remove === 'string') {
    const names = new Set(selected.flatMap(({ file }) => [file, ...notesOf(zip, file),
      ...[...links(zip, file).values()].filter((l) => l.type === 'comments').map((l) => l.file)]));
    const parts = corpus(zip, [...names], 'pptx');
    // Classic PowerPoint comments use p:text directly.
    for (const part of parts) for (const node of each(part.tree, 'p:text')) {
      const text = require('./xml').content(part.xml, node);
      part.paras.push({ node, text, pieces: [{ node, text }] });
    }
    return Object.hasOwn(change, 'find') ? replaceMatches(parts, change, set) : removeText(parts, change.remove, set);
  }
  if (typeof change.add === 'string' && (change.end || typeof change.after === 'string')) return addText(zip, presentation, selected, change);
  return { why: '파워포인트에서 할 수 없는 고치기야' };
}
module.exports = { edit };
