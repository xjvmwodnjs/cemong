'use strict';
// 파일 하나를 글로 바꾼다. 모든 일은 이 PC의 메모리에서 하고, 확장자보다 안에 든 것을 먼저 본다.
// 글자가 그림 속에 있으면 여기서 읽지 않고 볼 것(looks)으로 넘긴다. 보는 일은 eyes.js가 한다.
const fs = require('node:fs');
const path = require('node:path');
const { parseMail, decodeBytes, htmlToText, decodeEntities } = require('./mime');
const { openZip } = require('./zip');
const { isCfb, openCfb } = require('./cfb');
const { officeText, PICTURE, MOST_TEXT } = require('./office');
const { doc, xls, ppt, LOCKED } = require('./oldOffice');
const { hwp } = require('./hwp');
const { msg, isMsg } = require('./msg');
const { rtfText } = require('./rtf');
const { pdfText } = require('./pdfText');
const { isGzip, isTar, unzip, openTar } = require('./tar');
const { unpack, isOther } = require('./unpack');
const { isSqlite, sqliteText } = require('./sqlite');
const { isStdf, stdf, isGds, gds, isDxf, dxf } = require('./chip');
const { salvage } = require('./salvage');
const { isPrivate } = require('../privacy/intake');

const fileLimit = 100 * 1024 * 1024;
const MOST_READ = 2e7;      // 개인정보를 거를 글의 길이. 저장하는 것은 앞 20만 자다
const MOST_FILES = 50;      // 압축 파일과 메일 첨부에서 읽을 파일 수
const MOST_PICTURES = 12;   // 문서 하나에서 들여다볼 그림 수
const SMALL_PICTURE = 6000; // 이보다 작은 그림은 로고나 글머리표다(바이트)
const say = (text) => Object.assign(new Error(text), { say: text });
const KEYS = '비밀번호나 인증서가 든 파일은 먹지 않아.';
const REFUSE = [
  [/^\.(?:exe|dll|msi|com|scr|sys|lnk|apk)$/, '프로그램 파일이라 읽을 글이 없어. 그 프로그램이 만든 문서나 기록을 줘.'],
  [/^\.(?:pem|pfx|p12|ppk|kdbx|jks|keystore|env|cer|crt)$/, KEYS],
  [/^\.(?:vcf|pst|ost)$/, '연락처나 메일함 전체는 개인정보가 많아서 먹지 않아. 필요한 메일만 하나씩 줘.'],
  [/^\.(?:egg|alz)$/, '이 압축 형식은 못 풀어. 풀어서 주거나 .zip으로 다시 묶어 줘.'],
  [/^\.(?:mp3|wav|m4a|wma|flac|ogg|mp4|mov|avi|mkv|wmv|webm)$/, '소리와 영상은 아직 못 읽어. 받아쓴 글이나 자막 파일이 있으면 그걸 줘.']
];
const UNKNOWN = '이 형식에서는 읽을 글을 못 찾았어. 그 프로그램에서 PDF로 저장해서 줘.';
const DOCUMENT = /^\.(?:docx?|docm|xlsx?|xlsm|pptx?|pptm|hwpx?|pdf|png|jpe?g|tiff?|bmp|rtf|csv|txt|vsdx?|od[tsp])$/;
const DRM = '회사 문서 보안(DRM)이 걸린 파일이라 내가 바로는 못 열어. 이 파일만 따로 저장해서 주거나, 문서를 연 다음 필요한 글을 끌어 고르고 Ctrl+Alt+M으로 물어봐 줘.';
const BROKEN = '파일이 깨졌거나 회사 문서 보안(DRM)이 걸려 있어서 못 읽어. 문서를 연 다음 필요한 글을 끌어 고르고 Ctrl+Alt+M으로 물어봐 줘.';
// 여기서는 못 읽지만 사내 OpenCode는 열 수 있을지도 모르는 파일(sealed.js)
const sealed = (text, unsure = false) => Object.assign(say(text), { sealed: true, unsure }); // unsure: 보안 문서인지 모르는 형식. OpenCode도 못 열면 처음 까닭을 그대로 말한다
const hasSeal = (b) => /DRM|SCDSA\d|Document\s*Safer/i.test(b.toString('latin1', 0, 256));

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

// 글자로만 된 파일인가. 처음 보는 확장자(.lef, .sp, .cfg 등)도 글이면 읽는다.
function plainText(b) {
  if (!b.length) return '';
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2);
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2, b.length - (b.length % 2))).swap16().toString('utf16le');
  const head = b.subarray(0, 65536); let odd = 0;
  for (const c of head) { if (c === 0) return null; if (c < 9 || (c > 13 && c < 32 && c !== 27)) odd += 1; }
  if (odd > head.length / 200) return null;
  const text = decodeBytes(b); return (text.slice(0, 65536).match(/\ufffd/g) || []).length > head.length / 100 ? null : text;
}
const magic = (b, hex) => b.subarray(0, hex.length / 2).toString('hex') === hex;
function isPicture(b) {
  return magic(b, '89504e47') || magic(b, 'ffd8ff') || magic(b, '47494638') || magic(b, '424d') || magic(b, '49492a00') || magic(b, '4d4d002a') || magic(b, 'd7cdc69a')
    || (magic(b, '01000000') && b.toString('latin1', 40, 44) === ' EMF') || (magic(b, '52494646') && b.toString('latin1', 8, 12) === 'WEBP') || (b.toString('latin1', 4, 8) === 'ftyp' && /hei[cxfm]|mif1|avif/.test(b.toString('latin1', 8, 24)));
}
const isZip = (b) => magic(b, '504b');

