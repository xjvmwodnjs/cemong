'use strict';
// 엑셀 이진 통합 문서(.xlsb). 큰 표를 줄여 담을 때 쓴다. 짜임은 xlsx와 같고 시트만 이진 기록이다. 수식과 매크로는 실행하지 않는다.
const ROW = 0; const ITEM = 19; const FORMAT = 44; const STYLE = 47; const PROPS = 153; const SHEET = 156; const STYLES = 617; const STYLES_END = 618;

// 기록 하나씩: [종류, 내용]
function* records(b) {
  for (let p = 0; p < b.length;) {
    let type = b[p++]; if (type & 128) type = (type & 127) | ((b[p++] & 127) << 7);
    let size = 0; for (let i = 0; i < 4; i += 1) { const c = b[p++]; size |= (c & 127) << (i * 7); if (!(c & 128)) break; }
    yield [type, b.subarray(p, p + size)]; p += size;
  }
}
// 길이가 앞에 적힌 글. 다음 자리도 알려 준다.
const string = (d, at) => { const n = d.readUInt32LE(at); const end = n === 0xffffffff ? at + 4 : at + 4 + n * 2; return [n === 0xffffffff ? '' : d.toString('utf16le', at + 4, end), end]; };

/* links: 관계 번호 → 문서 안의 자리, tools: office.js와 oldOffice.js의 셈(isDate, dateText, tidy, packed) */
function xlsb(zip, links, { isDate, dateText, tidy, packed }) {
  const of = (name) => (zip.has(name) ? records(zip.bytes(name)) : []);
  const shared = []; for (const [type, d] of of('xl/sharedStrings.bin')) if (type === ITEM) shared.push(string(d, 1)[0]);
  const codes = new Map(); const styles = []; let inside = false;
  for (const [type, d] of of('xl/styles.bin')) { if (type === FORMAT) codes.set(d.readUInt16LE(0), string(d, 2)[0]); else if (type === STYLES || type === STYLES_END) inside = type === STYLES; else if (type === STYLE && inside) styles.push(d.readUInt16LE(2)); }
  let from1904 = false; const sheets = [];
  for (const [type, d] of of('xl/workbook.bin')) { if (type === PROPS) from1904 = Boolean(d.readUInt32LE(0) & 1); else if (type === SHEET) { const [id, next] = string(d, 8); sheets.push({ title: string(d, next)[0], file: links.get(id) }); } }
  const number = (style, v) => (isDate(styles[style], codes.get(styles[style])) ? dateText(v, from1904) : tidy(String(v)));
  const out = []; let room = 12e6; // 같은 긴 글을 수많은 칸이 가리키는 파일이 있다
  for (const { title, file } of sheets) {
    const lines = []; let line = ''; let at = 0; const flush = () => { if (line.trim()) lines.push(line); line = ''; at = 0; };
    for (const [type, d] of of(file)) {
      if (type === ROW) { flush(); continue; }
      if (type < 2 || type > 10 || type === 3 || d.length < 9) continue;
      const column = d.readUInt32LE(0); const style = d.readUInt32LE(4) & 0xffffff;
      const value = type === 7 ? shared[d.readUInt32LE(8)] ?? '' : type === 6 || type === 8 ? string(d, 8)[0] : type === 4 || type === 10 ? (d[8] ? 'TRUE' : 'FALSE') : number(style, type === 2 ? packed(d.readInt32LE(8)) : d.readDoubleLE(8));
      if (!value || (room -= value.length) < 0) continue;
      line += '\t'.repeat(Math.min(60, Math.max(0, column - at))) + value.replace(/\s*\n\s*/g, ' '); at = column;
    }
    flush();
    if (lines.length) out.push(`${sheets.length > 1 || !/^Sheet\d+$/i.test(title) ? `[시트: ${title}]\n` : ''}${lines.join('\n')}`);
  }
  return out.join('\n\n');
}
module.exports = { xlsb };
