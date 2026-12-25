'use strict';
// PDF의 짜임을 읽는다: 물건(object)을 찾고, 압축을 풀고, 쪽을 순서대로 늘어놓는다. 글자를 꺼내는 일은 pdfText.js가 한다.
const { inflateSync, inflateRawSync } = require('node:zlib');
const ONE = 100 * 1024 * 1024;
const PAGES = 500;
const SPACE = new Set([0, 9, 10, 12, 13, 32]); const EDGE = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));

// 낱말 나누기. 이름은 '/이름', 글은 { s: 바이트 }, 가리킴은 { ref }, 명령은 { op }로 돌려준다.
function createReader(b, at = 0, end = b.length) {
  let p = at;
  const skip = () => { for (; p < end; p += 1) { if (b[p] === 37) { while (p < end && b[p] !== 10 && b[p] !== 13) p += 1; } else if (!SPACE.has(b[p])) return; } };
  const word = () => { const from = p; while (p < end && !SPACE.has(b[p]) && !EDGE.has(b[p])) p += 1; return b.latin1Slice(from, p); };
  function string() {
    const out = []; let depth = 1; p += 1;
    for (; p < end; p += 1) {
      let c = b[p];
      if (c === 92) {
        c = b[p += 1]; const plain = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[c];
        if (plain !== undefined) out.push(plain); else if (c >= 48 && c <= 55) { let v = c - 48; for (let i = 0; i < 2 && b[p + 1] >= 48 && b[p + 1] <= 55; i += 1) v = v * 8 + b[p += 1] - 48; out.push(v & 255); } else if (c === 13) { if (b[p + 1] === 10) p += 1; } else if (c !== 10) out.push(c);
      } else if (c === 40) { depth += 1; out.push(c); } else if (c === 41) { depth -= 1; if (!depth) { p += 1; break; } out.push(c); } else out.push(c);
    }
    return { s: Buffer.from(out) };
  }
  function next(depth = 0) {
    skip(); if (p >= end) return undefined; if (depth > 60) throw new Error('PDF가 너무 깊어.');
    const c = b[p];
    if (c === 47) { p += 1; return `/${word().replace(/#([0-9a-fA-F]{2})/g, (_a, h) => String.fromCharCode(parseInt(h, 16)))}`; }
    if (c === 40) return string();
    if (c === 60 && b[p + 1] === 60) {
      p += 2; const map = {};
      for (;;) { skip(); if (p >= end) return map; if (b[p] === 62) { p += 2; return map; } const key = next(depth + 1); if (typeof key !== 'string' || key[0] !== '/') { if (key === undefined) return map; continue; } const value = next(depth + 1); if (value?.op === '>>') return map; map[key.slice(1)] = value; }
    }
    if (c === 60) { const stop = b.indexOf(62, p); const hex = b.latin1Slice(p + 1, stop < 0 ? end : stop).replace(/[^0-9a-fA-F]/g, ''); p = stop < 0 ? end : stop + 1; return { s: Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex') }; }
    if (c === 91) { p += 1; const list = []; for (;;) { skip(); if (p >= end) return list; if (b[p] === 93) { p += 1; return list; } const v = next(depth + 1); if (v !== undefined) list.push(v); } }
    if (EDGE.has(c)) { p += 1; if (c === 62 && b[p] === 62) { p += 1; return { op: '>>' }; } return { op: String.fromCharCode(c) }; }
    const w = word();
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(w)) {
      if (/^\d+$/.test(w)) { const back = p; skip(); if (b[p] >= 48 && b[p] <= 57) { const g = word(); skip(); if (/^\d+$/.test(g) && b[p] === 82 && (p + 1 >= end || SPACE.has(b[p + 1]) || EDGE.has(b[p + 1]))) { p += 1; return { ref: Number(w) }; } } p = back; }
      return Number(w);
    }
    return w === 'true' ? true : w === 'false' ? false : w === 'null' ? null : { op: w };
  }
  return { next, at: () => p, jump: (to) => { p = to; } };
}

function ascii85(b) {
  const out = Buffer.alloc(Math.min(ONE, b.length * 4 + 8)); let at = 0; let n = 0; let v = 0;
  for (const c of b) { if (c === 126 || at + 8 > out.length) break; if (c === 122 && !n) { at += 4; continue; } if (c < 33 || c > 117) continue; v = v * 85 + c - 33; n += 1; if (n === 5) { at = out.writeUInt32BE(v % 4294967296, at); n = 0; v = 0; } }
  if (n > 1) { for (let i = n; i < 5; i += 1) v = v * 85 + 84; out.writeUInt32BE(v % 4294967296, at); at += n - 1; }
  return out.subarray(0, at);
}
const inflate = (b) => { for (const f of [inflateSync, inflateRawSync]) { try { return f(b, { maxOutputLength: ONE, finishFlush: 2 }); } catch { /* 다른 방식으로 한 번 더 */ } } return null; };

function openPdf(b) {
  const objects = new Map(); let root = null; let lock = null;
  const get = (v) => { for (let i = 0; i < 20 && v && typeof v === 'object' && v.ref !== undefined; i += 1) v = objects.get(v.ref); return v && v.ref === undefined ? v : v ?? null; };
  // 목록(xref)이 깨진 파일이 많아서, 처음부터 훑어 물건을 찾는다. 뒤에 나온 것이 고친 것이다.
  const find = /(\d{1,10})[\s]+\d{1,5}[\s]+obj\b|\btrailer\b/g; const text = b.latin1Slice(0, b.length);
  for (let m; (m = find.exec(text));) {
    const r = createReader(b, find.lastIndex); let value; try { value = r.next(); } catch { continue; }
    if (!m[1]) { if (value?.Root) root = value.Root; lock ||= value?.Encrypt; continue; }
    const s = /^\s*stream(?:\r\n|\n|\r)/.exec(text.slice(r.at(), r.at() + 40));
    if (s && value && typeof value === 'object') {
      const from = r.at() + s[0].length; let to = from + (typeof value.Length === 'number' ? value.Length : -1);
      if (to < from || !/^\s*endstream/.test(text.slice(to, to + 20))) { to = text.indexOf('endstream', from); if (to < 0) to = b.length; }
      value = { dict: value, data: b.subarray(from, to) }; find.lastIndex = to;
      if (value.dict.Type === '/XRef') { if (value.dict.Root) root = value.dict.Root; lock ||= value.dict.Encrypt; continue; }
    } else find.lastIndex = r.at();
    objects.set(Number(m[1]), value);
    if (value?.dict?.Type === '/ObjStm' && !lock) {
      const plain = bytes(value); if (!plain) continue;
      const head = createReader(plain); const n = Math.min(100000, Number(get(value.dict.N)) || 0); const first = Number(get(value.dict.First)) || 0; const list = []; for (let i = 0; i < n; i += 1) list.push([head.next(), head.next()]);
      for (const [id, at] of list) { try { objects.set(id, createReader(plain, first + at).next()); } catch { /* 깨진 것 하나는 건너뛴다 */ } }
    }
  }
  function bytes(stream) {
    if (!stream?.dict) return null;
    let data = stream.data; const filters = [get(stream.dict.Filter)].flat().filter(Boolean).map(get); if (filters.length > 6) return null;
    for (const f of filters) { if (f === '/FlateDecode' || f === '/Fl') data = inflate(data); else if (f === '/ASCII85Decode' || f === '/A85') data = ascii85(data); else if (f === '/ASCIIHexDecode' || f === '/AHx') data = Buffer.from(data.toString('latin1').replace(/[^0-9a-fA-F]/g, ''), 'hex'); else return null; if (!data) return null; }
    return data;
  }
  // 쪽은 나무 모양으로 달려 있고, 글꼴 같은 것은 위에서 물려받는다.
  const pages = []; const seen = new Set();
  (function climb(node, up, depth) {
    const at = get(node); if (!at || depth > 200 || seen.has(at) || pages.length >= PAGES) return; seen.add(at);
    const own = { Resources: get(at.Resources) || up.Resources };
    if (at.Kids) for (const kid of get(at.Kids) || []) climb(kid, own, depth + 1); else if (at.Type === '/Page' || at.Contents) pages.push({ ...at, ...own });
  }(get(root)?.Pages ?? [...objects.values()].findLast((o) => o?.Type === '/Catalog')?.Pages, {}, 0));
  // 잠근 까닭: 'copy'는 내용 복사를 막아 둔 것, 'other'는 문서 보안 프로그램이 건 것, 'view'는 인쇄나 고치기만 막은 것
  const rule = lock && get(lock);
  return { pages, get, bytes, locked: lock ? rule?.Filter !== '/Standard' ? 'other' : Number(get(rule.P)) & 16 ? 'view' : 'copy' : '' };
}
module.exports = { openPdf, createReader };
