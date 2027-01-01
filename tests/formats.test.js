'use strict';
// 먹을 수 있는 파일 형식. 진짜 프로그램이 만든 파일로 맞춘 읽기 부품이 어긋나지 않는지, 못 먹는 것은 까닭을 알려 주는지 본다.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { deflateRawSync, deflateSync, gzipSync } = require('node:zlib');
const { readAny } = require('../app/main/ingest/text');
const { zip } = require('./fixtures/zip');
const { cfb } = require('./fixtures/cfb');

const read = (name, bytes, more = {}) => readAny(Buffer.from(bytes), name, { mail: new Set(['.eml']), deep: true, depth: 0, ...more });
const text = (name, bytes) => read(name, bytes).text;
const why = (name, bytes) => { try { read(name, bytes); } catch (e) { return e.say || `말 없는 오류: ${e.message}`; } return '읽어 버림'; };
const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeUInt16LE(x, i * 2)); return b; };
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x, i * 4)); return b; };
const wide = (s) => Buffer.from(s, 'utf16le');
const png = (size = 7000) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(size, 7)]);

test('오픈오피스, 비지오, 한글(hwpx), 전자책, 서식 있는 글을 읽는다', () => {
  const table = '<office:document-content><office:body><office:spreadsheet><table:table table:name="수율"><table:table-row><table:table-cell><text:p>공정</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2"/><table:table-cell><text:p>97.3</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>';
  assert.equal(text('표.ods', zip({ 'content.xml': table })), '[시트: 수율]\n공정\t\t\t97.3');
  assert.equal(text('글.odt', zip({ 'content.xml': '<office:body><office:text><text:h>제목</text:h><text:p>가<text:s text:c="2"/>나<text:tab/>다<text:line-break/>라</text:p></office:text></office:body>' })), '제목\n가  나\t다\n라');
  assert.equal(text('발표.odp', zip({ 'content.xml': '<office:body><draw:page><draw:frame><draw:text-box><text:p>첫 장</text:p></draw:text-box></draw:frame></draw:page></office:body>' })), '첫 장');
  assert.equal(text('흐름.vsdx', zip({ 'visio/pages/page1.xml': '<Shape><Text><cp IX="0"/>노광</Text></Shape><Shape><Text>식각 &amp; 세정</Text></Shape>' })), '[1쪽]\n노광\n식각 & 세정');
  assert.equal(text('보고.hwpx', zip({ 'Contents/section0.xml': '<hp:p><hp:run><hp:secPr>버릴 것</hp:secPr><hp:t>가나다</hp:t></hp:run></hp:p><hp:p><hp:tbl><hp:tr><hp:tc><hp:p><hp:t>칸1</hp:t></hp:p></hp:tc><hp:tc><hp:p><hp:t>칸2</hp:t></hp:p></hp:tc></hp:tr></hp:tbl></hp:p>' })), '가나다\n칸1\t칸2');
  assert.equal(text('책.epub', zip({ 'META-INF/container.xml': '<container/>', 'b/ch10.xhtml': '<p>열째</p>', 'b/ch2.xhtml': '<p>둘째</p>' })), '둘째\n\n열째');
  assert.equal(text('메모.rtf', "{\\rtf1\\ansi\\ansicpg949{\\fonttbl{\\f0 Arial;}}\\'c7\\'d1\\'b1\\'db \\u44032?\\par {\\*\\generator x;}two\\tab three}"), '한글 가\ntwo\tthree');
});

test('엑셀의 날짜, 빈 칸, 시트 이름, 메모, 차트의 숫자를 읽는다', () => {
  const book = zip({
    'xl/workbook.xml': '<sheets><sheet name="둘째 시트" r:id="r2"/><sheet name="첫 시트" r:id="r1"/></sheets>',
    'xl/_rels/workbook.xml.rels': '<Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="/xl/worksheets/sheet2.xml"/>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<row r="1"><c r="B1"><v>0.30000000000000004</v></c><c r="D1" s="1"><v>46016</v></c></row>',
    'xl/worksheets/sheet2.xml': '<row r="1"><c r="A1" t="b"><v>1</v></c></row>',
    'xl/comments1.xml': '<comment ref="B1"><text><r><t>다시 잴 것</t></r></text></comment>',
    'xl/charts/chart1.xml': '<c:chart><c:title><a:p><a:t>추이</a:t></a:p></c:title><c:ser><c:tx><c:v>수율</c:v></c:tx><c:cat><c:v>1주</c:v><c:v>2주</c:v></c:cat><c:val><c:v>97.300000000000011</c:v><c:v>98</c:v></c:val></c:ser></c:chart>'
  });
  assert.equal(text('표.xlsx', book), '[시트: 둘째 시트]\nTRUE\n\n[시트: 첫 시트]\n\t0.3\t\t2025-12-25\n\n[차트: 추이]\n수율: 1주=97.3, 2주=98\n\n[메모]\nB1: 다시 잴 것');
});

