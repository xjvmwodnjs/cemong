'use strict';
/* 기억해 둔 로그인에 거는 PIN. 원하는 사람만 켠다. Windows 계정으로 잠근 것(DPAPI) 안에서 아이디와 비밀번호를 한 겹 더 잠가, 같은 계정으로 도는 다른 프로그램이 파일만으로는 읽지 못하게 한다.
   PIN은 어디에도 적지 않는다. PIN으로 만든 열쇠가 상자(box)를 열면 맞는 것이다. 적을 때는 공개 열쇠만 쓰므로 PIN을 묻지 않고, 꺼낼 때만 비밀 열쇠가 있어야 한다. */
const { scrypt, randomBytes, createCipheriv, createDecipheriv, generateKeyPairSync, createPrivateKey, createPublicKey, diffieHellman, hkdfSync } = require('node:crypto');
const { promisify } = require('node:util');

const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }; // 한 번 맞혀 보는 데 메모리 128MB가 든다. 마구 맞혀 보는 것을 느리게 한다
const stretch = (pin, salt) => promisify(scrypt)(pin.normalize('NFKC'), salt, 32, COST);
const b64 = (b) => Buffer.from(b).toString('base64'); const raw = (s) => Buffer.from(String(s), 'base64');
function shut(key, text) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); const body = Buffer.concat([c.update(text), c.final()]); return b64(Buffer.concat([iv, c.getAuthTag(), body])); }
function unshut(key, text) { const b = raw(text); const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 }); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); }
const pub = (der) => createPublicKey({ key: raw(der), format: 'der', type: 'spki' });
const shared = (priv, other, once) => Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: priv, publicKey: other }), raw(once), 'cemong-login', 32));

// 너무 쉬운 것은 잠그나 마나다
function weak(pin) {
  const t = String(pin || ''); if ([...t].length < 6) return 'PIN은 여섯 자 이상으로 해 줘. 글자를 섞으면 더 좋아.';
  const steps = new Set([...t].slice(1).map((c, i) => c.charCodeAt(0) - t.charCodeAt(i)));
  return steps.size === 1 && Math.abs([...steps][0]) <= 1 ? '같은 숫자나 차례대로 이어진 숫자는 금방 맞혀. 다른 걸로 해 줘.' : '';
}
async function make(pin) {
  const salt = randomBytes(16); const key = await stretch(pin, salt); const pair = generateKeyPairSync('x25519');
  return { rec: { salt: b64(salt), pub: b64(pair.publicKey.export({ format: 'der', type: 'spki' })), box: shut(key, pair.privateKey.export({ format: 'der', type: 'pkcs8' })) }, key: pair.privateKey };
}
// 맞으면 비밀 열쇠, 틀리면 null
async function unlock(rec, pin) { const key = await stretch(String(pin), raw(rec.salt)); try { return createPrivateKey({ key: unshut(key, rec.box), format: 'der', type: 'pkcs8' }); } catch { return null; } }
function wrap(rec, text) { const one = generateKeyPairSync('x25519'); const once = b64(one.publicKey.export({ format: 'der', type: 'spki' })); return { once, body: shut(shared(one.privateKey, pub(rec.pub), once), Buffer.from(text, 'utf8')) }; }
const unwrap = (key, v) => unshut(shared(key, pub(v.once), v.once), v.body).toString('utf8');
module.exports = { make, unlock, wrap, unwrap, weak };
