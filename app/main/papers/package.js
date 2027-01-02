'use strict';
const { decl, REL, PKG, MAIN, namespaces, esc, parse, attr, addInside, patch } = require('./xml');

const folder = (name) => name.slice(0, name.lastIndexOf('/') + 1);
const relPath = (name) => folder(name) + '_rels/' + name.slice(folder(name).length) + '.rels';
const ctPart = (name, type) => '<Override PartName="/' + esc(name) + '" ContentType="' + esc(type) + '"/>';
function rel(id, type, target) {
  return '<Relationship Id="' + esc(id) + '" Type="' + esc(type.includes('://') ? type : REL + '/' + type) + '" Target="' + esc(target) + '"/>';
}
const rels = (...items) => decl + '<Relationships xmlns="' + PKG + '/relationships">' + items.join('') + '</Relationships>';
function target(part, to) {
  if (!to || /[:\\?#]/.test(to) || to.startsWith('//')) return '';
  const segments = (to[0] === '/' ? to.slice(1) : folder(part) + to).split('/');
  const out = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') { if (!out.length) return ''; out.pop(); }
    else out.push(segment);
  }
  return out.join('/');
}
function links(zip, part) {
  const root = parse(zip.text(relPath(part))).roots[0];
  const map = new Map();
  for (const node of root?.children ?? []) {
    if (node.name.split(':').at(-1) !== 'Relationship' || /^external$/i.test(attr(node, 'TargetMode'))) continue;
    const file = target(part, attr(node, 'Target'));
    if (file && zip.has(file)) map.set(attr(node, 'Id'), { file, type: attr(node, 'Type').split('/').at(-1), node });
  }
  return map;
}
function addPart(zip, part, type) {
  const xml = zip.text('[Content_Types].xml');
  const root = parse(xml).roots[0];
  if (!root) throw new Error('문서 형식 목록이 없어.');
  zip.set('[Content_Types].xml', patch(xml, [addInside(xml, root, ctPart(part, type))]));
}
function addLink(zip, part, type, to) {
  const file = relPath(part);
  const xml = zip.text(file) || rels();
  const root = parse(xml).roots[0];
  const ids = new Set(root.children.map((node) => attr(node, 'Id')));
  let n = 1;
  while (ids.has('rId' + n)) n += 1;
  const id = 'rId' + n;
  zip.set(file, patch(xml, [addInside(xml, root, rel(id, type, to))]));
  return id;
}
function packageOf(main, parts, types, { title, now }) {
  return {
    '[Content_Types].xml': decl + '<Types xmlns="' + PKG + '/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      ctPart('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml') +
      Object.entries(types).map(([name, type]) => ctPart(name, MAIN + type + '+xml')).join('') + '</Types>',
    '_rels/.rels': rels(rel('rId1', 'officeDocument', main), rel('rId2', PKG + '/relationships/metadata/core-properties', 'docProps/core.xml')),
    'docProps/core.xml': decl + '<cp:coreProperties xmlns:cp="' + PKG + '/metadata/core-properties" xmlns:dc="' + namespaces.dc + '" xmlns:dcterms="' + namespaces.dcterms + '" xmlns:xsi="' + namespaces.xsi + '"><dc:title>' + esc(title) + '</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">' + now.toISOString() + '</dcterms:created></cp:coreProperties>',
    ...parts
  };
}
module.exports = { relPath, rels, rel, packageOf, links, addPart, addLink };
