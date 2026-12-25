'use strict';
// 옛 문서(doc, xls, ppt). 회사 서버에는 아직 많다. 글자만 꺼내고 매크로는 보지 않는다.
const { isDate, dateText, tidy } = require('./office');
const ansi = (b) => new TextDecoder('windows-1252').decode(b);
const wide = (b) => b.toString('utf16le');
const LOCKED = () => Object.assign(new Error('암호'), { say: '암호가 걸린 문서라 못 읽어. 암호를 풀어 저장한 다음 다시 줘.' });

function doc(files) {
  const main = files.read('WordDocument'); const flags = main.readUInt16LE(10); if (flags & 0x100) throw LOCKED();
  const table = files.read(flags & 0x200 ? '1Table' : '0Table'); const at = main.readUInt32LE(0x1a2); const clx = table.subarray(at, at + main.readUInt32LE(0x1a6));
  let p = 0; while (clx[p] === 1) p += 3 + clx.readUInt16LE(p + 1);
  if (clx[p] !== 2) throw new Error('문서 본문을 찾을 수 없어.');
  const pieces = clx.subarray(p + 5, p + 5 + clx.readUInt32LE(p + 1)); const n = Math.floor((pieces.length - 4) / 12); let text = '';
  for (let i = 0; i < n; i += 1) {
    const length = pieces.readUInt32LE(i * 4 + 4) - pieces.readUInt32LE(i * 4); const fc = pieces.readUInt32LE((n + 1) * 4 + i * 8 + 2);
    text += fc & 0x40000000 ? ansi(main.subarray((fc & 0x3fffffff) / 2, (fc & 0x3fffffff) / 2 + length)) : wide(main.subarray(fc, fc + length * 2));
  }
  // 안쪽 필드부터 명령은 버리고 보이는 글만 남긴다.
  for (let before = ''; before !== text;) { before = text; text = text.replace(/\x13[^\x13\x14\x15]*(?:\x14([^\x13\x14\x15]*))?\x15/g, (_all, shown = '') => shown); }
  return text.replace(/\x07\x07/g, '\n').replace(/\x07/g, '\t').replace(/[\r\x0b\x0c]/g, '\n').replace(/[\x00-\x08\x0e-\x1f]/g, '');
}

