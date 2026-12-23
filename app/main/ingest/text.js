'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { crc32, inflateRawSync } = require('node:zlib');
const { parseMail, decodeBytes, htmlToText, decodeEntities } = require('./mime');

const fileLimit = 20 * 1024 * 1024;
const zipLimit = 100 * 1024 * 1024;
const entryLimit = 10000;
const plainExtensions = new Set(['.txt', '.md', '.csv', '.tsv', '.log', '.json', '.xml', '.html']);
const officeExtensions = new Set(['.docx', '.xlsx', '.pptx']);

// 대소문자와 점 유무가 다른 설정값도 같은 확장자로 비교한다.
function mailExtensions(extensions) {
  const result = new Set(['.eml']);
  for (const value of Array.isArray(extensions) ? extensions : []) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const extension = value.trim().toLowerCase();
    result.add(extension.startsWith('.') ? extension : '.' + extension);
  }
  return result;
}

// 창에 보여줄 오류에는 원본 경로나 시스템 메시지를 담지 않는다.
function failure(title, kind, error) {
  return { ok: false, title, kind, text: '', meta: {}, error };
}

// 결합된 경로가 선택 폴더 바로 아래 또는 한 단계 아래인지 확인한다.
function insideMailRoot(filePath, root) {
  const relative = path.relative(root, filePath);
  const segments = relative.split(path.sep);
  return Boolean(relative && !path.isAbsolute(relative)
    && segments[0] !== '..' && segments.length <= 2);
}

// 열린 핸들과 현재 경로가 같은 일반 파일일 때만 메일 바이트를 읽는다.
function verifyMailFile(filePath, root, opened, expected) {
  const resolved = fs.realpathSync.native(filePath);
  const current = fs.lstatSync(filePath);
  if (!insideMailRoot(resolved, root) || path.relative(filePath, resolved)
    || !current.isFile() || current.dev !== opened.dev || current.ino !== opened.ino
    || (expected && (expected.dev !== opened.dev || expected.ino !== opened.ino
      || expected.size !== opened.size || expected.mtimeMs !== opened.mtimeMs))) {
    throw new Error('메일 파일 경로 또는 내용이 바뀌었어.');
  }
}

// 핸들로 읽는 동안 파일이 커져도 할당량은 처음 확인한 크기로 제한한다.
function readFile(filePath, { root, expected, signal }) {
  signal?.throwIfAborted();
  if (root && (!insideMailRoot(filePath, root) || path.relative(filePath, fs.realpathSync.native(filePath))
    || !fs.lstatSync(filePath).isFile())) throw new Error('메일 경로를 확인할 수 없어.');
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (root ? fs.constants.O_NOFOLLOW || 0 : 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('일반 파일만 읽을 수 있어.');
    if (stat.size > fileLimit) return null;
    if (root) verifyMailFile(filePath, root, stat, expected);
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      signal?.throwIfAborted();
      const count = fs.readSync(fd, buffer, offset, Math.min(65536, buffer.length - offset));
      if (!count) break;
      offset += count;
    }
    if (root) verifyMailFile(filePath, root, fs.fstatSync(fd), expected || stat);
    return buffer.subarray(0, offset);
  } finally {
    fs.closeSync(fd);
  }
}

// ZIP 주석을 건너뛰어 중앙 디렉터리의 실제 끝 레코드를 찾는다.
function directoryEnd(buffer) {
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 65557); at -= 1) {
    if (buffer.readUInt32LE(at) === 0x06054b50 && at + 22 + buffer.readUInt16LE(at + 20) === buffer.length) {
      return at;
    }
  }
  throw new Error('ZIP 중앙 디렉터리가 없어.');
}

// 중앙 디렉터리 길이와 전체 압축 해제 크기를 항목을 열기 전에 검증한다.
function zipEntries(buffer) {
  const end = directoryEnd(buffer);
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const stop = at + buffer.readUInt32LE(end + 12);
  if (count > entryLimit || stop > end || buffer.readUInt32LE(end + 4) !== 0
    || count !== buffer.readUInt16LE(end + 8)) throw new Error('ZIP 항목 한도 또는 형식이 맞지 않아.');
  const entries = new Map();
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > stop || buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('ZIP 항목이 깨졌어.');
    const nameLength = buffer.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    if (next > stop) throw new Error('ZIP 항목 길이가 맞지 않아.');
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    const entry = {
      flags: buffer.readUInt16LE(at + 8),
      method: buffer.readUInt16LE(at + 10),
      crc: buffer.readUInt32LE(at + 16),
      compressed: buffer.readUInt32LE(at + 20),
      size: buffer.readUInt32LE(at + 24),
      offset: buffer.readUInt32LE(at + 42),
    };
    total += entry.size;
    if (total > zipLimit || entries.has(name)) throw new Error('ZIP 압축 해제 한도 또는 항목 이름이 맞지 않아.');
    entries.set(name, entry);
    at = next;
  }
  if (at !== stop) throw new Error('ZIP 디렉터리 길이가 맞지 않아.');
  return { entries, dataEnd: buffer.readUInt32LE(end + 16) };
}

// 중앙 디렉터리의 크기와 zlib 출력 한도를 모두 적용한다.
function zipText(buffer, entry, dataEnd) {
  if (!entry) return '';
  const { offset, compressed, size, method, flags } = entry;
  if (offset + 30 > dataEnd || buffer.readUInt32LE(offset) !== 0x04034b50
    || (flags & 1) || buffer.readUInt16LE(offset + 8) !== method) throw new Error('ZIP 파일 헤더가 깨졌어.');
  const start = offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28);
  if (start + compressed > dataEnd || (method !== 0 && method !== 8)) throw new Error('ZIP 압축 형식이 달라.');
  const data = buffer.subarray(start, start + compressed);
  const plain = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, size) });
  if (plain.length !== size || crc32(plain) !== entry.crc) throw new Error('ZIP 압축 해제 결과가 맞지 않아.');
  return decodeBytes(plain);
}