test('옛 엑셀(xls)의 글자 모음이 조각나 있어도 이어 읽는다', () => {
  const record = (type, ...data) => { const d = Buffer.concat(data); return Buffer.concat([u16(type, d.length), d]); };
  const bof = record(0x809, Buffer.alloc(16)); const eof = record(0x0a);
  const long = 'A'.repeat(10) + 'B'.repeat(10);
  const words = Buffer.concat([record(0xfc, u32(2, 2), u16(2), Buffer.from([1]), wide('공정'), u16(20), Buffer.from([0]), Buffer.from(long.slice(0, 10))), record(0x3c, Buffer.from([1]), wide(long.slice(10)))]);
  const sheetName = '수율'; const head = (at) => record(0x85, u32(at), Buffer.from([0, 0, sheetName.length, 1]), wide(sheetName));
  const globals = (at) => Buffer.concat([bof, head(at), words, eof]);
  const number = Buffer.alloc(8); number.writeDoubleLE(97.3);
  const sheet = Buffer.concat([bof, record(0xfd, u16(0, 0, 0), u32(0)), record(0xfd, u16(0, 2, 0), u32(1)), record(0x203, u16(1, 0, 0), number), record(0x27e, u16(1, 1, 0), u32((1234 << 2) | 3)), eof]);
  assert.equal(text('옛.xls', cfb({ Workbook: Buffer.concat([globals(globals(0).length), sheet]) })), `[시트: 수율]\n공정\t\t${long}\n97.3\t12.34`);
  assert.match(why('잠김.xls', cfb({ Workbook: Buffer.concat([bof, record(0x2f, u16(1)), eof]) })), /암호/);
});

test('옛 워드(doc)와 한글(hwp)을 읽고, 잠근 문서는 까닭을 알려 준다', () => {
  const main = Buffer.alloc(2048); const said = '제목\r본문 \x13HYPERLINK "x"\x14바로 가기\x15 끝\x07칸\x07\x07'; wide(said).copy(main, 1024);
  const pieces = Buffer.concat([u32(0, said.length), u16(0), u32(1024), u16(0)]); const clx = Buffer.concat([Buffer.from([2]), u32(pieces.length), pieces]); main.writeUInt32LE(0, 0x1a2); main.writeUInt32LE(clx.length, 0x1a6);
  assert.equal(text('옛.doc', cfb({ WordDocument: main, '0Table': clx })).trim(), '제목\n본문 바로 가기 끝\t칸');
  main.writeUInt16LE(0x100, 10); assert.match(why('옛.doc', cfb({ WordDocument: main, '0Table': clx })), /암호가 걸린 문서/);

  const item = (kind, level, data) => Buffer.concat([u32((kind | (level << 10) | (data.length << 20)) >>> 0), data]);
  const cell = (col, row) => Buffer.concat([Buffer.alloc(8), u16(col, row)]);
  const body = Buffer.concat([item(67, 1, wide('첫 문단\r')), item(77, 2, Buffer.alloc(4)), item(72, 2, cell(0, 0)), item(67, 3, wide('공정')), item(72, 2, cell(1, 0)), item(67, 3, wide('노광')), item(72, 2, cell(0, 1)), item(67, 3, wide('수율')), item(67, 1, wide('끝'))]);
  const head = (flags) => { const b = Buffer.alloc(256); b.write('HWP Document File'); b.writeUInt32LE(flags, 36); return b; };
  assert.equal(text('보고.hwp', cfb({ FileHeader: head(1), 'BodyText/Section0': deflateRawSync(body) })), '첫 문단\n공정 \t노광\n수율\n끝'.replace('공정 ', '공정'));
  assert.match(why('보고.hwp', cfb({ FileHeader: head(3), 'BodyText/Section0': body })), /암호/);
  assert.match(why('보고.hwp', cfb({ FileHeader: head(5), 'BodyText/Section0': body })), /배포용/);
  assert.match(why('잠김.docx', cfb({ EncryptedPackage: 'x', EncryptionInfo: 'y' })), /암호/);
});