// 글자 모음(SST)은 8KB마다 끊기고, 이어지는 조각은 글자 종류를 다시 적는다.
function sharedStrings(parts) {
  let part = 0; let at = 0; const out = [];
  const move = () => { while (part < parts.length && at >= parts[part].length) { part += 1; at = 0; } return part < parts.length; };
  const byte = () => (move() ? parts[part][at++] : 0); const u16 = () => byte() | (byte() << 8); const u32 = () => u16() + u16() * 65536;
  u32(); const count = Math.min(u32(), 2e6);
  while (out.length < count && move()) {
    let left = u16(); let flags = byte(); const rich = flags & 8 ? u16() : 0; const extra = flags & 4 ? u32() : 0; let text = '';
    while (left > 0) {
      if (at >= parts[part].length) { if (!move()) break; flags = byte(); }
      const width = flags & 1 ? 2 : 1; const take = Math.min(left, Math.floor((parts[part].length - at) / width)); if (!take) { at = parts[part].length; continue; }
      const b = parts[part].subarray(at, at + take * width); text += width === 2 ? wide(b) : b.toString('latin1'); at += take * width; left -= take;
    }
    out.push(text);
    for (let skip = rich * 4 + extra; skip > 0 && move();) { const step = Math.min(skip, parts[part].length - at); at += step; skip -= step; }
  }
  return out;
}
const packed = (v) => { const n = v & 2 ? v >> 2 : (() => { const b = Buffer.alloc(8); b.writeInt32LE(v & ~3, 4); return b.readDoubleLE(0); })(); return v & 1 ? n / 100 : n; };
function xls(files) {
  const b = files.read('Workbook'); if (!b) throw Object.assign(new Error('옛 엑셀'), { say: '아주 오래된 엑셀 파일이라 못 읽어. 엑셀에서 .xlsx로 저장해서 다시 줘.' });
  const names = []; const formats = new Map(); const styles = []; let shared = []; let from1904 = false; const tables = []; let cells = null; let waiting = null;
  let room = 12e6;
  const text = (d, at, length, wideFlag) => (wideFlag & 1 ? wide(d.subarray(at, at + length * 2)) : d.toString('latin1', at, at + length));
  for (let p = 0; p + 4 <= b.length;) {
    const type = b.readUInt16LE(p); const length = b.readUInt16LE(p + 2); const start = p; const d = b.subarray(p + 4, p + 4 + length); p += 4 + length;
    if (type === 0x2f) throw LOCKED();
    const put = (at, value) => { if (cells && value !== '' && (room -= String(value).length) > 0) { const row = d.readUInt16LE(0); (cells.get(row) || cells.set(row, []).get(row)).push([at, String(value).replace(/\s*\n\s*/g, ' ')]); } };
    const number = (xf, v) => (isDate(styles[xf], formats.get(styles[xf])) ? dateText(v, from1904) : tidy(String(v)));
    if (type === 0x809) { cells = null; const name = names.find((x) => x.at === start); if (name) { cells = new Map(); tables.push({ name: name.name, cells }); } } else if (type === 0x85) names.push({ at: d.readUInt32LE(0), name: text(d, 8, d[6], d[7]) });
    else if (type === 0x22) from1904 = d.readUInt16LE(0) === 1; else if (type === 0x41e) formats.set(d.readUInt16LE(0), text(d, 5, d.readUInt16LE(2), d[4])); else if (type === 0xe0) styles.push(d.readUInt16LE(2));
    else if (type === 0xfc) { const parts = [d]; while (p + 4 <= b.length && b.readUInt16LE(p) === 0x3c) { const more = b.readUInt16LE(p + 2); parts.push(b.subarray(p + 4, p + 4 + more)); p += 4 + more; } shared = sharedStrings(parts); } else if (!cells) continue;
    else if (type === 0xfd) put(d.readUInt16LE(2), shared[d.readUInt32LE(6)] ?? ''); else if (type === 0x203) put(d.readUInt16LE(2), number(d.readUInt16LE(4), d.readDoubleLE(6)));
    else if (type === 0x27e) put(d.readUInt16LE(2), number(d.readUInt16LE(4), packed(d.readInt32LE(6)))); else if (type === 0x204) put(d.readUInt16LE(2), text(d, 9, d.readUInt16LE(6), d[8]));
    else if (type === 0xbd) for (let i = 0; 4 + i * 6 + 6 <= d.length - 2; i += 1) put(d.readUInt16LE(2) + i, number(d.readUInt16LE(4 + i * 6), packed(d.readInt32LE(6 + i * 6))));
    else if (type === 0x205) put(d.readUInt16LE(2), d[7] ? '' : d[6] ? 'TRUE' : 'FALSE');
    else if (type === 0x06) { if (d.readUInt16LE(12) !== 0xffff) put(d.readUInt16LE(2), number(d.readUInt16LE(4), d.readDoubleLE(6))); else if (d[6] === 0) waiting = put.bind(null, d.readUInt16LE(2)); } else if (type === 0x207 && waiting) { waiting(text(d, 3, d.readUInt16LE(0), d[2])); waiting = null; }
  }
  return tables.filter((t) => t.cells.size).map((t) => `${tables.length > 1 || !/^Sheet\d+$/i.test(t.name) ? `[시트: ${t.name}]\n` : ''}${[...t.cells.entries()].sort((x, y) => x[0] - y[0]).map(([, row]) => { let at = 0; return row.sort((x, y) => x[0] - y[0]).map(([c, v]) => { const gap = '\t'.repeat(Math.min(60, c - at)); at = c; return gap + v; }).join(''); }).join('\n')}`).join('\n\n');
}

// 글은 두 곳에 나뉘어 있다: 제목과 본문은 차례 목록에, 글상자는 각 쪽의 그림에. 바탕 서식의 "제목을 입력하십시오"는 버린다.
function ppt(files) {
  const b = files.read('PowerPoint Document'); if (!b) throw new Error('문서 본문을 찾을 수 없어.');
  const outline = []; const boxes = []; let slide = 0;
  (function look(from, to, inList, inSlide) {
    for (let p = from; p + 8 <= to;) {
      const kind = b.readUInt16LE(p + 2); const length = b.readUInt32LE(p + 4); const start = p + 8; const end = Math.min(to, start + length); const box = (b[p] & 15) === 15;
      if (kind === 0x3f3 && inList === 0) outline.push([]);
      else if (kind === 0xfa0 || kind === 0xfa8) { const said = (kind === 0xfa0 ? wide(b.subarray(start, end)) : ansi(b.subarray(start, end))).replace(/[\r\x0b]/g, '\n').trim(); if (said && !/^\*$/.test(said)) { if (inList === 0 && outline.length) outline.at(-1).push(said); else if (inSlide) (boxes[inSlide - 1] ||= []).push(said); } }
      if (box && kind !== 0x3f8 && kind !== 0xfc9) look(start, end, kind === 0xff0 ? (b.readUInt16LE(p) >> 4) : inList, kind === 0x3ee ? (slide += 1) : inSlide);
      p = start + length;
    }
  }(0, b.length, -1, 0));
  const pages = Array.from({ length: Math.max(outline.length, boxes.length) }, (_, i) => { const first = outline[i] || []; return `[${i + 1}쪽]\n${[...first, ...(boxes[i] || []).filter((t) => !first.includes(t))].join('\n')}`; });
  return pages.join('\n\n');
}
module.exports = { doc, xls, ppt, LOCKED, packed };