// 압축 파일이나 메일에 든 여러 파일을 하나씩 읽어 이어 붙인다. 사적인 것은 그것만 뺀다.
function bundle(items, options) {
  const out = []; const looks = []; const left = []; let hidden = 0; let size = 0;
  for (const { name, read } of items.slice(0, MOST_FILES)) {
    if (size > MOST_TEXT) break;
    try {
      const one = read(options.depth + 1); if (isPrivate({ title: name, text: one.text })) { hidden += 1; continue; }
      const text = one.text.trim(); if (text) { out.push(`[파일: ${name}]\n${text}`); size += text.length; }
      looks.push(...one.looks);
    } catch (e) { left.push(e.say ? `${name}: ${e.say}` : name); }
  }
  if (items.length > MOST_FILES) left.push(`그 밖의 ${items.length - MOST_FILES}개`);
  if (hidden) left.push(`사적인 자료로 보여 뺀 것 ${hidden}개`);
  return { text: out.join('\n\n'), looks: looks.slice(0, MOST_PICTURES), left };
}
// 압축 파일(zip, tar) 하나. 사람이 넣은 것이 아닌 숨은 파일은 건너뛴다.
function packed(files, options) {
  const real = files.filter((f) => !/^__MACOSX\/|(?:^|\/)(?:\.[^/]*|Thumbs\.db)$/i.test(f.name)); if (!real.length) throw say('압축 파일이 비어 있어.');
  const r = bundle(real.map((f) => ({ name: f.name, read: (depth) => readAny(f.get(), f.name, { ...options, depth }) })), options);
  if (!r.text && !r.looks.length) throw say(`압축 파일에서 읽을 글을 못 찾았어. ${r.left[0] || ''}`.trim());
  return { text: [r.text, r.left.length ? `[읽지 못한 것]\n${r.left.join('\n')}` : ''].filter(Boolean).join('\n\n'), looks: r.looks };
}
const pickPictures = (pictures = []) => pictures.filter((p) => p.size >= SMALL_PICTURE).slice(0, MOST_PICTURES).map((p) => { try { return { kind: 'picture', name: p.name, bytes: p.bytes() }; } catch { return null; } }).filter(Boolean);

function mailOf(mail, options) {
  const { subject, text, attachments = [], ...meta } = mail; const files = options.deep ? attachments.filter((a) => a.bytes || a.mail) : [];
  const more = bundle(files.map((a) => ({ name: a.name, read: (depth) => (a.mail ? mailOf(a.mail(), { ...options, depth }) : readAny(a.bytes(), a.name, { ...options, depth })) })), options);
  return { kind: 'mail', title: subject, text: [text, more.text && `[첨부에서 읽은 글]\n${more.text}`].filter(Boolean).join('\n\n'), looks: more.looks, meta: { ...meta, attachments: attachments.map(({ name, size, type }) => ({ name, size, ...(type ? { type } : {}) })) } };
}

// 모르는 형식. 글자라도 건지고, 그것도 안 되면 사내 OpenCode가 열 수 있는지 본다
function rest(b) { const text = salvage(b); if (!text) throw sealed(UNKNOWN, true); return text; }

/* 바이트를 글로. { text, looks, kind?, title?, meta? }
   options: mail(메일로 볼 확장자), deep(첨부와 문서 속 그림까지), depth(압축 속의 압축) */
