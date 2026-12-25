'use strict';
// 한글 문서(.hwp 5.0 이상). 문단의 글과 표의 칸만 꺼낸다. 형식은 한컴이 공개한 문서 파일 형식을 따른다.
const { inflateRawSync } = require('node:zlib');
const { LOCKED } = require('./oldOffice');
const { PICTURE } = require('./office');
const ONE = 100 * 1024 * 1024;
const PARA = 67; const LIST = 72; const TABLE = 77;
// 글 사이에 낀 조종 글자. 이 번호들은 여덟 칸을 차지한다.
const WIDE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);

function paragraph(d) {
  let text = '';
  for (let i = 0; i + 2 <= d.length;) {
    const c = d.readUInt16LE(i);
    if (c >= 32) { let j = i; while (j + 2 <= d.length && d.readUInt16LE(j) >= 32) j += 2; text += d.toString('utf16le', i, j); i = j; continue; }
    if (c === 9) text += '\t'; else if (c === 10) text += '\n'; else if (c === 24) text += '-'; else if (c === 30 || c === 31) text += ' ';
    i += WIDE.has(c) ? 16 : 2;
  }
  return text.trimEnd();
}
function section(b) {
  const out = []; let table = null; let row = '';
  const endRow = () => { if (row.trim()) out.push(row.replace(/[\t ]+$/, '')); row = ''; };
  for (let p = 0; p + 4 <= b.length;) {
    const head = b.readUInt32LE(p); p += 4; const kind = head & 1023; const level = (head >>> 10) & 1023; let size = head >>> 20; if (size === 4095) { size = b.readUInt32LE(p); p += 4; }
    const d = b.subarray(p, p + size); p += size;
    if (kind === TABLE && !table) { table = { level, row: -1, col: 0 }; continue; }
    if (table && level < table.level) { endRow(); table = null; }
    if (table && kind === LIST && level === table.level && d.length >= 12) { const [col, at] = [d.readUInt16LE(8), d.readUInt16LE(10)]; if (at !== table.row) { endRow(); table.row = at; table.col = 0; } row = row.trimEnd() + '\t'.repeat(Math.min(60, Math.max(0, col - table.col))); table.col = col; continue; }
    if (kind !== PARA) continue;
    const text = paragraph(d); if (table) row += `${text.replace(/\s*\n\s*/g, ' ')} `; else out.push(text);
  }
  endRow();
  return out.join('\n');
}
function hwp(files) {
  const head = files.read('FileHeader'); if (!head || !head.toString('latin1', 0, 17).startsWith('HWP Document File')) throw new Error('한글 문서가 아니야.');
  const flags = head.readUInt32LE(36); if (flags & 2) throw LOCKED();
  if (flags & 4) throw Object.assign(new Error('배포용'), { say: '배포용으로 잠근 한글 문서라 못 읽어. 원본 문서를 받거나, 한글에서 연 다음 필요한 곳을 골라서 물어봐 줘.' });
  const plain = (b) => (flags & 1 ? inflateRawSync(b, { maxOutputLength: ONE, finishFlush: 2 }) : b);
  const names = files.names.filter((n) => /^BodyText\/Section\d+$/.test(n)).sort((a, b) => Number(a.match(/\d+$/)[0]) - Number(b.match(/\d+$/)[0])); if (!names.length) throw new Error('문서 본문을 찾을 수 없어.');
  const pictures = files.names.filter((n) => /^BinData\//.test(n) && PICTURE.test(n)).map((n) => ({ name: n.slice(8), size: files.read(n).length, bytes: () => { const b = files.read(n); try { return plain(b); } catch { return b; } } }));
  return { text: names.map((n) => section(plain(files.read(n)))).join('\n\n'), pictures };
}
module.exports = { hwp };
