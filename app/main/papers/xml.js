'use strict';
const { decodeEntities: unesc } = require('../ingest/mime');

const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const MAIN = 'application/vnd.openxmlformats-officedocument.';
// These namespace identifiers are part of the document formats. They are never fetched.
const namespaces = {
  word: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  sheet: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  slides: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  drawing: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  dc: 'http://purl.org/dc/elements/1.1/',
  dcterms: 'http://purl.org/dc/terms/',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance'
};
const FONT = '맑은 고딕';
const ACCENT = '285785';

const clean = (value) => String(value ?? '').replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
const esc = (value) => clean(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]);
const attr = (node, name) => node?.attrs?.get(name) ?? '';
const each = (tree, name) => tree.byName.get(name) ?? [];
const child = (node, name) => node?.children.find((item) => item.name === name);

function parse(xml, { prefix = '', limit = Infinity } = {}) {
  const byName = new Map(), roots = [], stack = [];
  let nodes = 0, finished = 0, cut = false;
  const tokens = /<!--|<!\[CDATA\[|<\?|<\/?[\w:.-]+|<!|</g;
  for (let match; (match = tokens.exec(xml));) {
    const token = match[0], start = match.index;
    const close = { '<!--': '-->', '<![CDATA[': ']]>', '<?': '?>' }[token];
    if (close) {
      const at = xml.indexOf(close, tokens.lastIndex);
      if (at < 0) throw new Error('XML이 깨졌어.');
      tokens.lastIndex = at + close.length;
      continue;
    }
    if (token === '<!' || token === '<') throw new Error('XML 선언을 읽을 수 없어.');
    let end = tokens.lastIndex, quote = '';
    for (; end < xml.length; end += 1) {
      const ch = xml[end];
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
      else if (ch === '<') throw new Error('XML 태그가 깨졌어.');
    }
    if (end === xml.length) throw new Error('XML이 깨졌어.');
    const name = token.replace(/^<\/?/, '');
    if (token.startsWith('</')) {
      const node = stack.pop();
      if (node?.name !== name) throw new Error('XML 태그 짝이 맞지 않아.');
      node.close = start;
      node.end = end + 1;
      if (name === prefix && ++finished === limit) { cut = end + 1 < xml.length; break; }
    } else {
      if (++nodes > 550000) throw new Error('XML 항목이 너무 많아.');
      const raw = xml.slice(tokens.lastIndex, end);
      const attrs = new Map();
      const attribute = /\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
      let pos = 0;
      while (pos < raw.length) {
        attribute.lastIndex = pos;
        const m = attribute.exec(raw);
        if (!m) {
          if (!/^\s*\/?$/.test(raw.slice(pos))) throw new Error('XML 속성을 읽을 수 없어.');
          break;
        }
        attrs.set(m[1], unesc(m[2] ?? m[3]));
        pos = attribute.lastIndex;
      }
      const self = raw.endsWith('/');
      const parent = stack.at(-1);
      const node = { name, start, open: end + 1, close: end, end: end + 1, self, attrs, children: [], parent };
      (parent?.children ?? roots).push(node);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(node);
      if (!self) stack.push(node);
      else if (name === prefix && ++finished === limit) { cut = end + 1 < xml.length; break; }
    }
    tokens.lastIndex = end + 1;
  }
  if (stack.length && !cut) throw new Error('XML 태그 짝이 맞지 않아.');
  return { xml, byName, roots, cut };
}
const inner = (xml, n) => n && !n.self ? xml.slice(n.open, n.close) : '';
const raw = (xml, n) => xml.slice(n.start, n.end);
function content(xml, n) {
  const s = inner(xml, n);
  if (!s.includes('<')) return unesc(s);
  return [...s.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[^>]*>|([^<]+)/g)]
    .map(([, cdata, value]) => cdata ?? unesc(value ?? '')).join('');
}
function patch(xml, edits) {
  if (!edits.length) return xml;
  const result = [];
  let at = 0;
  for (const [start, end, value] of edits.sort((a, b) => a[0] - b[0])) {
    if (start < at) throw new Error('고칠 자리가 서로 겹쳐.');
    result.push(xml.slice(at, start), value);
    at = end;
  }
  return result.join('') + xml.slice(at);
}
const replaceNode = (n, value) => [n.start, n.end, value];
const afterNode = (n, value) => [n.end, n.end, value];
function addInside(xml, n, value) {
  return n.self ? replaceNode(n, xml.slice(n.start, n.end - 2) + '>' + value + '</' + n.name + '>') : [n.close, n.close, value];
}
function opening(xml, n, attributes) {
  let tag = xml.slice(n.start, n.open).replace(/\/?>$/, '>');
  for (const [key, value] of Object.entries(attributes)) {
    const re = new RegExp('\\s' + key + '\\s*=\\s*(?:"[^"]*"|\\x27[^\\x27]*\\x27)');
    const next = value === null ? '' : ' ' + key + '="' + esc(value) + '"';
    tag = re.test(tag) ? tag.replace(re, () => next) : tag.slice(0, -1) + next + '>';
  }
  return tag;
}
module.exports = { decl, REL, PKG, MAIN, namespaces, FONT, ACCENT, esc, clean, attr, each, child, parse, inner, raw, content, patch, replaceNode, afterNode, addInside, opening };
