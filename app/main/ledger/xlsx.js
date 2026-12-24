'use strict';
// 엑셀 파일(xlsx) 쓰기. 글자와 숫자, 날짜만 있는 표면 충분해서 라이브러리 없이 직접 만든다. 수식은 넣지 않는다.
const { promisify } = require('node:util');
const { deflateRaw, crc32 } = require('node:zlib');
const { createBreath } = require('../breath');

const pack = promisify(deflateRaw); // 압축은 다른 줄에서 돌아 화면을 멈추지 않는다

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org';
const MARKS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => MARKS[c]).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
const column = (n) => { let s = ''; for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const serial = (day) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86400000) + 25569; // 엑셀의 날짜 번호

async function zip(files) {
  const parts = [];
  const table = [];
  let at = 0;
  for (const [name, text] of files) {
    const path = Buffer.from(name);
    const raw = Array.isArray(text) ? Buffer.concat(text) : Buffer.from(text);
    const body = await pack(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); // 만든 시각은 넣지 않는다(1980-01-01)
    head.writeUInt32LE(crc32(raw), 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(path.length, 26);
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE(20, 4); head.copy(row, 6, 4, 30); row.writeUInt32LE(at, 42);
    parts.push(head, path, body); table.push(row, path);
    at += head.length + path.length + body.length;
  }
  const size = table.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...table, end]);
}

// 행이 많으면 나눠 만든다. sheets: [{ name, columns: [{ label, width, type: 'text'|'date'|'number' }], rows: [[값]] }]
async function writeXlsx(sheets) {
  const rest = createBreath();
  const safeName = (name, i) => esc(String(name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `표${i + 1}`);
  const cell = (v, r, name, type) => {
    const ref = `${name}${r}`;
    if (v === null || v === undefined || v === '') return '';
    if (type === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `<c r="${ref}" s="2"><v>${serial(v)}</v></c>`;
    return `<c r="${ref}" t="inlineStr" s="${r === 1 ? 1 : 3}"><is><t xml:space="preserve">${esc(String(v).slice(0, 32000))}</t></is></c>`;
  };
  // 표 하나를 토막(Buffer) 여러 개로. 글을 통째로 이어 붙였다가 바꾸면 수만 줄에서 한참 멈춘다.
  const sheet = async ({ columns, rows }) => {
    const names = columns.map((_c, i) => column(i));
    const out = [];
    let text = `${XML}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 16}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${columns.map((c, i) => cell(c.label, 1, names[i])).join('')}</row>`;
    for (let n = 0; n < rows.length; n += 1) {
      text += `<row r="${n + 2}">`;
      for (let i = 0; i < columns.length; i += 1) text += cell(rows[n][i], n + 2, names[i], columns[i].type);
      text += '</row>';
      if (text.length > 200000) { out.push(Buffer.from(text)); text = ''; if (rest.due()) await rest(); }
    }
    out.push(Buffer.from(`${text}</sheetData><autoFilter ref="A1:${names.at(-1)}${rows.length + 1}"/></worksheet>`));
    return out;
  };
  const styles = `${XML}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2D7060"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf fontId="0"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf fontId="0" numFmtId="164" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf fontId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>`;
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="${NS}/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const rels = (items) => `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${items.join('')}</Relationships>`;
  const type = (name, kind) => `<Override PartName="${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  const made = [];
  for (const s of sheets) made.push(await sheet(s));
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type('/xl/workbook.xml', 'sheet.main')}${type('/xl/styles.xml', 'styles')}${sheets.map((_s, i) => type(`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}</Types>`],
    ['_rels/.rels', rels([rel('rId1', 'officeDocument', 'xl/workbook.xml')])],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${safeName(s.name, i)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels([...sheets.map((_s, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)), rel(`rId${sheets.length + 1}`, 'styles', 'styles.xml')])],
    ['xl/styles.xml', styles],
    ...made.map((parts, i) => [`xl/worksheets/sheet${i + 1}.xml`, parts])
  ]);
}
module.exports = { writeXlsx, zip };
