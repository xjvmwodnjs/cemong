'use strict';
// 요즘 문서(ZIP 안에 XML이 든 것): 워드, 엑셀, 파워포인트, 비지오, 한글(hwpx), 오픈오피스, 전자책. 수식과 매크로는 실행하지 않고 적힌 글만 꺼낸다.
const path = require('node:path');
const { openZip, walk } = require('./zip');
const { decodeEntities, htmlToText } = require('./mime');
const { xlsb } = require('./xlsb');

const PICTURE = /\.(?:png|jpe?g|bmp|gif|tiff?|webp|emf|wmf)$/i;
const MOST_TEXT = 4e6;   // 이만큼 모으면 그만 읽는다. 저장하는 것은 앞 20만 자다
const attr = (attrs, name) => decodeEntities(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`).exec(attrs)?.[1] ?? '');

// 관계 파일: 번호(rId3) → 문서 안의 자리
function relations(zip, part) {
  const file = path.posix.join(path.posix.dirname(part), '_rels', `${path.posix.basename(part)}.rels`); const map = new Map();
  for (const [, attrs] of zip.text(file).matchAll(/<Relationship\b([^>]*)>/g)) if (attr(attrs, 'TargetMode') !== 'External') { const to = attr(attrs, 'Target'); map.set(attr(attrs, 'Id'), to.startsWith('/') ? to.slice(1) : path.posix.join(path.posix.dirname(part), to)); }
  return map;
}
// 차트에는 그릴 때 쓴 숫자가 함께 들어 있다.
function chartText(xml) {
  const title = walk(/<c:title>([\s\S]*?)<\/c:title>/.exec(xml)?.[1] || '', { p: ['a:p'], t: ['a:t'] }).replace(/\n/g, ' ');
  const values = (part) => Array.from((part || '').matchAll(/<c:v>([\s\S]*?)<\/c:v>/g), ([, v]) => tidy(decodeEntities(v)));
  const rows = [];
  for (const [ser] of xml.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)) {
    const pick = (name) => values(new RegExp(`<c:${name}>([\\s\\S]*?)</c:${name}>`).exec(ser)?.[1]);
    const cats = [...pick('cat'), ...pick('xVal')]; const vals = [...pick('val'), ...pick('yVal')];
    if (vals.length) rows.push(`${pick('tx').join(' ') || '값'}: ${vals.slice(0, 200).map((v, i) => (cats[i] === undefined ? v : `${cats[i]}=${v}`)).join(', ')}`);
  }
  return rows.length ? `[차트${title ? `: ${title}` : ''}]\n${rows.join('\n')}` : '';
}
const charts = (zip, shape) => zip.list(shape).map((n) => chartText(zip.text(n))).filter(Boolean);
const pictures = (zip, shape) => zip.names.filter((n) => shape.test(n) && PICTURE.test(n)).map((name) => ({ name: path.posix.basename(name), size: zip.size(name), bytes: () => zip.bytes(name) }));

const WORD = { p: ['w:p'], t: ['w:t'], tab: ['w:tab'], br: ['w:br', 'w:cr'], cell: ['w:tc'], row: ['w:tr'], skip: ['mc:Fallback', 'w:pPr', 'w:rPr', 'w:tcPr'] };
const DRAW = { p: ['a:p'], t: ['a:t'], br: ['a:br'], cell: ['a:tc'], row: ['a:tr'], skip: ['mc:Fallback', 'a:pPr'] };
function word(zip) {
  if (!zip.has('word/document.xml')) throw new Error('문서 본문을 찾을 수 없어.');
  const more = (name, label) => { const text = walk(zip.text(name), WORD).trim(); return text && `[${label}]\n${text}`; };
  return { text: [walk(zip.text('word/document.xml'), WORD), ...charts(zip, /^word\/charts\/chart(\d+)\.xml$/), more('word/footnotes.xml', '각주'), more('word/endnotes.xml', '미주'), more('word/comments.xml', '메모')].filter(Boolean).join('\n\n'), pictures: pictures(zip, /^word\/media\//) };
}
function slides(zip) {
  const names = zip.list(/^ppt\/slides\/slide(\d+)\.xml$/); if (!names.length) throw new Error('문서 본문을 찾을 수 없어.');
  // 파일 번호가 아니라 발표 순서대로 읽는다.
  const links = relations(zip, 'ppt/presentation.xml');
  const order = Array.from(zip.text('ppt/presentation.xml').matchAll(/<p:sldId\b([^>]*)>/g), ([, a]) => links.get(attr(a, 'r:id'))).filter((n) => names.includes(n));
  const all = [...order, ...names.filter((n) => !order.includes(n))];
  const pages = all.map((name, i) => {
    const to = [...relations(zip, name).values()]; const of = (shape) => to.filter((n) => shape.test(n) && zip.has(n));
    const note = of(/^ppt\/notesSlides\//).map((n) => walk(zip.text(n).replace(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?type="(?:sldNum|sldImg|dt|hdr|ftr)"[\s\S]*?<\/p:sp>/g, ''), DRAW).trim()).filter(Boolean);
    const body = [walk(zip.text(name), DRAW), ...of(/^ppt\/diagrams\/data/).map((n) => walk(zip.text(n), DRAW)), ...of(/^ppt\/charts\/chart/).map((n) => chartText(zip.text(n))), ...note.map((n) => `[발표자 메모] ${n}`)].filter((t) => t.trim());
    return `[${i + 1}쪽]\n${body.join('\n')}`;
  });
  return { text: pages.join('\n\n'), pictures: pictures(zip, /^ppt\/media\//) };
}

// 엑셀은 날짜를 숫자로 적어 두고 모양만 날짜로 보인다.
const DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDate = (id, code) => DATES.has(id) || Boolean(code && !/general/i.test(code) && /[ymdhs]/i.test(code.split(';')[0].replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, '')));
function dateText(value, from1904 = false) {
  if (!Number.isFinite(value) || value < 0 || value > 2958466) return String(value);
  const at = new Date(Math.round((value + (from1904 ? 24107 : value < 60 ? 1 : 0) - 25569) * 86400000 / 1000) * 1000).toISOString();
  const day = at.slice(0, 10); const time = at.slice(11, 19).replace(/:00$/, '');
  return value < 1 ? time : Number.isInteger(value) ? day : `${day} ${time}`;
}
const tidy = (v) => (/^-?\d+\.\d{12,}(?:E[-+]?\d+)?$/i.test(v) ? String(Number(Number(v).toPrecision(12))) : v); // 0.30000000000000004 같은 셈 부스러기
const columnOf = (ref) => { let n = 0; for (const ch of /^[A-Z]+/.exec(ref || '')?.[0] || '') n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const runs = (xml) => Array.from(xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g), ([, v]) => decodeEntities(v)).join('');

function sheets(zip) {
  const names = zip.list(/^xl\/worksheets\/sheet(\d+)\.xml$/); if (!names.length) throw new Error('문서 본문을 찾을 수 없어.');
  const shared = Array.from(zip.text('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g), ([, item]) => runs(item));
  const book = zip.text('xl/workbook.xml'); const links = relations(zip, 'xl/workbook.xml'); const from1904 = /date1904="(?:1|true)"/.test(book);
  const known = Array.from(book.matchAll(/<sheet\b([^>]*)>/g), ([, a]) => ({ title: attr(a, 'name'), file: links.get(attr(a, 'r:id')) })).filter((s) => names.includes(s.file));
  const all = [...known, ...names.filter((n) => !known.some((s) => s.file === n)).map((file) => ({ title: '', file }))];
  const style = zip.text('xl/styles.xml'); const codes = new Map(Array.from(style.matchAll(/<numFmt\b([^>]*)>/g), ([, a]) => [Number(attr(a, 'numFmtId')), attr(a, 'formatCode')]));
  const dated = Array.from((/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(style)?.[1] || '').matchAll(/<xf\b([^>]*)>/g), ([, a]) => { const id = Number(attr(a, 'numFmtId')); return isDate(id, codes.get(id)); });
  let size = 0; const out = [];
  for (const { title, file } of all) {
    const lines = [];
    for (const [, row] of zip.text(file).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      let line = ''; let at = -1;
      for (const [, attrs, content = ''] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = columnOf(attr(attrs, 'r')); const type = attr(attrs, 't'); const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(content)?.[1];
        let value = type === 'inlineStr' ? runs(content) : raw === undefined ? '' : type === 's' ? shared[Number(raw)] ?? '' : decodeEntities(raw);
        if (type === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
        else if (!type || type === 'n') value = value && dated[Number(attr(attrs, 's') || 0)] ? dateText(Number(value), from1904) : tidy(value);
        const next = ref >= 0 ? ref : at + 1; // 빈 칸은 파일에 없으므로 자리로 맞춘다
        if (!value || line.length > MOST_TEXT) { if (ref < 0) { line += at >= 0 ? '\t' : ''; at = next; } continue; }
        line += '\t'.repeat(Math.min(60, Math.max(0, next - Math.max(0, at)))) + value.replace(/\s*\n\s*/g, ' '); at = next;
      }
      size += Buffer.byteLength(line) + 1; if (size > 100 * 1024 * 1024) throw new Error('표가 압축 해제 한도를 넘어.');
      if (line.trim() && size < MOST_TEXT * 3) lines.push(line);
    }
    if (lines.length) out.push((title && (all.length > 1 || !/^Sheet\d+$/i.test(title)) ? `[시트: ${title}]\n` : '') + lines.join('\n'));
  }
  const notes = zip.names.filter((n) => /^xl\/comments\d*\.xml$|^xl\/comments\/comment\d+\.xml$/.test(n)).flatMap((n) => Array.from(zip.text(n).matchAll(/<comment\b([^>]*)>([\s\S]*?)<\/comment>/g), ([, a, c]) => `${attr(a, 'ref')}: ${runs(c).replace(/\s+/g, ' ').trim()}`));
  return { text: [...out, ...charts(zip, /^xl\/charts\/chart(\d+)\.xml$/), notes.length ? `[메모]\n${notes.join('\n')}` : ''].filter(Boolean).join('\n\n'), pictures: pictures(zip, /^xl\/media\//) };
}

const HWPX = { p: ['hp:p'], t: ['hp:t'], tab: ['hp:tab'], br: ['hp:lineBreak'], cell: ['hp:tc'], row: ['hp:tr'], skip: ['hp:secPr', 'hp:ctrl'] };
const OPEN = { p: ['text:p', 'text:h'], tab: ['text:tab'], br: ['text:line-break'], cell: ['table:table-cell', 'table:covered-table-cell'], row: ['table:table-row'], skip: ['text:tracked-changes', 'office:annotation'],
  on: { 'text:s': (a) => ' '.repeat(Math.min(20, Number(attr(a, 'text:c') || 1))), 'table:table': (a) => (attr(a, 'table:name') ? `[시트: ${attr(a, 'table:name')}]\n` : '') } };
function hangul(zip) {
  const names = zip.list(/^Contents\/section(\d+)\.xml$/); if (!names.length) throw new Error('문서 본문을 찾을 수 없어.');
  return { text: names.map((n) => walk(zip.text(n), HWPX)).join('\n\n'), pictures: pictures(zip, /^BinData\//) };
}
function open(zip, extension) {
  const xml = zip.text('content.xml'); if (!xml) throw new Error('문서 본문을 찾을 수 없어.');
  const on = /^\.(?:ods|fods)$/.test(extension) ? OPEN.on : { 'text:s': OPEN.on['text:s'] };
  return { text: walk(xml.replace(/^[\s\S]*?<office:body>/, ''), { ...OPEN, on }).replace(/^\t+$/gm, '').replace(/\n{3,}/g, '\n\n').trim(), pictures: pictures(zip, /^Pictures\//) };
}
function visio(zip) { return { text: zip.list(/^visio\/pages\/page(\d+)\.xml$/).map((n, i) => `[${i + 1}쪽]\n${Array.from(zip.text(n).matchAll(/<Text\b[^>]*>([\s\S]*?)<\/Text>/g), ([, t]) => decodeEntities(t.replace(/<[^>]*>/g, '')).trim()).filter(Boolean).join('\n')}`).join('\n\n'), pictures: pictures(zip, /^visio\/media\//) }; }
function book(zip) { return { text: zip.names.filter((n) => /\.x?html?$/i.test(n)).sort(new Intl.Collator('en', { numeric: true }).compare).map((n) => htmlToText(zip.text(n))).join('\n\n'), pictures: [] }; }

// 확장자가 아니라 안에 든 것을 보고 고른다. 이름이 바뀐 문서도 읽는다. 문서가 아니면 null.
function officeText(buffer, extension = '') {
  const zip = openZip(buffer);
  if (zip.has('word/document.xml')) return word(zip);
  if (zip.has('xl/workbook.bin')) return { text: xlsb(zip, relations(zip, 'xl/workbook.bin'), { isDate, dateText, tidy, packed: require('./oldOffice').packed }), pictures: pictures(zip, /^xl\/media\//) };
  if (zip.names.some((n) => n.startsWith('xl/worksheets/'))) return sheets(zip);
  if (zip.names.some((n) => n.startsWith('ppt/slides/'))) return slides(zip);
  if (zip.names.some((n) => n.startsWith('visio/pages/'))) return visio(zip);
  if (zip.names.some((n) => n.startsWith('Contents/section'))) return hangul(zip);
  if (zip.has('content.xml')) return open(zip, extension);
  if (zip.has('META-INF/container.xml')) return book(zip);
  return null;
}
module.exports = { officeText, isDate, dateText, tidy, PICTURE, MOST_TEXT };
