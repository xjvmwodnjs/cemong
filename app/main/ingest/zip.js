'use strict';
// ZIP 읽기. 문서(docx, pptx, hwpx 등)도 압축 파일(.zip)도 같은 문을 지난다. 부풀린 압축과 깨진 항목은 열기 전에 막는다.
const { crc32, inflateRawSync } = require('node:zlib');
const { decodeBytes, decodeEntities } = require('./mime');

const TOTAL = 400 * 1024 * 1024; // 모두 풀었을 때의 크기
const ONE = 100 * 1024 * 1024;   // 항목 하나를 풀었을 때의 크기
const MOST = 10000;

// 끝의 주석을 건너뛰어 목록의 끝 기록을 찾는다.
function directoryEnd(buffer) {
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 65557); at -= 1) {
    if (buffer.readUInt32LE(at) === 0x06054b50 && at + 22 + buffer.readUInt16LE(at + 20) === buffer.length) return at;
  }
  throw new Error('ZIP 목록이 없어.');
}

// 목록의 길이와 풀었을 때의 크기를 먼저 본다.
function openZip(buffer) {
  const end = directoryEnd(buffer);
  const count = buffer.readUInt16LE(end + 10);
  const dataEnd = buffer.readUInt32LE(end + 16);
  let at = dataEnd;
  const stop = at + buffer.readUInt32LE(end + 12);
  if (count > MOST || stop > end || buffer.readUInt32LE(end + 4) !== 0 || count !== buffer.readUInt16LE(end + 8)) throw new Error('ZIP 항목 한도 또는 형식이 맞지 않아.');
  const entries = new Map();
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > stop || buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('ZIP 항목이 깨졌어.');
    const nameLength = buffer.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    if (next > stop) throw new Error('ZIP 항목 길이가 맞지 않아.');
    const name = decodeBytes(buffer.subarray(at + 46, at + 46 + nameLength)).replace(/\\/g, '/'); // 우리나라 압축 프로그램은 이름을 CP949로 적기도 한다
    const entry = { flags: buffer.readUInt16LE(at + 8), method: buffer.readUInt16LE(at + 10), crc: buffer.readUInt32LE(at + 16), compressed: buffer.readUInt32LE(at + 20), size: buffer.readUInt32LE(at + 24), offset: buffer.readUInt32LE(at + 42) };
    total += entry.size;
    if (total > TOTAL || entries.has(name)) throw new Error('ZIP 압축 해제 한도 또는 항목 이름이 맞지 않아.');
    entries.set(name, entry);
    at = next;
  }
  if (at !== stop) throw new Error('ZIP 목록 길이가 맞지 않아.');

  // 목록에 적힌 크기만큼만 푼다. 다르면 깨졌거나 속인 것이다.
  function bytes(name) {
    const entry = entries.get(name);
    if (!entry) return null;
    const { offset, compressed, size, method, flags } = entry;
    if (size > ONE || offset + 30 > dataEnd || buffer.readUInt32LE(offset) !== 0x04034b50 || (flags & 1) || buffer.readUInt16LE(offset + 8) !== method) throw new Error('ZIP 파일 머리글이 깨졌어.');
    const start = offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28);
    if (start + compressed > dataEnd || (method !== 0 && method !== 8)) throw new Error('ZIP 압축 형식이 달라.');
    const data = buffer.subarray(start, start + compressed);
    const plain = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, size) });
    if (plain.length !== size || crc32(plain) !== entry.crc) throw new Error('ZIP 압축 해제 결과가 맞지 않아.');
    return plain;
  }
  return {
    names: [...entries.keys()], has: (name) => entries.has(name), size: (name) => entries.get(name)?.size || 0,
    locked: () => [...entries.values()].some((e) => e.flags & 1), bytes,
    text: (name) => { const b = bytes(name); return b ? decodeBytes(b) : ''; },
    // 'slide2' 다음에 'slide10'이 오게 번호 순서로
    list: (shape) => [...entries.keys()].map((n) => shape.exec(n)).filter(Boolean).sort((a, b) => Number(a[1]) - Number(b[1])).map((m) => m[0])
  };
}

/* XML에서 문단과 표를 글로 옮긴다. 이름만 다르고 짜임은 워드, 파워포인트, 한글, 오픈오피스가 같다.
   p: 문단, t: 글이 든 곳(없으면 문단 안의 글 모두), tab·br·cell·row: 탭, 줄바꿈, 칸, 줄, skip: 버릴 곳 */
function walk(xml, { p, t = null, tab = [], br = [], cell = [], row = [], skip = [], on = {} }) {
  const out = []; let line = ''; let paras = 0; let texts = 0; let skipping = 0; let cells = 0; let repeat = [];
  const flush = () => { out.push(line.replace(/[\t ]+$/, '')); line = ''; };
  const tag = /<(\/?)([\w:.-]+)([^>]*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<[!?][^>]*>|([^<]+)/g;
  for (let m; (m = tag.exec(xml));) {
    const [, close, name, attrs, self, cdata, plain] = m;
    if (name === undefined) {
      const said = cdata ?? plain;
      if (said !== undefined && !skipping && (t ? texts : paras)) line += cdata === undefined ? decodeEntities(said) : said;
      continue;
    }
    if (skip.includes(name)) { if (!self) skipping += close ? -1 : 1; continue; }
    if (skipping) continue;
    if (!close && on[name]) line += on[name](attrs) ?? '';
    if (p.includes(name)) {
      if (self) { if (!cells) flush(); continue; }
      if (!close) { if (line && !cells) flush(); paras += 1; } else { paras -= 1; if (cells) line += ' '; else flush(); }
    } else if (t?.includes(name)) { if (!self) texts += close ? -1 : 1; } else if (!close && tab.includes(name)) line += '\t';
    else if (!close && br.includes(name)) line += cells ? ' ' : '\n';
    else if (cell.includes(name)) {
      if (!close) { cells += 1; repeat.push(Math.min(30, Number(/columns-repeated="(\d+)"/.exec(attrs)?.[1] || 1))); }
      if (close || self) { cells -= 1; line = line.replace(/ +$/, '') + '\t'.repeat(repeat.pop() || 1); }
    } else if (row.includes(name) && close) { const inside = cells; cells = 0; if (line.trim()) flush(); else line = ''; cells = inside; }
  }
  if (line.trim()) flush();
  return out.join('\n').replace(/\n+$/, '');
}
module.exports = { openZip, walk };
