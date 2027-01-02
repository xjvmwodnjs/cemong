'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { posix } = require('node:path');
const { openZip } = require('../app/main/ingest/zip');
const { extractText } = require('../app/main/ingest/text');
const { KINDS, make, edit, look, blocksOf } = require('../app/main/papers');
const { namespaces, REL } = require('../app/main/papers/xml');
const { zip } = require('./fixtures/zip');

const NOW = new Date('2027-01-02T00:00:00Z');
const XML = ' xmlns:w="' + namespaces.word + '"';
const wp = (s) => '<w:p><w:r><w:t>' + s + '</w:t></w:r></w:p>';
const doc = (body) => '<w:document' + XML + '><w:body>' + body + '</w:body></w:document>';
const read = (kind, bytes) => extractText('문서.' + kind, { bytes });
const opts = { now: NOW, title: '진행 상황' };

function validXml(xml, file) {
  const stack = [];
  for (const [tag, name] of xml.matchAll(/<!--[\s\S]*?-->|<\?[^?]*\?>|<\/?([\w:.-]+)(?:[^<>"']|"[^"]*"|'[^']*')*>/g)) {
    if (!name) continue;
    if (tag.startsWith('</')) assert.equal(stack.pop(), name, file);
    else if (!tag.endsWith('/>')) stack.push(name);
  }
  assert.deepEqual(stack, [], file);
}
function validPackage(buffer) {
  const pkg = openZip(buffer);
  const types = pkg.text('[Content_Types].xml');
  const overrides = new Set([...types.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]));
  for (const name of overrides) assert.ok(pkg.has(name), name);
  for (const name of pkg.names) {
    if (/\.(xml|rels)$/.test(name)) validXml(pkg.text(name), name);
    if (name !== '[Content_Types].xml' && name.endsWith('.xml')) assert.ok(overrides.has(name), name);
    if (!name.endsWith('.rels')) continue;
    const base = name === '_rels/.rels' ? '' : name.split('/_rels/')[0];
    const owner = name === '_rels/.rels' ? '' : base + '/' + name.split('/_rels/')[1].slice(0, -5);
    if (owner) assert.ok(pkg.has(owner), owner);
    const ids = new Set();
    for (const [tag, id, target] of pkg.text(name).matchAll(/<Relationship Id="([^"]+)"[^>]* Target="([^"]+)"[^>]*>/g)) {
      assert.ok(!ids.has(id), name);
      ids.add(id);
      assert.doesNotMatch(tag, /TargetMode="External"/);
      const path = target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(base, target));
      assert.ok(pkg.has(path), name + ' → ' + path);
    }
    if (owner) for (const [, id] of pkg.text(owner).matchAll(/\br:id="([^"]+)"/g)) assert.ok(ids.has(id), owner + ' ' + id);
  }
  return pkg;
}

function localRecord(buffer, name) {
  const end = buffer.lastIndexOf(Buffer.from('PK\x05\x06'));
  let at = buffer.readUInt32LE(end + 16);
  while (at < end) {
    const len = buffer.readUInt16LE(at + 28), offset = buffer.readUInt32LE(at + 42);
    if (buffer.toString('utf8', at + 46, at + 46 + len) === name) {
      return buffer.subarray(offset, offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28) + buffer.readUInt32LE(at + 20));
    }
    at += 46 + len + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
}

test('형식과 마크다운, HTML 이스케이프, CSV 수식 방어', () => {
  assert.deepEqual(KINDS, ['docx', 'xlsx', 'pptx', 'md', 'txt', 'csv', 'html']);
  const md = '# 머리\n\n**굵게**와 *기울임* <script>글</script>\n\n- 하나\n  1. 둘\n    - 셋\n\n---\n\n> 인용\n\n~~~\n<x>\n~~~\n\n| 제목 | 값 |\n|---|---|\n| 한글 | =1+2 |\n\n| 다른 표 |\n|---|\n| 끝 |';
  const blocks = blocksOf(md, 'docx');
  assert.deepEqual(blocks.filter((b) => b.type === 'li').map((b) => [b.level, b.ordered]), [[0, false], [1, true], [2, false]]);
  assert.equal(blocks[1].runs[0].b, true);
  assert.equal(blocks[1].runs[2].i, true);
  assert.equal(blocks.find((b) => b.code).text, '<x>');
  const html = make('html', md, opts).toString();
  assert.match(html, /&lt;script&gt;글&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<ul><li>\s*하나\s*<ol><li>\s*둘\s*<ul><li>\s*셋/);
  assert.match(make('txt', md).toString(), /한글\t=1\+2/);
  assert.equal(make('csv', md).toString(), "\ufeff제목,값\r\n한글,'=1+2");
  assert.equal(look(make('csv', md), 'csv')[0].rows[1][1], "'=1+2");
  assert.equal(look(Buffer.from('x'.repeat(6000)), 'txt')[0].cut, true);
});

test('워드를 만든 뒤 기존 읽기 엔진으로 읽고, 목록·스타일·표 구조를 본다', () => {
  const bytes = make('docx', '# 첫째\n#### 넷째\n\n- 항목\n  1. 세부\n\n| 결과 | 값 |\n|---|---|\n| 비교 | &<>\x01 |', opts);
  const pkg = validPackage(bytes);
  assert.match(read('docx', bytes).text, /^첫째\n넷째\n항목\n세부[\s\S]*비교\t&<>/);
  assert.match(pkg.text('word/document.xml'), /w:val="Heading4"/);
  assert.match(pkg.text('word/document.xml'), /<w:numPr>/);
  assert.match(pkg.text('word/document.xml'), /<w:pgSz w:w="11906" w:h="16838"/);
  assert.match(pkg.text('word/footer1.xml'), /w:instr="PAGE"/);
  const blocks = look(bytes, 'docx');
  assert.equal(blocks.find((b) => b.text === '세부').ordered, true);
  assert.deepEqual(blocks.at(-1).rows[1], ['비교', '&<>']);
});

test('워드에서 서로 다른 run과 머리글·각주를 바꾸고 나머지 바이트를 보존한다', () => {
  const document = doc('<w:p keep="x"><w:r><w:rPr><w:b/></w:rPr><w:t>앞 &#49;</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>월 &amp; 뒤</w:t></w:r></w:p>' + wp('기준'));
  const bytes = zip({
    'word/document.xml': document, 'word/header1.xml': '<w:hdr>' + wp('1월') + '</w:hdr>',
    'word/footnotes.xml': '<w:footnotes>' + wp('1월') + '</w:footnotes>', 'word/media/keep.bin': Buffer.from([1, 2, 255, 3])
  });
  const result = edit(bytes, 'docx', [{ find: '1월', replace: '2월' }, { find: '1월', replace: '<2월>', all: true }, { after: '기준', add: '**추가**' }, { remove: '기준' }]);
  assert.deepEqual(result.missed, [{ at: 0, why: '3곳이라 어디인지 모르겠어' }]);
  assert.equal(result.did[0], '"1월"을(를) "<2월>"(으)로 바꿨어(3곳)');
  const pkg = openZip(result.bytes);
  assert.match(pkg.text('word/document.xml'), /<w:rPr><w:b\/><\/w:rPr><w:t>앞 &lt;2월&gt;<\/w:t>/);
  assert.match(pkg.text('word/document.xml'), /<w:rPr><w:i\/><\/w:rPr><w:t xml:space="preserve"> &amp; 뒤/);
  assert.match(pkg.text('word/header1.xml'), /&lt;2월&gt;/);
  assert.match(pkg.text('word/footnotes.xml'), /&lt;2월&gt;/);
  assert.match(read('docx', result.bytes).text, /추가/);
  assert.deepEqual(localRecord(result.bytes, 'word/media/keep.bin'), localRecord(bytes, 'word/media/keep.bin'));
  assert.strictEqual(edit(bytes, 'docx', [{ find: '없음', replace: 'a' }]).bytes, bytes);
  const added = edit(make('docx', '기준', opts), 'docx', [{ end: true, add: '1. 새 번호\n  - 하위' }]);
  assert.match(validPackage(added.bytes).text('word/document.xml'), /<w:numPr>/);
});

test('엑셀의 날짜, 퍼센트, 번호, 큰 수와 위험한 수식', () => {
  const bytes = make('xlsx', '## 값\n| 날짜 | 비율 | 번호 | 긴 수 | 숫자 | 수식 | 위험1 | 위험2 | 위험3 | 위험4 |\n|---|---|---|---|---|---|---|---|---|---|\n| 2027-01-02 | 12.5% | 0042 | 1234567890123456 | -2.5 | =SUM(E2,2) | =WEBSERVICE("x") | =HYPERLINK("x") | =[다른.xlsx]시트!A1 | =cmd\\|x!A1 |', opts);
  const xml = validPackage(bytes).text('xl/worksheets/sheet1.xml');
  assert.match(openZip(bytes).text('[Content_Types].xml'), /spreadsheetml\.sheet\.main\+xml/);
  assert.match(xml, /r="A2" s="1"><v>46389<\/v>/);
  assert.match(xml, /r="B2" s="2"><v>0.125<\/v>/);
  assert.match(xml, /r="C2" s="0" t="inlineStr"/);
  assert.match(xml, /r="D2" s="0" t="inlineStr"/);
  assert.match(xml, /r="E2" s="0"><v>-2.5<\/v>/);
  assert.deepEqual([...xml.matchAll(/<f>([^<]*)<\/f>/g)].map((m) => m[1]), ['SUM(E2,2)']);
  assert.match(xml, /state="frozen"/);
  assert.match(xml, /<autoFilter ref="A1:J2"/);
  const block = look(bytes, 'xlsx')[0];
  assert.deepEqual(block.rows[1].slice(0, 6), ['2027-01-02', '12.5%', '0042', '1234567890123456', '-2.5', '=SUM(E2,2)']);
  assert.match(read('xlsx', bytes).text, /2027-01-02/);
});

test('엑셀 시트 이름, 여러 표, 셀 스타일, 수식 덮기, 시트 추가와 다시 계산', () => {
  const bad = "'가/나?다*[라]:마\\바'" + '아'.repeat(30);
  const source = '## ' + bad + '\n값,수식\n1,=A2+1\n\n다른 표,열\n2,3\n## ' + bad + '\n가,나';
  const bytes = make('xlsx', source, opts);
  const [one, two] = look(bytes, 'xlsx');
  assert.equal(one.name.length, 31);
  assert.doesNotMatch(one.name, /[\\/*?:[\]]/);
  assert.notEqual(one.name, two.name);
  assert.deepEqual(one.rows[2], []);
  const result = edit(bytes, 'xlsx', [
    { sheet: one.name, cell: 'B2', value: 9 }, { sheet: one.name, append: [['끝', '=1+1']] },
    { sheet: one.name, cell: 'B4', rows: [['새 열', '하나'], ['둘', 2]] }, { addSheet: one.name, text: '가,나\n1,2' }
  ]);
  assert.deepEqual(result.missed, []);
  assert.match(result.did[0], /수식 1칸을 값으로/);
  const pkg = validPackage(result.bytes);
  assert.match(pkg.text('xl/workbook.xml'), /fullCalcOnLoad="1"/);
  assert.match(pkg.text('xl/worksheets/sheet1.xml'), /<c r="B4" s="3" t="inlineStr">/);
  assert.deepEqual(look(result.bytes, 'xlsx')[0].rows.at(-1), ['끝', '=1+1']);
  assert.deepEqual(localRecord(bytes, 'xl/styles.xml'), localRecord(result.bytes, 'xl/styles.xml'));
});

test('공유 문자열과 calcChain이 있는 엑셀에서 서식 있는 글과 수식 칸을 고친다', () => {
  const base = openZip(make('xlsx', '제목,값\n하나,=2+2', opts));
  const entries = Object.fromEntries(base.names.map((n) => [n, base.bytes(n)]));
  entries['xl/worksheets/sheet1.xml'] = base.text('xl/worksheets/sheet1.xml').replace(/<c r="A2"[\s\S]*?<\/c>/, '<c r="A2" s="2" t="s"><v>0</v></c>');
  entries['xl/_rels/workbook.xml.rels'] = base.text('xl/_rels/workbook.xml.rels').replace('</Relationships>',
    '<Relationship Id="c" Type="' + REL + '/calcChain" Target="calcChain.xml"/></Relationships>');
  entries['[Content_Types].xml'] = base.text('[Content_Types].xml').replace('</Types>',
    '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>');
  entries['xl/calcChain.xml'] = '<calcChain><c r="B2" i="1"/></calcChain>';
  entries['xl/sharedStrings.xml'] = '<sst xmlns="' + namespaces.sheet + '"><si><r><rPr><b/></rPr><t>첫</t></r><r><t>달</t></r></si></sst>';
  const bytes = zip(entries);
  const changed = edit(bytes, 'xlsx', [{ find: '첫달', replace: '다음 달' }, { cell: 'B2', value: 7 }]);
  assert.deepEqual(changed.missed, []);
  const pkg = validPackage(changed.bytes);
  assert.equal(pkg.has('xl/calcChain.xml'), false);
  assert.doesNotMatch(pkg.text('xl/_rels/workbook.xml.rels'), /calcChain/);
  assert.match(pkg.text('xl/worksheets/sheet1.xml'), /r="A2" s="2" t="inlineStr"><is><r><rPr><b\/><\/rPr><t>다음 달/);
  assert.deepEqual(localRecord(bytes, 'xl/sharedStrings.xml'), localRecord(changed.bytes, 'xl/sharedStrings.xml'));
});

test('파워포인트 표지, 표, 메모, 넘침, 장 순서와 같은 레이아웃으로 삽입', () => {
  const md = '# 표지\n## 길게\n> 메모: 발표할 말\n' + Array.from({ length: 55 }, (_, i) => '- 항목 ' + i).join('\n') +
    '\n## 표\n| 가 | 나 |\n|---|---|\n| 하나 | 둘 |';
  const bytes = make('pptx', md, opts), pkg = validPackage(bytes);
  assert.match(pkg.text('ppt/presentation.xml'), /cx="12192000" cy="6858000"/);
  const blocks = look(bytes, 'pptx');
  assert.equal(blocks[0].title, '표지');
  assert.equal(blocks[2].title, '길게 (이어서)');
  assert.equal(blocks.flatMap((s) => s.blocks).filter((b) => b.type === 'li').length, 55);
  assert.match(read('pptx', bytes).text, /발표할 말/);
  const edited = edit(bytes, 'pptx', [{ slide: 2, find: '발표할 말', replace: '바뀐 메모' }, { slideAfter: 2, add: '## 새 장\n- 덧붙임\n> 메모: 새 메모' }]);
  assert.deepEqual(edited.missed, []);
  const next = validPackage(edited.bytes);
  assert.match(next.text('ppt/slides/_rels/slide' + (blocks.length + 1) + '.xml.rels'), /Target="\/ppt\/slideLayouts\/slideLayout1.xml"/);
  const output = look(edited.bytes, 'pptx');
  assert.equal(output[2].title, '새 장');
  assert.equal(output[1].blocks.at(-1).text, '바뀐 메모');
  assert.equal(output[2].blocks.at(-1).text, '새 메모');
  assert.deepEqual(localRecord(edited.bytes, 'ppt/theme/theme1.xml'), localRecord(bytes, 'ppt/theme/theme1.xml'));
});

test('한글 표의 칸, 분리된 run, 줄 삭제와 보호·오류 안내', () => {
  const p = (string) => '<hp:p><hp:run><hp:t>' + string + '</hp:t></hp:run></hp:p>';
  const row = (text) => '<hp:tr><hp:tc><hp:subList>' + p(text) + '</hp:subList></hp:tc></hp:tr>';
  const body = '<hs:sec><hp:p><hp:run><hp:t>1</hp:t></hp:run><hp:run><hp:t>월</hp:t></hp:run></hp:p>' +
    '<hp:p><hp:run><hp:tbl>' + row('칸 하나') + row('칸 둘') + '</hp:tbl></hp:run></hp:p></hs:sec>';
  const bytes = zip({ 'Contents/section0.xml': body, 'Contents/header.xml': '<hh:head/>' });
  const changed = edit(bytes, 'hwpx', [{ find: '1월', replace: '2월' }, { cell: 'A1', value: '<새 칸>' }, { remove: '칸 둘' }]);
  assert.deepEqual(changed.missed, []);
  assert.match(read('hwpx', changed.bytes).text, /2월/);
  assert.deepEqual(look(changed.bytes, 'hwpx').find((b) => b.type === 'table').rows, [['<새 칸>']]);
  assert.match(edit(Buffer.from('broken'), 'docx', []).error, /깨졌/);
  assert.match(look(Buffer.from('broken'), 'docx')[0].text, /깨졌/);
  assert.match(edit(bytes, 'hwp', []).error, /옛 형식/);
  assert.match(edit(zip({ 'word/document.xml': doc(wp('글')), 'word/settings.xml': '<w:settings><w:documentProtection/></w:settings>' }), 'docx', []).error, /보호/);
  assert.match(edit(zip({ 'word/document.xml': doc(wp('글')), '_xmlsignatures/sig1.xml': '<Signature/>' }), 'docx', []).error, /서명/);
  assert.match(edit(zip({ 'word/document.xml': doc(wp('글')), 'word/vbaProject.bin': 'a' }), 'docx', []).error, /매크로/);
});

test('UTF-16 XML을 고친 뒤에도 기존 인코딩과 글을 그대로 읽는다', () => {
  const xml = '<?xml version="1.0" encoding="UTF-16"?>' + doc(wp('첫 줄 &amp; 둘째'));
  const bytes = zip({ 'word/document.xml': Buffer.from('\ufeff' + xml, 'utf16le').swap16() });
  const changed = edit(bytes, 'docx', [{ find: '첫 줄', replace: '새 줄' }]);
  const part = openZip(changed.bytes).bytes('word/document.xml');
  assert.deepEqual([...part.subarray(0, 2)], [254, 255]);
  assert.equal(new TextDecoder('utf-16be').decode(part), xml.replace('첫 줄', '새 줄'));
  assert.equal(look(changed.bytes, 'docx')[0].text, '새 줄 & 둘째');
});

test('한글에서 가운데 줄을 지우면 아래쪽 칸의 주소도 맞춘다', () => {
  const row = (i, text) => '<hp:tr><hp:tc><hp:subList><hp:p><hp:run><hp:t>' + text + '</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr rowAddr="' + i + '" colAddr="0"/><hp:cellSpan rowSpan="1" colSpan="1"/></hp:tc></hp:tr>';
  const body = '<hs:sec><hp:p><hp:run><hp:tbl rowCnt="3" colCnt="1">' +
    row(0, '가') + row(1, '나') + row(2, '다') + '</hp:tbl></hp:run></hp:p></hs:sec>';
  const result = edit(zip({ 'Contents/section0.xml': body }), 'hwpx', [{ remove: '나' }, { cell: 'A2', value: '라' }]);
  assert.deepEqual(result.missed, []);
  assert.match(openZip(result.bytes).text('Contents/section0.xml'), /rowCnt="2"/);
  assert.deepEqual(look(result.bytes, 'hwpx').find((b) => b.type === 'table').rows, [['가'], ['라']]);
});
