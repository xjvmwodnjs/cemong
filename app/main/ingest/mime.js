'use strict';

const utf8 = new TextDecoder('utf-8', { fatal: true });
const korean = new TextDecoder('euc-kr');
const aliases = { 'ks-c-5601-1987': 'euc-kr', 'ksc5601': 'euc-kr', cp949: 'euc-kr',
  'windows-949': 'euc-kr', utf8: 'utf-8' };
const entities = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' '],
  ['ensp', ' '], ['emsp', ' '], ['thinsp', ' '], ['copy', '©'], ['reg', '®'],
  ['trade', '™'], ['bull', '•'], ['middot', '·'], ['hellip', '…'], ['ndash', '–'],
  ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['ldquo', '“'], ['rdquo', '”'],
  ['euro', '€'], ['pound', '£'], ['yen', '¥'], ['cent', '¢'], ['times', '×'],
  ['divide', '÷'], ['laquo', '«'], ['raquo', '»'], ['shy', '\u00ad'],
]);

// 같은 문자셋의 다른 표기도 같은 디코더로 처리한다.
function charsetName(charset = '') {
  const label = charset.trim().toLowerCase().replace(/_/g, '-');
  return Object.hasOwn(aliases, label) ? aliases[label] : label;
}

// 문자셋이 없거나 잘못 표시된 메일도 UTF-8과 EUC-KR 순서로 읽는다.
function decodeBytes(bytes, charset) {
  const label = charsetName(charset);
  if (label && label !== 'utf-8' && label !== 'us-ascii' && label !== 'ascii') {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // 알 수 없는 문자셋은 문서의 기본 인코딩 순서로 시도한다.
    }
  }
  try {
    return utf8.decode(bytes);
  } catch {
    return label === 'utf-8' ? bytes.toString('utf8') : korean.decode(bytes);
  }
}

