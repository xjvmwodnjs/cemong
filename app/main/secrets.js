'use strict';
// API 키 보관. Windows 계정에 묶인 암호화(DPAPI)를 쓰므로 파일을 복사해 가도 다른 PC에서는 풀리지 않는다.
const fs = require('node:fs');
const { safeStorage } = require('electron');

// LLM 키는 origin에, 연결별 키는 정규화한 연결 주소에 묶인다.
function createSecrets(file, getOrigin = () => '') {
  const namedFile = file + '.connections';
  const readNamed = () => {
    try { return new Map(Object.entries(JSON.parse(safeStorage.decryptString(fs.readFileSync(namedFile))))); }
    catch { return new Map(); }
  };
  const read = () => {
    try {
      const text = safeStorage.decryptString(fs.readFileSync(file));
      try { const v = JSON.parse(text); if (typeof v?.key === 'string') return v; } catch { /* 옛 형식 */ }
      return { key: text, origin: '' };
    } catch { return null; }
  };
  const write = (v) => fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(v)));
  return {
    // 연결별 키를 따로 묶어서 기존 LLM 키 파일도 그대로 읽을 수 있다.
    getNamed(name, binding) {
      const v = readNamed().get(name);
      return v?.binding === binding && typeof v.value === 'string' ? v.value : '';
    },
    hasNamedAtDifferentBinding(name, binding) {
      const v = readNamed().get(name);
      return Boolean(v?.value && v.binding !== binding);
    },
    setNamed(name, binding, value) {
      const values = readNamed();
      if (value) values.set(name, { binding, value }); else values.delete(name);
      if (!values.size) { fs.rmSync(namedFile, { force: true }); return { ok: true, saved: false }; }
      if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
        return { ok: false, error: '이 PC에서 암호화 저장을 못 써서 키를 저장하지 않았어.' };
      }
      const tmp = namedFile + '.tmp';
      try {
        fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(Object.fromEntries(values))), { mode: 0o600 });
        fs.renameSync(tmp, namedFile);
      } finally { fs.rmSync(tmp, { force: true }); }
      return { ok: true, saved: Boolean(value) };
    },
    clearAll() {
      for (const target of [file, namedFile, namedFile + '.tmp']) fs.rmSync(target, { force: true });
    },
    setApiKey(key) {
      const clean = String(key || '').trim();
      if (!clean) { fs.rmSync(file, { force: true }); return { ok: true, saved: false }; }
      // 평문 저장으로 물러나지 않는다. 암호화를 못 쓰면 저장하지 않고 알려준다.
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: '이 PC에서 암호화 저장을 못 써서 키를 저장하지 않았어.' };
      write({ key: clean, origin: getOrigin() });
      return { ok: true, saved: true };
    },
    // 실제로 요청을 보낼 때만 부른다. 키가 없으면 '', 다른 주소의 키면 null.
    // 주소보다 키를 먼저 넣었다면 처음 쓰는 순간의 주소에 묶는다. 주소를 입력하는 도중의 값에 묶이지 않게 하려는 것이다.
    getApiKey() {
      const v = read();
      const origin = getOrigin();
      if (!v) return '';
      if (!v.origin && origin) { write({ ...v, origin }); return v.key; }
      return v.origin === origin ? v.key : null;
    },
    has() { const v = read(); return Boolean(v && (!v.origin || v.origin === getOrigin())); }
  };
}
module.exports = { createSecrets };
