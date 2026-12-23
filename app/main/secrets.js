'use strict';
// API 키 보관. Windows 계정에 묶인 암호화(DPAPI)를 쓰므로 파일을 복사해 가도 다른 PC에서는 풀리지 않는다.
const fs = require('node:fs');
const { safeStorage } = require('electron');

// 키는 저장할 때의 서버 주소(origin)에 묶인다. 주소를 바꾸면 옛 키가 새 서버로 가지 않는다.
function createSecrets(file, getOrigin = () => '') {
  const read = () => {
    try {
      const text = safeStorage.decryptString(fs.readFileSync(file));
      try { const v = JSON.parse(text); if (typeof v?.key === 'string') return v; } catch { /* 옛 형식 */ }
      return { key: text, origin: '' };
    } catch { return null; }
  };
  const write = (v) => fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(v)));
  return {
    setApiKey(key) {
      const clean = String(key || '').trim();
      if (!clean) { fs.rmSync(file, { force: true }); return { ok: true, saved: false }; }
      // 평문 저장으로 물러나지 않는다. 암호화를 못 쓰면 저장하지 않고 알려준다.
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: '이 PC에서 암호화 저장을 못 써서 키를 저장하지 않았어.' };
      write({ key: clean, origin: getOrigin() });
      return { ok: true, saved: true };
    },
    // 키가 없으면 '', 다른 주소의 키면 null.
    getApiKey() {
      const v = read();
      if (!v) return '';
      return v.origin === getOrigin() ? v.key : null;
    },
    // 주소보다 키를 먼저 넣은 경우에만, 처음 정해진 주소에 묶는다.
    adoptOrigin() { const v = read(); if (v && !v.origin && getOrigin()) write({ ...v, origin: getOrigin() }); },
    has() { return Boolean(this.getApiKey()); }
  };
}
module.exports = { createSecrets };