// 전송 인코딩을 먼저 풀어야 원래 문자 바이트가 보존된다.
function transferBytes(raw, encoding) {
  if (encoding === 'base64') return Buffer.from(raw, 'base64');
  if (encoding === 'quoted-printable') {
    raw = raw.replace(/=[ \t]*(?:\r\n|\n|\r)/g, '')
      .replace(/=([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  return Buffer.from(raw, 'latin1');
}

// 붙어 있는 encoded-word는 문자 중간에서 나뉠 수 있어 바이트를 먼저 합친다.
function decodeWords(value = '') {
  return value.replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=)(?:[ \t]*=\?[^?\s]+\?[bq]\?[^?]*\?=)*/gi, (group) => {
    const result = [];
    let bytes = [];
    let current;
    for (const [, charset, mode, raw] of group.matchAll(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi)) {
      const label = charsetName(charset);
      if (bytes.length && label !== current) {
        result.push(decodeBytes(Buffer.concat(bytes), current));
        bytes = [];
      }
      current = label;
      bytes.push(mode.toLowerCase() === 'b'
        ? transferBytes(raw, 'base64')
        : transferBytes(raw.replace(/_/g, ' '), 'quoted-printable'));
    }
    result.push(decodeBytes(Buffer.concat(bytes), current));
    return result.join('');
  });
}

// 원문 바이트를 유지한 채 헤더를 펼치고 본문을 분리한다.
function splitEntity(raw) {
  const headers = Object.create(null);
  const split = /\r\n\r\n|\n\n|\r\r/.exec(raw);
  if (split?.index === 0) return { headers, body: raw.slice(split[0].length) };
  if (!/^[\w!#$%&'*+.^_~-]+:/.test(raw)) return { headers, body: raw };
  const head = raw.slice(0, split?.index ?? raw.length);
  for (const line of head.replace(/(?:\r\n|\n|\r)[ \t]+/g, ' ').split(/\r\n|\n|\r/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).toLowerCase();
    headers[key] ??= line.slice(colon + 1).trim();
  }
  return { headers, body: split ? raw.slice(split.index + split[0].length) : '' };
}

// 따옴표 안의 세미콜론은 MIME 매개변수 구분자로 쓰지 않는다.
function headerParams(value = '') {
  const params = Object.create(null);
  const type = value.split(';', 1)[0].trim().toLowerCase();
  const pattern = /;\s*([^=;\s]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]*))/g;
  for (const [, key, quoted, plain] of value.matchAll(pattern)) {
    params[key.toLowerCase()] = quoted === undefined ? plain.trim() : quoted.replace(/\\(.)/g, '$1');
  }
  return { type, params };
}

// RFC2231 조각마다 퍼센트 인코딩 여부를 유지하고 합친 뒤 한 번에 디코딩한다.
function parameter(params, name) {
  const pieces = [];
  for (let i = 0; ; i += 1) {
    const key = name + '*' + i;
    if (params[key + '*'] !== undefined) pieces.push([params[key + '*'], true]);
    else if (params[key] !== undefined) pieces.push([params[key], false]);
    else break;
  }
  if (!pieces.length && params[name + '*'] !== undefined) pieces.push([params[name + '*'], true]);
  if (!pieces.length) return decodeWords(decodeBytes(Buffer.from(params[name] || '', 'latin1')));
  let charset = '';
  const bytes = pieces.map(([value, escaped], i) => {
    if (i === 0 && escaped) {
      value = value.replace(/^([^']*)'[^']*'/, (_, label) => {
        charset = label;
        return '';
      });
    }
    if (escaped) value = value.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return Buffer.from(value, 'latin1');
  });
  return decodeBytes(Buffer.concat(bytes), charset);
}

// HTML 본문과 Office XML에서 숫자 엔티티와 기본 이름 엔티티를 복원한다.
function decodeEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (whole, name) => {
    if (name[0] !== '#') return entities.get(name) ?? entities.get(name.toLowerCase()) ?? whole;
    const hex = name[1].toLowerCase() === 'x';
    const point = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '\ufffd';
  });
}

// 실행 요소를 지우고 블록과 표의 줄 구분을 본문에 남긴다.
function htmlToText(html) {
  const text = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/[\t\r\n ]+/g, ' ')
    .replace(/<\/?(?:br|p|tr)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:td|th)\s*>/gi, '\t')
    .replace(/<(?:\/?[a-z]|!|\?)(?:[^>"']|"[^"]*"|'[^']*')*>/gi, '');
  return decodeEntities(text).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

// 경계는 줄 전체에서만 인식하며 닫히지 않은 마지막 파트도 읽는다.
function multipartParts(body, boundary) {
  const escaped = boundary.replace(/[.*+?^$\\{}()[\]|]/g, '\\$&');
  const delimiter = new RegExp('(?:^|\\r\\n|\\n|\\r)--' + escaped + '(--)?[ \\t]*(?=\\r\\n|\\n|\\r|$)', 'g');
  const parts = [];
  let start;
  for (const match of body.matchAll(delimiter)) {
    if (start !== undefined) parts.push(body.slice(start, match.index));
    if (match[1]) return parts;
    const end = match.index + match[0].length;
    start = end + (/^(?:\r\n|\n|\r)/.exec(body.slice(end, end + 2))?.[0].length ?? 0);
  }
  if (start !== undefined) parts.push(body.slice(start));
  return parts;
}

// 파트 깊이에 상한을 두고 첨부는 메타데이터만 모은다.
function readPart(entity, attachments, depth = 0) {
  const { headers, body } = entity;
  const { type, params } = headerParams(headers['content-type']);
  const disposition = headerParams(headers['content-disposition']);
  const name = parameter(disposition.params, 'filename') || parameter(params, 'name');
  const encoding = headers['content-transfer-encoding']?.toLowerCase();
  if (name || disposition.type === 'attachment') {
    const file = { name: name || '첨부파일', size: transferBytes(body, encoding).length, type: type || 'application/octet-stream' };
    attachments.push(Object.defineProperty(file, 'bytes', { value: () => transferBytes(body, encoding) })); // 읽을 때만 푼다. 정보로 저장되지 않는다
    return [];
  }
  if (type.startsWith('multipart/') && depth < 30) {
    const parts = params.boundary ? multipartParts(body, params.boundary) : [];
    if (!parts.length) return [{ text: decodeBytes(Buffer.from(body, 'latin1')), plain: true }];
    const bodies = parts.flatMap((part) => readPart(splitEntity(part), attachments, depth + 1));
    if (type !== 'multipart/alternative') return bodies;
    const preferred = bodies.find((part) => part.plain && part.text.trim()) || bodies[0];
    return preferred ? [preferred] : [];
  }
  if (type && type !== 'text/plain' && type !== 'text/html') return [];
  const text = decodeBytes(transferBytes(body, encoding), params.charset);
  return [{ text: type === 'text/html' ? htmlToText(text) : text, plain: type !== 'text/html' }];
}

// 전송 형식이 깨져도 읽을 수 있는 부분을 같은 구조로 반환한다.
function parseMail(buffer) {
  const raw = Buffer.from(buffer ?? '').toString('latin1');
  const entity = splitEntity(raw);
  const result = { subject: '', from: '', to: '', cc: '', date: '', text: '', attachments: [] };
  for (const field of ['subject', 'from', 'to', 'cc', 'date']) {
    const value = entity.headers[field];
    if (value) result[field] = decodeWords(decodeBytes(Buffer.from(value, 'latin1')));
  }
  try {
    result.text = readPart(entity, result.attachments).map(({ text }) => text.trim()).filter(Boolean).join('\n\n');
  } catch {
    result.text = decodeBytes(Buffer.from(entity.body, 'latin1')).trim();
  }
  return result;
}

module.exports = { parseMail, decodeBytes, htmlToText, decodeEntities };
