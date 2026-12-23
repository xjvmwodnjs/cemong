'use strict';

// 플랫폼의 EUC-KR 인코더 없이도 분할된 한글 제목과 본문을 만든다.
function koreanMail() {
  const korean = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]);
  const first = korean.subarray(0, 1).toString('base64');
  const second = korean.subarray(1).toString('base64');
  return Buffer.from([
    'Subject: =?ks_c_5601-1987?B?' + first + '?=',
    ' =?cp949?B?' + second + '?=',
    'From: =?UTF-8?B?' + Buffer.from('고객A').toString('base64') + '?= <fixture@example.invalid>',
    'Content-Type: text/plain; charset=cp949',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '=C7=D1=\r\n=B1=DB',
  ].join('\r\n'), 'ascii');
}

module.exports = { koreanMail };
