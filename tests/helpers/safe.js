'use strict';
// Windows의 잠금(safeStorage)을 흉내 낸다. 진짜로 잠그지는 않지만, 잠그지 않고 적은 글이 파일에 그대로 남는지는 알아볼 수 있다.
const KEY = 0x5a;
const turn = (buf) => Buffer.from(buf.map((b) => b ^ KEY));
function fakeSafe({ on = true } = {}) {
  const safe = { on, isEncryptionAvailable: () => safe.on, encryptString: (t) => turn(Buffer.from(`ok:${t}`)), decryptString(raw) { const t = turn(raw).toString(); if (!safe.on || !t.startsWith('ok:')) throw new Error('풀 수 없음'); return t.slice(3); } };
  return safe;
}
module.exports = { fakeSafe };