const outlook = (at, { subject, body, from }, more = {}) => ({ [`${at}__properties_version1.0`]: Buffer.concat([Buffer.alloc(at ? 24 : 32), u32(0x00390040, 6), (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(Date.UTC(2026, 11, 24) + 11644473600000) * 10000n); return b; })()]), [`${at}__substg1.0_0037001F`]: wide(subject), [`${at}__substg1.0_1000001F`]: wide(body), [`${at}__substg1.0_0C1A001F`]: wide(from), ...more });
test('아웃룩 메일(msg)의 본문과 첨부, 전달한 메일까지 읽는다', () => {
  const at = '__attach_version1.0_#00000000/'; const inner = '__attach_version1.0_#00000001/__substg1.0_3701000D/';
  const mail = cfb({ ...outlook('', { subject: '재현 결과', body: '첨부를 봐 주세요.', from: '담당' }), [`${at}__substg1.0_3707001F`]: wide('결과.csv'), [`${at}__substg1.0_37010102`]: Buffer.from('조건,값\nA,97.3'), ...outlook(inner, { subject: '원래 메일', body: '원래 내용', from: '고객A' }) });
  const r = read('메일.msg', mail);
  assert.equal(r.kind, 'mail'); assert.equal(r.title, '재현 결과'); assert.equal(r.meta.date, '2026-12-24T00:00:00.000Z');
  assert.equal(r.text, '첨부를 봐 주세요.\n\n[첨부에서 읽은 글]\n[파일: 결과.csv]\n조건,값\nA,97.3\n\n[파일: 전달한 메일]\n원래 내용');
  assert.equal(read('메일.msg', mail, { deep: false }).text, '첨부를 봐 주세요.', '메일 폴더를 훑을 때는 첨부를 열지 않는다');
});

test('메일(eml)의 첨부 문서를 읽되 저장할 정보에는 첨부의 내용이 남지 않는다', () => {
  const part = zip({ 'word/document.xml': '<w:p><w:t>첨부 본문</w:t></w:p>' }).toString('base64');
  const r = read('메일.eml', `Subject: test\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nhello\r\n--x\r\nContent-Type: application/octet-stream; name="a.docx"\r\nContent-Transfer-Encoding: base64\r\n\r\n${part}\r\n--x--\r\n`);
  assert.match(r.text, /hello[\s\S]*\[파일: a\.docx\]\n첨부 본문/);
  assert.deepEqual(Object.keys(r.meta.attachments[0]).sort(), ['name', 'size', 'type']);
});

test('압축 파일은 속의 문서를 읽고, 사적인 것은 그것만 빼고, 못 읽은 것을 알려 준다', () => {
  const r = read('자료.zip', zip({ '폴더/결과.txt': '수율 97.3', '폴더/': '', '급여명세서.txt': '급여명세서 기본급 3,000,000 실수령액', '도구.exe': 'MZ', '그림.png': png(), '속.zip': zip({ '깊은 글.md': '안쪽 글' }), '__MACOSX/x': 'x' }));
  assert.match(r.text, /\[파일: 폴더\/결과\.txt\]\n수율 97\.3/); assert.match(r.text, /\[파일: 깊은 글\.md\]\n안쪽 글/);
  assert.doesNotMatch(r.text, /3,000,000|급여명세서/); assert.match(r.text, /사적인 자료로 보여 뺀 것 1개/); assert.match(r.text, /도구\.exe: 프로그램 파일/);
  assert.deepEqual(r.looks.map((l) => l.name), ['그림.png']);
  let deep = zip({ 'a.txt': 'x' }); for (let i = 0; i < 4; i += 1) deep = zip({ 'a.zip': deep });
  assert.match(why('깊은.zip', deep), /못 찾았어/);
});

