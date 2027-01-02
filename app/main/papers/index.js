'use strict';
const { writeZip, editableZip } = require('./zipwrite');
const { markdown, asText, asHtml, asCsv } = require('./markdown');
const { look, blocksOf } = require('./look');
const { clean } = require('./xml');
const word = require('./word');
const sheet = require('./sheet');
const slides = require('./slides');
const sheetEdit = require('./sheet-edit');
const slideEdit = require('./slide-edit');
const hangul = require('./hangul');

const KINDS = Object.freeze(['docx', 'xlsx', 'pptx', 'md', 'txt', 'csv', 'html']);
const makers = new Map([['docx', word.make], ['xlsx', sheet.make], ['pptx', slides.make]]);
const editors = new Map([['docx', word.edit], ['xlsx', sheetEdit.edit], ['pptx', slideEdit.edit], ['hwpx', hangul.edit]]);
const OLD = '옛 형식이라 바로 못 고쳐. 새 형식으로 저장하면 할 수 있어.';
const LOCKED = '보호가 걸린 문서라 고칠 수 없어.';
const BROKEN = '문서를 읽거나 고칠 수 없어. 파일이 깨졌는지 확인해 줘.';
function make(kind, text, { title = '', now = new Date() } = {}) {
  if (!KINDS.includes(kind)) throw new Error('만들 수 없는 문서 형식이야.');
  const value = clean(text);
  if (makers.has(kind)) return writeZip(makers.get(kind)(value, { title: clean(title), now }), now);
  if (kind === 'md') {
    // Disable raw HTML in Markdown viewers while preserving literal fenced code.
    let fence = '';
    return Buffer.from(value.split('\n').map((line) => {
      const marker = /^ {0,3}([\x60]{3,}|~{3,})/.exec(line)?.[1];
      if (marker && !fence) { fence = marker; return line; }
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = '';
        return line;
      }
      return line.replaceAll('<', '&lt;');
    }).join('\n'));
  }
  const blocks = markdown(value);
  if (kind === 'csv') return Buffer.from(asCsv(blocks.find((b) => b.type === 'table')?.rows ?? []));
  if (kind === 'html') return Buffer.from(asHtml(blocks, title));
  return Buffer.from(asText(blocks));
}
function protection(zip, kind) {
  if (zip.locked()) return LOCKED;
  if (zip.names.some((n) => /(?:^|\/)(?:vbaProject[^/]*|vbaData\.xml)(?:$|\/)/i.test(n)) || /macroEnabled/i.test(zip.text('[Content_Types].xml'))) {
    return '매크로가 있는 문서라 고칠 수 없어.';
  }
  if (zip.names.some((n) => /(?:^|\/)(?:_xmlsignatures|signatures?\.xml|origin\.sigs)(?:$|\/)/i.test(n)) ||
      /digital-signature/i.test(zip.text('[Content_Types].xml'))) return '서명이 있는 문서라 고칠 수 없어.';
  const tags = /<(?:[\w.-]+:)?(?:documentProtection|writeProtection|sheetProtection|protectedRanges|workbookProtection|fileSharing|modifyVerifier|presentationProtection|encryption-data|encryptionData|distributeDoc)(?=[\s/>])/i;
  let paths;
  if (kind === 'docx') paths = ['word/settings.xml', ...zip.names.filter((n) => /^word\/[^/]+\.xml$/.test(n))];
  else if (kind === 'xlsx') paths = [sheet.MAIN, ...sheet.book(zip).items.map((n) => n.file).filter(Boolean)];
  else if (kind === 'pptx') paths = [slides.MAIN, 'ppt/presProps.xml'];
  else paths = zip.names.filter((n) => /^(?:Contents\/(?:header|content|section\d+)\.(?:xml|hpf)|settings\.xml|META-INF\/[^/]+\.xml)$/i.test(n));
  for (const file of new Set(paths)) if (tags.test(zip.text(file))) return LOCKED;
  return '';
}
function edit(bytes, kind, changes) {
  if (['hwp', 'doc', 'xls', 'ppt'].includes(kind)) return { error: OLD };
  if (!editors.has(kind)) return { error: '이 형식은 바로 고칠 수 없어.' };
  if (!Array.isArray(changes)) return { error: '고칠 내용을 목록으로 넣어 줘.' };
  try {
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) return { error: LOCKED };
    const zip = editableZip(bytes);
    const blocked = protection(zip, kind);
    if (blocked) return { error: blocked };
    const valid = kind === 'docx' ? zip.has(word.MAIN) : kind === 'xlsx' ? sheet.book(zip).items.length :
      kind === 'pptx' ? slides.order(zip).list.length : hangul.names(zip).length;
    if (!valid) return { error: '문서 본문을 찾을 수 없어.' };
    const did = [], missed = [];
    const set = (file, xml) => zip.set(file, xml);
    for (const [at, change] of changes.entries()) {
      const result = change && typeof change === 'object' ? editors.get(kind)(zip, change, set) : { why: '고칠 내용이 비어 있어' };
      if (result.did) did.push(result.did);
      else missed.push({ at, why: result.why });
    }
    return { bytes: zip.finish(), did, missed };
  } catch {
    return { error: BROKEN };
  }
}
module.exports = { KINDS, make, edit, look, blocksOf };
