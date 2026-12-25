'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { extractText } = require('../app/main/ingest/text');
const { createFeeder } = require('../app/main/ingest/feed');
const { openStore } = require('../app/main/store/db');
const { koreanMail } = require('./fixtures/mail');
const { zip } = require('./fixtures/zip');

// 모든 파일을 테스트 전용 임시 폴더에 만들고 테스트 뒤 정리한다.
function files(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-ingest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return (name, value) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, value);
    return file;
  };
}

test('세 가지 Office 형식에서 본문과 표 데이터를 추출한다', (t) => {
  const write = files(t);
  const doc = write('sample.docx', zip({
    'word/document.xml': '<w:p><w:r><w:t>본문 &amp; 제목</w:t><w:tab/><w:t>다음</w:t></w:r></w:p><w:p><w:r><w:t>문단</w:t></w:r></w:p>',
    'word/comments.xml': '<w:p><w:t>댓글</w:t></w:p>',
  }));
  const sheet = write('sample.xlsx', zip({
    'xl/sharedStrings.xml': '<sst><si><r><t>공유</t></r><r><t>문자</t></r></si></sst>',
    'xl/worksheets/sheet2.xml': '<row><c><f>1+1</f><v>2</v></c></row>',
    'xl/worksheets/sheet1.xml': '<row><c t="s"><v>0</v></c><c t="inlineStr"><is><t>직접</t></is></c></row>',
  }));
  const slides = write('sample.pptx', zip({
    'ppt/slides/slide10.xml': '<a:p><a:r><a:t>다음 장</a:t></a:r></a:p>',
    'ppt/slides/slide2.xml': '<a:p><a:r><a:t>첫 장</a:t></a:r><a:br/><a:r><a:t>다음 줄</a:t></a:r></a:p>',
    'ppt/notesSlides/notesSlide2.xml': '<a:p><a:t>발표자 메모</a:t></a:p>',
  }));
  assert.equal(extractText(doc).text, '본문 & 제목\t다음\n문단\n\n[메모]\n댓글');
  assert.equal(extractText(sheet).text, '공유문자\t직접\n\n2');
  assert.equal(extractText(slides).text, '[1쪽]\n첫 장\n다음 줄\n\n[2쪽]\n다음 장');
});

test('손상된 ZIP과 크기 및 항목 수 제한을 처리한다', (t) => {
  const write = files(t);
  const entry = { 'word/document.xml': '<w:p><w:t>본문</w:t></w:p>' };
  const tooLarge = write('large.txt', '');
  fs.truncateSync(tooLarge, 100 * 1024 * 1024 + 1);
  assert.match(extractText(tooLarge).error, /100MB/);
  assert.equal(extractText(write('broken.docx', 'bad zip')).ok, false);
  assert.equal(extractText(write('bomb.docx', zip(entry, { sizeOverride: 100 * 1024 * 1024 + 1 }))).ok, false);
  assert.equal(extractText(write('growth.docx', zip(entry, { sizeOverride: 1 }))).ok, false);
  assert.equal(extractText(write('many.docx', zip(entry, { countOverride: 10001 }))).ok, false);
  assert.equal(extractText(write('unsupported.bin', '')).ok, false);
});

test('설정한 메일과 EUC-KR 텍스트를 읽고 기존 자료를 다시 반환한다', (t) => {
  const write = files(t);
  const store = openStore(':memory:');
  t.after(() => store.close());
  const bus = new EventEmitter();
  let changes = 0;
  bus.on('data', (p) => { assert.equal(p.kind, 'feed'); changes += 1; });
  const feeder = createFeeder({ store, bus, getConfig: () => ({ mail: { extensions: ['MAIL'] } }) });
  const mail = write('korean.mail', koreanMail());
  const normal = write('normal.txt', Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]));
  assert.equal(extractText(normal).text, '한글');
  const added = feeder.addFile(mail);
  assert.equal(added.feed.kind, 'mail');
  assert.equal(added.feed.title, '한글');
  assert.equal(added.feed.text, '한글');
  assert.match(added.feed.meta.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(feeder.addFile(normal), { ok: true, feed: added.feed, duplicate: true });
  assert.deepEqual(feeder.addText({ title: '복사본', text: '  한글  ' }),
    { ok: true, feed: added.feed, duplicate: true });
  assert.equal(feeder.addText({ text: ' ' }).ok, false);
  assert.equal(changes, 1);
});

test('큰 파일은 따로 풀고 거르며, 그 자리에서 한 것과 저장되는 내용이 같다', async (t) => {
  const write = files(t);
  const { work } = require('../app/main/ingest/digest');
  const store = openStore(':memory:');
  t.after(() => store.close());
  const feeder = createFeeder({ store });
  // 이름은 저장되지 않는 뒤쪽에서야 알아볼 수 있다. 그래도 앞에 적힌 것까지 가려져야 한다.
  const text = `구선율 확인 요청, 연락처 010-1234-5678\n${'시료를 두 묶음으로 나눠 보내고 결과를 비교한 뒤 원인을 정리하기로 했습니다.\n'.repeat(30000)}담당자: 구선율\n`;
  const big = write('큰 기록.txt', text);
  let ticks = 0;
  const beat = setInterval(() => { ticks += 1; }, 5);
  const job = feeder.addFile(big);
  assert.equal(typeof job.then, 'function', '큰 파일은 화면을 붙잡지 않는다');
  const added = await job;
  clearInterval(beat);
  assert.ok(ticks > 0);
  assert.equal(added.ok, true);
  assert.equal(added.feed.text.length, 200000);
  assert.ok(added.feed.text.startsWith('[이름] 확인 요청, 연락처 [전화번호]'), added.feed.text.slice(0, 60));
  const here = work({ file: big, read: {}, privacy: store.privacy.options() });
  assert.deepEqual([added.feed.title, added.feed.text, added.feed.source, added.feed.meta], [here.feed.title, here.feed.text, here.feed.source, here.feed.meta]);
  assert.equal((await feeder.addFile(big)).duplicate, true);

  const secret = await feeder.addFile(write('12월 급여 명세서.txt', text));
  assert.deepEqual([secret.ok, secret.private, store.feeds.list().length], [false, true, 1]);

  const stop = new AbortController();
  const halted = feeder.addFile(write('멈출 기록.txt', `${text}다른 내용`), { signal: stop.signal });
  stop.abort();
  assert.match((await halted).error, /멈췄어/);
  assert.equal(store.feeds.list().length, 1, '멈춘 파일은 남지 않는다');
});