// tar의 머리글 한 칸과 내용
const tarItem = (name, data, kind = '0') => { const h = Buffer.alloc(512); h.write(name.slice(0, 100)); h.write(Buffer.from(data).length.toString(8).padStart(11, '0'), 124); h.write(kind, 156); h.write('ustar\0', 257); const d = Buffer.from(data); return Buffer.concat([h, d, Buffer.alloc((512 - (d.length % 512)) % 512)]); };
test('리눅스에서 묶은 자료(gz, tar, tar.gz)를 풀어 읽고, 바로 가기는 따라가지 않는다', () => {
  const long = `${'깊은폴더/'.repeat(12)}결과.log`;
  const tar = Buffer.concat([tarItem('run/', '', '5'), tarItem('run/a.log', 'step1 ok\nstep2 fail'), tarItem('run/link', '', '2'), tarItem('././@LongLink', `${long}\0`, 'L'), tarItem('짧게', '수율 97.3'), Buffer.alloc(1024)]);
  assert.equal(text('묶음.tar', tar), `[파일: run/a.log]\nstep1 ok\nstep2 fail\n\n[파일: ${long}]\n수율 97.3`); assert.equal(text('묶음.tgz', gzipSync(tar)), text('묶음.tar', tar)); assert.equal(text('묶음.tar.gz', gzipSync(tar)), text('묶음.tar', tar));
  assert.equal(text('장비.log.gz', gzipSync('온도 25도')), '온도 25도'); assert.match(why('큰.log.gz', gzipSync(Buffer.alloc(101 * 1024 * 1024))), /100MB가 넘어서/); assert.match(why('깨짐.gz', Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.alloc(40, 9)])), /깨져서/); assert.match(why('도구.exe.gz', gzipSync('MZ')), /프로그램/);
});
test('엑셀 이진 문서(xlsb)를 읽는다', () => {
  const record = (type, ...data) => { const d = Buffer.concat(data); return Buffer.concat([Buffer.from(type < 128 ? [type] : [(type & 127) | 128, type >> 7]), Buffer.from(d.length < 128 ? [d.length] : [(d.length & 127) | 128, d.length >> 7]), d]); }; const str = (s) => Buffer.concat([u32(s.length), wide(s)]); const cell = (c, style, ...v) => Buffer.concat([u32(c, style), ...v]); const real = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; };
  const book = zip({ 'xl/workbook.bin': record(156, u32(0, 1), str('rId1'), str('수율')), 'xl/_rels/workbook.bin.rels': '<Relationship Id="rId1" Target="worksheets/sheet1.bin"/>', 'xl/sharedStrings.bin': record(19, Buffer.from([0]), str('공정')), 'xl/styles.bin': Buffer.concat([record(617, u32(2)), record(47, u16(0, 0)), record(47, u16(0, 14)), record(618)]),
    'xl/worksheets/sheet1.bin': Buffer.concat([record(0, u32(0)), record(7, cell(0, 0, u32(0))), record(6, cell(2, 0, str('값'.repeat(70)))), record(0, u32(1)), record(5, cell(0, 1, real(46016))), record(2, cell(1, 0, u32((1234 << 2) | 3))), record(9, cell(3, 0, real(0.1 + 0.2)))]) });
  assert.equal(text('표.xlsb', book), `[시트: 수율]\n공정\t\t${'값'.repeat(70)}\n2025-12-25\t12.34\t\t0.3`);
});

test('이름과 속이 다른 파일은 속을 보고 읽는다', () => {
  assert.equal(text('내보내기.xls', '<html><table><tr><td>공정</td><td>97.3</td></tr></table></html>').replace(/\s+/g, ' ').trim(), '공정 97.3');
  assert.equal(text('이름만.txt', zip({ 'word/document.xml': '<w:p><w:t>사실은 워드</w:t></w:p>' })), '사실은 워드');
  assert.equal(text('소자.lef', 'MACRO INV\n  SIZE 0.1 BY 0.2 ;'), 'MACRO INV\n  SIZE 0.1 BY 0.2 ;');
  assert.equal(text('로그', Buffer.concat([Buffer.from([0xff, 0xfe]), wide('유니코드 글')])), '유니코드 글');
  assert.equal(text('실험.ipynb', JSON.stringify({ cells: [{ source: ['a = 1\n', 'b = 2'], outputs: [{ data: { 'image/png': 'AAAA' } }] }] })), 'a = 1\nb = 2');
  assert.equal(read('찍은 것.dat', png()).looks[0].kind, 'picture'); const emf = Buffer.alloc(200); emf.writeUInt32LE(1); emf.write(' EMF', 40); assert.equal(read('선그림.emf', emf).looks[0].kind, 'picture');
});

test('못 먹는 파일은 무엇을 하면 되는지 알려 준다', () => {
  for (const [name, bytes, expected] of [
    ['설치.exe', 'MZ', /프로그램/], ['서버.pem', '-----BEGIN', /인증서/], ['주소록.vcf', 'BEGIN:VCARD', /연락처/], ['묶음.7z', '7z', /\.zip/], ['회의.mp4', 'x', /받아쓴 글/], ['도면.dwg', 'AC10', /PDF로 저장/],
    ['빈.docx', '', /빈 파일/], ['보안.docx', '<## NASCA DRM FILE - VER1.00 ##>\x01\x02', /DRM/], ['보안.pdf', 'SCDSA002\x00\x01', /DRM/], ['깨짐.pptx', Buffer.alloc(300, 1), /깨졌거나/], ['모름.xyz', Buffer.alloc(300, 1), /이 형식에서는 읽을 글을/], ['암호.zip', (() => { const b = zip({ 'a.txt': 'x' }); b[b.indexOf('PK\x01\x02') + 8] |= 1; return b; })(), /암호가 걸린 압축/]
  ]) assert.match(why(name, bytes), expected, name);
});

