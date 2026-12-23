'use strict';
// API 키 보관. Windows 계정에 묶인 암호화(DPAPI)를 쓰므로 파일을 복사해 가도 다른 PC에서는 풀리지 않는다.
const fs = require('node:fs');
const { safeStorage } = require('electron');

const normIssuer = (s) => (typeof s === 'string' ? s.trim().replace(/\/+$/, '') : '');
const oauthSlot = (id) => id + ':(oauth)';

// LLM 키는 origin에, 연결별 키는 정규화한 연결 주소에 묶인다.
function createSecrets(file, getOrigin = () => '') {
  const namedFile = file + '.connections';
  const readNamed = (strict = false) => {
    try { return new Map(Object.entries(JSON.parse(safeStorage.decryptString(fs.readFileSync(namedFile))))); }
    catch (err) {
      if (strict && err.code !== 'ENOENT') throw err;
      return new Map();
    }
  };
  // 읽기 오류(잠금·권한)는 그대로 알린다. 내용이 깨져 풀 수 없는 파일은 따로 치워 두고 새로 시작한다.
  // 그러지 않으면 새 비밀값을 영영 저장할 수 없다.
  const readForChange = () => {
    try { return readNamed(true); } catch (err) {
      if (err.code && /^E[A-Z]+$/.test(err.code)) throw err;
      fs.renameSync(namedFile, namedFile + '.broken');
      return new Map();
    }
  };
  const changeNamed = (key, entry) => {
    try {
      const values = readForChange();
      if (entry) values.set(key, entry);
      else values.delete(key);
      return writeNamed(values, Boolean(entry));
    } catch {
      const action = entry ? '저장하지' : '지우지';
      return { ok: false, error: '비밀값을 ' + action + ' 못했어. 저장소 사용 권한과 파일 상태를 확인해 줘.' };
    }
  };
  const writeNamed = (values, saved) => {
    if (!values.size) { fs.rmSync(namedFile, { force: true }); return { ok: true, saved: false }; }
    if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      return { ok: false, error: saved
        ? '이 PC에서 암호화 저장을 못 써서 키를 저장하지 않았어.'
        : '이 PC에서 암호화 저장을 못 써서 비밀값을 지우지 못했어.' };
    }
    const tmp = namedFile + '.tmp';
    try {
      fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(Object.fromEntries(values))), { mode: 0o600 });
      fs.renameSync(tmp, namedFile);
    } finally { fs.rmSync(tmp, { force: true }); }
    return { ok: true, saved };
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
      return changeNamed(name, value ? { binding, value } : null);
    },
    // OAuth 토큰·client secret은 연결 주소(binding)와 인증 서버(authServer) 둘 다에 묶어 보관한다.
    getOauth(id, binding, authServer) {
      const v = readNamed().get(oauthSlot(id));
      if (!v || v.binding !== binding || typeof v.authServer !== 'string' || !v.authServer || typeof v.value !== 'string') return '';
      if (authServer && normIssuer(v.authServer) !== normIssuer(authServer)) return '';
      return v.value;
    },
    hasOauthAtDifferentBinding(id, binding, authServer) {
      const v = readNamed().get(oauthSlot(id));
      if (!v?.value) return false;
      return v.binding !== binding || Boolean(authServer && normIssuer(v.authServer) !== normIssuer(authServer));
    },
    setOauth(id, binding, authServer, value) {
      const issuer = normIssuer(authServer);
      if (value && (!binding || !issuer)) return { ok: false, error: '연결 주소와 인증 서버 정보가 필요해.' };
      return changeNamed(oauthSlot(id), value ? { binding, authServer: issuer, value } : null);
    },
    clearAll() {
      try {
        for (const target of [file, namedFile + '.tmp', namedFile + '.broken', namedFile]) fs.rmSync(target, { force: true });
      } catch (cause) {
        throw Object.assign(new Error('저장된 비밀값을 모두 지우지 못했어. 저장소 사용 권한과 파일 상태를 확인해 줘.', { cause }), { code: 'SECRETS_CLEAR_FAILED' });
      }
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
