'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseMail, htmlToText } = require('../app/main/ingest/mime');
const { koreanMail } = require('./fixtures/mail');

test('EUC-KR 제목의 글자 중간이 접혀도 바이트를 합쳐 읽는다', () => {
  const mail = parseMail(koreanMail());
  assert.equal(mail.subject, '한글');
  assert.equal(mail.text, '한글');
  assert.equal(mail.from, '고객A <fixture@example.invalid>');
  const split = Buffer.from('한');
  const subject = '=?UTF-8?Q?=' + split[0].toString(16) + '?= =?UTF-8?B?' + split.subarray(1).toString('base64') + '?=';
  assert.equal(parseMail(Buffer.from('Subject: ' + subject + '\n\n본문')).subject, '한');
});

test('중첩 대안 본문에서 plain을 우선하고 RFC2231 첨부 이름만 남긴다', () => {
  const mail = parseMail(Buffer.from([
    'Subject: 중첩 메일',
    'To: 고객A',
    'Cc: 고객A',
    'Date: Wed, 23 Dec 2026 00:00:00 GMT',
    'Content-Type: multipart/mixed; boundary="mix+"',
    '',
    '--mix+',
    'Content-Type: multipart/alternative; boundary=alt',
    '',
    '--alt',
    'Content-Type: text/html',
    '',
    '<b>HTML</b>',
    '--alt',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('선택 본문').toString('base64'),
    '--alt--',
    '--mix+',
    'Content-Type: application/octet-stream',
    "Content-Disposition: attachment; filename*0*=UTF-8''%ED%95;",
    ' filename*1*=%9C%EA%B8%80; filename*2=".txt"',
    'Content-Transfer-Encoding: base64',
    '',
    'AAECAw==',
    '--mix+--',
  ].join('\r\n')));
  assert.deepEqual(mail, {
    subject: '중첩 메일', from: '', to: '고객A', cc: '고객A', date: 'Wed, 23 Dec 2026 00:00:00 GMT',
    text: '선택 본문', attachments: [{ name: '한글.txt', size: 4, type: 'application/octet-stream' }],
  });
});

test('HTML과 닫히지 않은 multipart에서도 읽을 수 있는 본문을 살린다', () => {
  const html = '<style>지움</style><p>첫&amp;줄<br/>둘&#xAC00;</p><tr><td>셋&nbsp;줄</td></tr><script>지움';
  assert.equal(htmlToText(html), '첫&줄\n둘가\n셋 줄');
  const raw = 'Content-Type: multipart/mixed; boundary=x\n\n--x\nContent-Type: text/html\n\n' + html;
  assert.equal(parseMail(Buffer.from(raw)).text, '첫&줄\n둘가\n셋 줄');
  assert.equal(parseMail(Buffer.from('헤더 없는 메일')).text, '헤더 없는 메일');
  assert.doesNotThrow(() => parseMail(Buffer.from('Subject: =?BAD?Q?=FE?=\r\nContent-Type: multipart/mixed')));
});