function pdf(pages, { encrypt = '', compress = false } = {}) {
  const parts = ['1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj', `2 0 obj << /Type /Pages /Kids [${pages.map((_, i) => `${10 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 4 0 R >> >> >> endobj`, '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj', '4 0 obj << /Type /XObject /Subtype /Image /Width 1 /Height 1 /Length 1 >> stream\nx\nendstream endobj'];
  pages.forEach((content, i) => { const data = compress ? deflateSync(content) : Buffer.from(content, 'latin1'); parts.push(`${10 + i * 2} 0 obj << /Type /Page /Parent 2 0 R /Contents ${11 + i * 2} 0 R >> endobj`, `${11 + i * 2} 0 obj << /Length ${data.length}${compress ? ' /Filter /FlateDecode' : ''} >> stream\n${data.toString('latin1')}\nendstream endobj`); });
  if (encrypt) parts.push(`5 0 obj << ${encrypt} >> endobj`);
  return Buffer.from(`%PDF-1.7\n${parts.join('\n')}\ntrailer << /Root 1 0 R ${encrypt ? '/Encrypt 5 0 R' : ''} >>\n%%EOF`, 'latin1');
}
const page = (...lines) => `BT /F1 12 Tf ${lines.map((l, i) => `1 0 0 1 ${l[1] ?? 72} ${700 - (l[2] ?? i) * 20} Tm (${l[0]}) Tj`).join(' ')} ET`;
test('PDF는 글자를 자리에 맞게 읽고, 그림뿐인 쪽만 그림으로 본다', () => {
  for (const compress of [false, true]) {
    const r = read('보고.pdf', pdf([page(['Yield report for week 51', 72, 0], ['Lot A', 72, 1], ['97.3', 300, 1]), 'q 600 0 0 800 0 0 cm /Im1 Do Q'], { compress }));
    assert.equal(r.text, '[1쪽]\nYield report for week 51\nLot A\t97.3\n\n[2쪽]\n\u00012\u0001'); assert.deepEqual(r.looks[0].pages, [2]);
  }
  assert.equal(read('스캔.pdf', '%PDF-1.4\n깨진 파일').looks[0].pages, 'all');
  // 글자로 바꿔 담은 것(ASCII85)도 푼다. 필터를 겹겹이 쌓은 것은 풀지 않고 그림으로 본다.
  const a85 = (s) => { let out = ''; const b = Buffer.from(s, 'latin1'); for (let i = 0; i < b.length; i += 4) { const n = Math.min(4, b.length - i); let v = Buffer.concat([b.subarray(i, i + n), Buffer.alloc(4 - n)]).readUInt32BE(0); let five = ''; for (let k = 0; k < 5; k += 1) { five = String.fromCharCode(33 + (v % 85)) + five; v = Math.floor(v / 85); } out += n === 4 && five === '!!!!!' ? 'z' : five.slice(0, n + 1); } return `${out}~>`; };
  const coded = a85(page(['Yield report for week 51'])); const wrap = (filter) => Buffer.from(pdf([coded]).toString('latin1').replace(`/Length ${coded.length} >>`, `/Length ${coded.length} /Filter ${filter} >>`), 'latin1');
  assert.equal(read('글자.pdf', wrap('/ASCII85Decode')).text, 'Yield report for week 51');
  assert.deepEqual(read('겹겹.pdf', wrap(`[${'/FlateDecode '.repeat(9)}]`)).looks[0].pages, [1]);
});
test('잠근 PDF는 풀지 않는다: 복사를 막았으면 읽지 않고, 인쇄만 막았으면 보이는 대로 읽는다', () => {
  const one = [page(['Secret text that is long enough'])];
  assert.match(why('막음.pdf', pdf(one, { encrypt: '/Filter /Standard /V 1 /R 2 /P -3904' })), /복사를 막아 둔/);
  assert.match(why('보안.pdf', pdf(one, { encrypt: '/Filter /FileOpenGuard' })), /DRM/);
  const view = read('인쇄만.pdf', pdf(one, { encrypt: '/Filter /Standard /V 1 /R 2 /P -44' }));
  assert.equal(view.text, ''); assert.equal(view.looks[0].pages, 'all');
});
