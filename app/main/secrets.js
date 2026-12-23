'use strict';
// API 키 보관. Windows 계정에 묶인 암호화(DPAPI)를 쓰므로 파일을 복사해 가도 다른 PC에서는 풀리지 않는다.
const fs = require('node:fs');
const { safeStorage } = require('electron');

function createSecrets(file) {
  return {
    setApiKey(key) {
      const clean = String(key || '').trim();
      if (!clean) { fs.rmSync(file, { force: true }); return { ok: true, saved: false }; }
      // 평문 저장으로 물러나지 않는다. 암호화를 못 쓰면 저장하지 않고 알려준다.
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: '이 PC에서 암호화 저장을 못 써서 키를 저장하지 않았어.' };
      fs.writeFileSync(file, safeStorage.encryptString(clean));
      return { ok: true, saved: true };
    },
    getApiKey() {
      try { return safeStorage.decryptString(fs.readFileSync(file)); } catch { return ''; }
    },
    has() { return Boolean(this.getApiKey()); }
  };
}
module.exports = { createSecrets };
