'use strict';
// 받침에 맞는 조사. josa('수량', '은', '는') → '은'. 영문과 숫자는 읽는 소리로 어림한다.
function josa(word, closed, open) {
  const text = String(word ?? '').replace(/[^가-힣A-Za-z0-9]+$/, ''); const last = text.charCodeAt(text.length - 1) - 0xac00;
  return (last >= 0 && last < 11172 ? last % 28 > 0 : /[013678lmnr]$/i.test(text)) ? closed : open;
}
module.exports = { josa };
