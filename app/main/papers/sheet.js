'use strict';
const { decl, REL, namespaces, FONT, esc, clean, parse, each, child, attr, content } = require('./xml');
const { packageOf, rel, rels, links } = require('./package');
const { sheets } = require('./markdown');
const { isDate, dateText, tidy } = require('../ingest/office');

const MAIN = 'xl/workbook.xml';
const S = namespaces.sheet;
const NS = ' xmlns="' + S + '" xmlns:r="' + REL + '"';
const MAX_ROW = 1048576, MAX_COL = 16384;
const STYLE = 'spreadsheetml.';

function colName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}
function ref(value) {
  const m = /^([a-z]{1,3})([1-9]\d{0,6})$/i.exec(String(value ?? ''));
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
  const row = Number(m[2]);
  return col <= MAX_COL && row <= MAX_ROW ? { col: col - 1, row } : null;
}
function uniqueName(value, used) {
  const name = clean(value).replace(/[\\/*?:[\]\r\n\t]/g, ' ').trim().replace(/^'+|'+$/g, '') || 'Sheet';
  const clip = (s, max) => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, '').replace(/'+$/, '');
  let result = clip(name, 31), index = 1;
  while (used.has(result.toLowerCase()) || /^history$/i.test(result)) {
    const suffix = ' (' + ++index + ')';
    result = clip(name, 31 - suffix.length) + suffix;
  }
  used.add(result.toLowerCase());
  return result;
}
const unsafe = /[\[\]|]|\b(?:WEBSERVICE|HYPERLINK|DDE|DDEAUTO|RTD|EXEC|CALL|REGISTER(?:\.ID)?|INDIRECT|IMAGE|STOCKHISTORY|FILTERXML|PY|SQL\.REQUEST|CUBEVALUE|CUBEMEMBER|CUBEMEMBERPROPERTY|CUBESET|CUBESETCOUNT|CUBEKPIMEMBER|CUBERANKEDMEMBER)\s*\(/i;
const safeFunctions = new Set(('ABS ACOS ACOSH AGGREGATE AND ASIN ASINH ATAN ATAN2 ATANH AVERAGE AVERAGEIF AVERAGEIFS CEILING CEILING.MATH CHAR CHOOSE CHOOSECOLS CHOOSEROWS CLEAN CODE COLUMN COLUMNS CONCAT CONCATENATE COS COSH COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS DATE DATEDIF DATEVALUE DAY DAYS EDATE EOMONTH EXACT EXP FILTER FIND FLOOR FLOOR.MATH HLOOKUP HOUR IF IFERROR IFNA IFS INDEX INT ISBLANK ISERR ISERROR ISEVEN ISLOGICAL ISNA ISNUMBER ISODD ISTEXT LARGE LEFT LEN LET LN LOG LOG10 LOOKUP LOWER MATCH MAX MAXIFS MEDIAN MID MIN MINIFS MINUTE MOD MONTH MROUND N NA NETWORKDAYS NOT NOW OFFSET OR PERCENTILE PERCENTILE.INC PI POWER PRODUCT PROPER QUARTILE RAND RANDBETWEEN RANK REPLACE REPT RIGHT ROUND ROUNDDOWN ROUNDUP ROW ROWS SEARCH SECOND SEQUENCE SIGN SIN SINH SMALL SORT SORTBY SQRT STDEV STDEV.P STDEV.S SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SUMSQ SWITCH T TAN TANH TEXT TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TIME TIMEVALUE TODAY TRANSPOSE TRIM TRUNC UNICHAR UNICODE UNIQUE UPPER VALUE VAR VAR.P VAR.S VLOOKUP WEEKDAY WEEKNUM WORKDAY XLOOKUP XMATCH XOR YEAR').split(' '));
function safeFormula(text) {
  if (unsafe.test(text) || text.length > 8193) return false;
  const tokens = text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'(?=!)/g, '');
  if (/["']/.test(tokens)) return false;
  for (const [, name] of tokens.matchAll(/([A-Z_][A-Z0-9_.]*)\s*\(/gi)) {
    if (!safeFunctions.has(name.toUpperCase().replace(/^(?:_XLFN\.|_XLWS\.)+/, ''))) return false;
  }
  return Boolean(text.slice(1).trim());
}
function cellValue(value, from1904 = false) {
  const text = clean(value);
  if (typeof value === 'boolean') return { type: 'b', body: '<v>' + Number(value) + '</v>', fmt: 0 };
  if (value === null || value === undefined) return { type: null, body: '', fmt: 0 };
  if (text.startsWith('=') && safeFormula(text)) return { type: null, body: '<f>' + esc(text.slice(1)) + '</f>', fmt: 0 };
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(text + 'T00:00:00Z');
    const days = date.getTime() / 86400000;
    const serial = from1904 ? days + 24107 : days + 25569 - Number(text < '1900-03-01');
    if (Number.isFinite(serial) && serial >= 0 && date.toISOString().slice(0, 10) === text) return { type: null, body: '<v>' + serial + '</v>', fmt: 1 };
  }
  const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text);
  const decimal = text.split(/[eE]/, 1)[0].replace(/\D/g, '').replace(/^0+/, '');
  if (number && !/^[+-]?0\d/.test(text) && decimal.length <= 15) {
    const percent = text.endsWith('%'), n = Number(text.replace(/%$/, '')) / (percent ? 100 : 1);
    if (Number.isFinite(n)) return { type: null, body: '<v>' + n + '</v>', fmt: percent ? 2 : 0 };
  }
  return { type: 'inlineStr', body: '<is><t xml:space="preserve">' + esc(text) + '</t></is>', fmt: 0 };
}

function sheetXml(tables) {
  const rows = [], widths = [];
  let at = 0, filter = '', lastCol = 0;
  for (const table of tables) {
    if (!table.length) continue;
    const start = at + 1;
    let columns = 0;
    for (const [i, line] of table.entries()) {
      if (++at > MAX_ROW || line.length > MAX_COL) throw new Error('엑셀 표 한도를 넘었어.');
      columns = Math.max(columns, line.length);
      const cells = line.map((value, j) => {
        const { type, body, fmt } = cellValue(value);
        const length = String(value ?? '').slice(0, 120).replace(/[^\x00-\x7f]/g, 'xx').length;
        widths[j] = Math.max(widths[j] ?? 8, Math.min(65, length + 3));
        return '<c r="' + colName(j) + at + '" s="' + (fmt + (i === 0 ? 3 : 0)) + '"' + (type ? ' t="' + type + '"' : '') + '>' + body + '</c>';
      });
      rows.push('<row r="' + at + '">' + cells.join('') + '</row>');
    }
    lastCol = Math.max(lastCol, columns - 1);
    if (!filter && columns) filter = 'A' + start + ':' + colName(columns - 1) + at;
    at += 1;
  }
  const cols = widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('');
  return decl + '<worksheet' + NS + '><dimension ref="A1:' + colName(lastCol) + Math.max(1, at - 1) + '"/><sheetViews><sheetView workbookViewId="0">' +
    (filter ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : '') +
    '</sheetView></sheetViews>' + (cols ? '<cols>' + cols + '</cols>' : '') + '<sheetData>' + rows.join('') + '</sheetData>' +
    (filter ? '<autoFilter ref="' + filter + '"/>' : '') + '</worksheet>';
}
const xf = (fmt, bold) => '<xf numFmtId="' + fmt + '" fontId="' + bold + '" fillId="0" borderId="0" xfId="0"' + (fmt ? ' applyNumberFormat="1"' : '') + (bold ? ' applyFont="1"' : '') + '/>';
const font = (bold) => '<font>' + (bold ? '<b/>' : '') + '<sz val="11"/><name val="' + FONT + '"/></font>';
const styles = decl + '<styleSheet' + NS + '><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="0.##%"/></numFmts><fonts count="2">' + font(false) + font(true) + '</fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">' +
  [0, 1].flatMap((bold) => [0, 164, 165].map((fmt) => xf(fmt, bold))).join('') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
function make(text, options) {
  const used = new Set(), parts = { 'xl/styles.xml': styles };
  const types = { [MAIN]: STYLE + 'sheet.main', 'xl/styles.xml': STYLE + 'styles' };
  const relItems = [rel('styles', 'styles', 'styles.xml')];
  const entries = sheets(text).map(({ name, tables: data }, i) => {
    const n = i + 1, target = 'worksheets/sheet' + n + '.xml';
    parts['xl/' + target] = sheetXml(data);
    types['xl/' + target] = STYLE + 'worksheet';
    relItems.push(rel('rId' + n, 'worksheet', target));
    return '<sheet name="' + esc(uniqueName(name, used)) + '" sheetId="' + n + '" r:id="rId' + n + '"/>';
  });
  parts[MAIN] = decl + '<workbook' + NS + '><bookViews><workbookView/></bookViews><sheets>' + entries.join('') + '</sheets><calcPr fullCalcOnLoad="1"/></workbook>';
  parts['xl/_rels/workbook.xml.rels'] = rels(...relItems);
  return packageOf(MAIN, parts, types, options);
}

function book(zip) {
  const tree = parse(zip.text(MAIN)), map = links(zip, MAIN);
  const items = each(tree, 'sheet').map((n) => ({ name: attr(n, 'name'), file: map.get(attr(n, 'r:id'))?.file, node: n }));
  if (!items.length) {
    for (const file of zip.names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      items.push({ name: 'Sheet' + (items.length + 1), file });
    }
  }
  return { tree, map, items, from1904: /^(1|true)$/.test(attr(each(tree, 'workbookPr')[0], 'date1904')) };
}
function rich(xml, node) {
  const stack = [...(node?.children ?? [])].reverse(), values = [];
  while (stack.length) {
    const n = stack.pop();
    if (n.name === 't') values.push(content(xml, n));
    if (n.name !== 'rPh') for (let i = n.children.length - 1; i >= 0; i -= 1) stack.push(n.children[i]);
  }
  return values.join('');
}
function shared(zip, workbook) {
  const file = [...workbook.map.values()].find((l) => l.type === 'sharedStrings')?.file ?? 'xl/sharedStrings.xml';
  const xml = zip.text(file);
  return each(parse(xml), 'si').map((n) => rich(xml, n));
}
function displayStyles(zip, workbook) {
  const file = [...workbook.map.values()].find((l) => l.type === 'styles')?.file ?? 'xl/styles.xml';
  const tree = parse(zip.text(file));
  const codes = new Map(each(tree, 'numFmt').map((n) => [Number(attr(n, 'numFmtId')), attr(n, 'formatCode')]));
  return each(tree, 'cellXfs')[0]?.children.map((n) => {
    const id = Number(attr(n, 'numFmtId'));
    if (isDate(id, codes.get(id))) return 'date';
    if (id === 9 || id === 10 || codes.get(id)?.includes('%')) return 'percent';
    return '';
  }) ?? [];
}
function cellText(xml, cell, strings, formatting = [], from1904 = false) {
  const type = attr(cell, 't'), v = content(xml, child(cell, 'v')), formula = child(cell, 'f');
  if (type === 'inlineStr') return rich(xml, child(cell, 'is'));
  if (type === 's') return strings[Number(v)] ?? '';
  if (formula && !v) return '=' + content(xml, formula);
  if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
  const style = formatting[Number(attr(cell, 's'))];
  if (v && (!type || type === 'n')) {
    if (style === 'date') return dateText(Number(v), from1904);
    if (style === 'percent') return Number((Number(v) * 100).toPrecision(15)) + '%';
  }
  return tidy(v);
}
module.exports = { make, book, shared, displayStyles, cellText, cellValue, sheetXml, uniqueName, ref, colName, MAIN, MAX_COL, MAX_ROW };