// XML 본문에서 텍스트 노드만 읽고 엔티티를 복원한다.
function xmlText(value) {
  return decodeEntities(value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|<[^>]*>/g,
    (_, cdata) => cdata === undefined ? '' : cdata.replace(/&/g, '&amp;')));
}

// 문단 안에서 나뉜 텍스트 런은 붙이고 줄바꿈과 탭은 살린다.
function paragraphText(xml, prefix) {
  const paragraph = new RegExp('<' + prefix + ':p\\b[^>]*>([\\s\\S]*?)</' + prefix + ':p>', 'g');
  const run = new RegExp('<' + prefix + ':t\\b[^>]*>([\\s\\S]*?)</' + prefix
    + ':t>|<' + prefix + ':(br|cr|tab)\\b[^>]*>', 'g');
  return Array.from(xml.matchAll(paragraph), ([, body]) =>
    Array.from(body.matchAll(run), ([, value, control]) =>
      control ? (control === 'tab' ? '\t' : '\n') : xmlText(value)).join('')).join('\n');
}

// 셀의 인라인 문자열과 공유 문자열 모두에 여러 텍스트 런이 올 수 있다.
function stringRuns(xml) {
  return Array.from(xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g), ([, value]) => xmlText(value)).join('');
}

// 수식은 실행하지 않고 표시용 캐시 값과 셀 본문만 꺼낸다.
function cellText(attributes, content, shared) {
  const type = /\bt\s*=\s*["']([^"']+)["']/.exec(attributes)?.[1];
  const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(content)?.[1];
  if (type === 'inlineStr') return stringRuns(content);
  if (type === 's') return value === undefined ? '' : shared[Number(value)] ?? '';
  return value === undefined ? '' : xmlText(value);
}

// 공유 문자열을 반복 참조해도 전체 본문을 한도 안에서만 합친다.
function* sheetChunks(xml, shared) {
  for (const [, row] of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    let separator = '';
    for (const [, attributes, content = ''] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      yield separator + cellText(attributes, content, shared);
      separator = '\t';
    }
    yield '\n';
  }
}

// 전체 시트에서 텍스트 바이트를 합산해 공유 문자열에 의한 확장을 제한한다.
function sheetsText(names, read, shared) {
  const sheets = [];
  let size = 0;
  for (const [name] of names) {
    const chunks = [];
    for (const chunk of sheetChunks(read(name), shared)) {
      size += Buffer.byteLength(chunk);
      if (size > zipLimit) throw new Error('시트 본문이 압축 해제 한도를 넘어.');
      chunks.push(chunk);
    }
    sheets.push(chunks.join('').replace(/\n$/, ''));
  }
  return sheets.join('\n\n');
}

// Office 문서에서 본문에 해당하는 경로만 열고 번호 순서로 이어 붙인다.
function officeText(buffer, extension) {
  const { entries, dataEnd } = zipEntries(buffer);
  const read = (name) => zipText(buffer, entries.get(name), dataEnd);
  if (extension === '.docx') {
    if (!entries.has('word/document.xml')) throw new Error('문서 본문을 찾을 수 없어.');
    return paragraphText(read('word/document.xml'), 'w');
  }
  const matcher = extension === '.xlsx' ? /^xl\/worksheets\/sheet(\d+)\.xml$/ : /^ppt\/slides\/slide(\d+)\.xml$/;
  const names = [...entries.keys()].map((name) => matcher.exec(name)).filter(Boolean)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (!names.length) throw new Error('문서 본문을 찾을 수 없어.');
  if (extension === '.xlsx') {
    const shared = Array.from(read('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g),
      ([, item]) => stringRuns(item));
    return sheetsText(names, read, shared);
  }
  return names.map(([name]) => paragraphText(read(name), 'a')).join('\n\n');
}

// 지원 형식을 구분하고 파일 대신 추출한 본문과 메타데이터만 넘긴다.
function extractText(filePath, options = {}) {
  const title = path.basename(filePath);
  const extension = path.extname(title).toLowerCase();
  const mail = mailExtensions(options.extensions).has(extension);
  const kind = mail ? 'mail' : 'file';
  if (!mail && !plainExtensions.has(extension) && !officeExtensions.has(extension)) {
    return failure(title, kind, '이 파일 형식은 읽을 수 없어. 텍스트나 지원되는 문서로 다시 넣어 줘.');
  }
  try {
    const buffer = readFile(filePath, options);
    if (!buffer) return failure(title, kind, '파일이 20MB를 넘어 읽을 수 없어. 더 작은 파일로 나눠서 넣어 줘.');
    if (mail) {
      const { subject, text, ...meta } = parseMail(buffer);
      return { ok: true, title: subject || title, kind, text, meta, error: null };
    }
    let text = officeExtensions.has(extension) ? officeText(buffer, extension) : decodeBytes(buffer);
    if (extension === '.html') text = htmlToText(text);
    return { ok: true, title, kind, text, meta: {}, error: null };
  } catch {
    return failure(title, kind, '파일을 읽을 수 없어. 파일 상태를 확인하고 다시 넣어 줘.');
  }
}

module.exports = { extractText, mailExtensions };