function readAny(b, name, options) {
  const extension = path.extname(name).toLowerCase(); const only = (text, looks = []) => ({ text, looks });
  if (options.depth > 2) throw say('너무 여러 겹으로 묶여 있어.');
  if (!b.length) throw say('안이 빈 파일이야. 저장이 끝난 파일인지 봐 줘.');
  if (options.mail.has(extension) && !isCfb(b)) return mailOf(parseMail(b), options);
  if (/^\.mht(?:ml)?$/.test(extension)) return only(parseMail(b).text);
  for (const [shape, why] of REFUSE) if (shape.test(extension)) throw say(why);
  if (b.subarray(0, 1024).includes('%PDF-')) {
    const r = pdfText(b); if (r.blind === 'all') return only('', [{ kind: 'pdf', name, bytes: b, pages: 'all' }]);
    return only(r.pages.map((t, i) => `${r.count > 1 ? `[${i + 1}쪽]\n` : ''}${r.blind.includes(i + 1) ? `\u0001${i + 1}\u0001` : t}`).join('\n\n'), r.blind.length ? [{ kind: 'pdf', name, bytes: b, pages: r.blind }] : []);
  }
  if (isPicture(b)) return only('', [{ kind: 'picture', name, bytes: b }]);
  if (isCfb(b)) {
    const files = openCfb(b); if (files.has('EncryptedPackage')) throw LOCKED();
    if (isMsg(files)) return mailOf(msg(files), options);
    if (files.has('FileHeader')) { const r = hwp(files); return only(r.text, options.deep ? pickPictures(r.pictures) : []); }
    if (files.has('WordDocument')) return only(doc(files)); if (files.has('Workbook') || files.has('Book')) return only(xls(files)); if (files.has('PowerPoint Document')) return only(ppt(files));
    return only(rest(b));
  }
  if (isZip(b)) {
    const office = officeText(b, extension); if (office) return only(office.text, options.deep ? pickPictures(office.pictures) : []);
    const zip = openZip(b); if (zip.locked()) throw say('암호가 걸린 압축 파일이라 못 풀어. 풀어서 줘.');
    return packed(zip.names.filter((n) => !n.endsWith('/')).map((name) => ({ name, get: () => zip.bytes(name) })), options);
  }
  if (isGzip(b)) return readAny(unzip(b), name.replace(/\.tgz$/i, '.tar').replace(/\.gz$/i, ''), { ...options, depth: options.depth + 1 });
  if (isOther(b)) return packed(unpack(b, { name, file: options.depth ? '' : options.file }).map((f) => ({ name: f.name, get: () => f.bytes })), options);
  if (isSqlite(b)) return only(sqliteText(options.depth ? '' : options.file)); if (isStdf(b)) return only(stdf(b)); if (isGds(b)) return only(gds(b));
  if (isTar(b)) return packed(openTar(b).map((f) => ({ name: f.name, get: () => f.bytes })), options);
  if (b.toString('latin1', 0, 5) === '{\\rtf') return only(rtfText(b));
  const text = plainText(b); if (text !== null && /^\.(?:7z|rar|bz2|xz|zst|cab|iso|dwg|gds|stdf?|accdb|mdb)$/.test(extension)) throw say(/^\.(?:dwg|gds|std|acc|mdb)/.test(extension) ? UNKNOWN : '압축 파일이 깨진 것 같아. 다시 받아서 주거나 .zip으로 묶어 줘.');
  if ((text === null || (DOCUMENT.test(extension) && extension !== '.txt' && extension !== '.csv')) && hasSeal(b)) throw sealed(DRM);
  if (text === null && !DOCUMENT.test(extension)) return only(rest(b));
  if (text === null || (/^\.(?:docx?|docm|xlsx?|xlsm|pptx?|pptm|hwpx?|pdf|od[tsp]|vsdx?)$/.test(extension) && !/^\s*</.test(text))) throw sealed(BROKEN);
  if (/PRIVATE KEY-----/.test(text.slice(0, 4000))) throw say(KEYS); if (isDxf(text)) return only(dxf(text));
  if (/^\.(?:x?html?|svg|docx?|xlsx?)$/.test(extension)) return only(extension === '.svg' ? Array.from(text.matchAll(/<(?:text|title|desc)\b[^>]*>([\s\S]*?)<\/(?:text|title|desc)>/g), ([, t]) => decodeEntities(t.replace(/<[^>]*>/g, ' ')).trim()).join('\n') : htmlToText(text)); // 사내 시스템이 내려 주는 "엑셀"은 속이 HTML일 때가 많다
  if (extension === '.ipynb') { try { return only(JSON.parse(text).cells.map((c) => [c.source].flat().join('')).join('\n\n')); } catch { /* 그대로 글로 읽는다 */ } }
  return only(text);
}

// 파일 대신 뽑은 글과 정보만 넘긴다. looks가 있으면 그림을 마저 읽어야 끝난다.
function extractText(filePath, options = {}) {
  const title = path.basename(filePath); const mail = mailExtensions(options.extensions); const given = options.bytes; const kind = mail.has(path.extname(title).toLowerCase()) ? 'mail' : 'file';
  try {
    const buffer = given ? Buffer.from(given.buffer, given.byteOffset, given.byteLength) : readFile(filePath, options); if (!buffer) return failure(title, kind, '파일이 100MB를 넘어 읽을 수 없어. 더 작은 파일로 나눠서 넣어 줘.');
    const r = readAny(buffer, given && options.plain ? `${title}.txt` : title, { mail, deep: !options.root, depth: 0, file: given ? '' : filePath });
    return { ok: true, title: r.title || title, kind: r.kind || kind, text: r.text.slice(0, MOST_READ), meta: r.meta || {}, error: null, ...(r.looks.length ? { looks: r.looks } : {}) };
  } catch (e) {
    const shut = !given && (e?.code === 'EACCES' || e?.code === 'EPERM'); // 보안 프로그램이 허락한 프로그램에게만 여는 파일일 수 있다
    return { ...failure(title, kind, e?.say || '파일을 읽을 수 없어. 파일 상태를 확인하고 다시 넣어 줘.'), ...(e?.sealed || shut ? { sealed: true } : {}), ...(e?.unsure ? { unsure: true } : {}) };
  }
}

module.exports = { extractText, mailExtensions, readAny, isPicture, hasSeal, PICTURE };
