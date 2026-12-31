'use strict';
// 동료 CE몽끼리 주고받는 쪽지의 봉투. 우편함(공유 폴더, 서버)을 볼 수 있는 사람도 받는 사람 말고는 내용을 읽을 수 없고, 보낸 사람을 속일 수 없다.
// 열쇠는 두 벌이다: sign(누가 썼는지, Ed25519)과 seal(받는 사람만 열기, X25519 + AES-256-GCM). 밖으로는 공개하는 쪽만 명함에 적는다.
const { gzipSync, gunzipSync } = require('node:zlib');
const { generateKeyPairSync, createPublicKey, createPrivateKey, diffieHellman, sign, verify, hkdfSync, randomBytes, createCipheriv, createDecipheriv, createHash } = require('node:crypto');

const HEAD = { sign: '302a300506032b6570032100', seal: '302a300506032b656e032100' }; // 공개 열쇠 32바이트 앞에 붙는 정해진 머리
const KEY = /^[0-9a-f]{64}$/;
const publicOf = (kind, hex) => createPublicKey({ key: Buffer.from(HEAD[kind] + hex, 'hex'), format: 'der', type: 'spki' });
const privateOf = (hex) => createPrivateKey({ key: Buffer.from(hex, 'hex'), format: 'der', type: 'pkcs8' });
const rawPublic = (key) => key.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

function makeKeys() {
  const pair = (type) => { const k = generateKeyPairSync(type); return { open: rawPublic(k.publicKey), secret: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('hex') }; };
  return { sign: pair('ed25519'), seal: pair('x25519') };
}
const isKeys = (k) => ['sign', 'seal'].every((n) => KEY.test(k?.[n]?.open) && /^[0-9a-f]{64,400}$/.test(k?.[n]?.secret));
const signed = (keys, text) => sign(null, Buffer.from(text), privateOf(keys.sign.secret)).toString('hex');
const isSigned = (open, text, sig) => { try { return verify(null, Buffer.from(text), publicOf('sign', open), Buffer.from(String(sig), 'hex')); } catch { return false; } };

// 명함: 별명, 공개 열쇠, 미리 알려 둔 것. 자기 열쇠로 서명해 두어 남이 고치면 알아본다.
const cardText = (body) => `cemong-card-1\n${body}`;
// shelf: 맡겨 둔 묶음의 표시. 바뀐 것만 다시 읽는 데 쓴다   look: 고른 캐릭터. 동료 목록의 얼굴이 된다(옛 판은 모르는 칸이라 지나친다)
function writeCard(keys, { id, alias, turn, day, notes = [], shelf = '', look = '' }) {
  const body = JSON.stringify({ v: 1, id, alias, turn, day, sign: keys.sign.open, seal: keys.seal.open, notes, shelf, look });
  return JSON.stringify({ body, sig: signed(keys, cardText(body)) });
}
const words = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
function readCard(text, id) {
  try {
    const { body, sig } = JSON.parse(text);
    const c = JSON.parse(body);
    if (c.v !== 1 || c.id !== id || !KEY.test(c.sign) || !KEY.test(c.seal) || !Number.isSafeInteger(c.turn) || !isSigned(c.sign, cardText(body), sig)) return null;
    const notes = (Array.isArray(c.notes) ? c.notes : []).slice(0, 20).filter((n) => n && typeof n === 'object').map((n) => ({ id: words(n.id, 40), title: words(n.title, 80), text: words(n.text, 1000), day: words(n.day, 10) }));
    return { id: c.id, alias: words(c.alias, 20) || '팀원', turn: c.turn, day: words(c.day, 10), sign: c.sign, seal: c.seal, notes, shelf: words(c.shelf, 64), look: words(c.look, 20) };
  } catch { return null; }
}
// 두 사람이 말로 견주어 보는 번호
const checkNumber = (c) => createHash('sha256').update(`${c.id}|${c.sign}|${c.seal}`).digest('hex').slice(0, 8).replace(/^(.{4})/, '$1-');

const letterText = (l) => ['cemong-letter-1', l.from, l.to, l.id, l.once, l.iv, l.data].join('\n');
function pack(key, iv, bytes, aad) { const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); return Buffer.concat([c.update(bytes), c.final(), c.getAuthTag()]).toString('base64'); }
function unpack(key, iv, text, aad) { const all = Buffer.from(text, 'base64'); const d = createDecipheriv('aes-256-gcm', key, iv); d.setAAD(Buffer.from(aad)); d.setAuthTag(all.subarray(-16)); return Buffer.concat([d.update(all.subarray(0, -16)), d.final()]); }
function lockOf(secret, open, salt, info) { return Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: secret, publicKey: open }), Buffer.from(salt, 'hex'), info, 32)); }

function sealLetter(keys, { from, to, id, value }) { // to: 받는 사람의 명함
  const once = generateKeyPairSync('x25519');
  const l = { v: 1, from, to: to.id, id, once: rawPublic(once.publicKey), iv: randomBytes(12).toString('hex') };
  const info = `${from}|${to.id}|${id}`;
  l.data = pack(lockOf(once.privateKey, publicOf('seal', to.seal), l.once, info), Buffer.from(l.iv, 'hex'), Buffer.from(JSON.stringify(value)), info);
  return JSON.stringify({ ...l, sig: signed(keys, letterText(l)) });
}
// 내 앞으로 온 것이고, 명함의 그 사람이 썼고, 중간에 바뀌지 않았을 때만 내용을 준다. 아니면 null
function openLetter(keys, { me, from, id, text }) { // from: 보낸 사람의 명함
  try {
    const l = JSON.parse(text);
    if (l.v !== 1 || l.from !== from.id || l.to !== me || l.id !== id || !KEY.test(l.once) || !isSigned(from.sign, letterText(l), l.sig)) return null;
    const info = `${l.from}|${l.to}|${l.id}`;
    const value = JSON.parse(unpack(lockOf(privateOf(keys.seal.secret), publicOf('seal', l.once), l.once, info), Buffer.from(l.iv, 'hex'), l.data, info).toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

// 맡겨 둔 묶음: 내 PC가 꺼져 있을 때 읽을 글. 묶음마다 새 열쇠로 잠그고, 그 열쇠를 볼 수 있는 사람마다 따로 봉해 둔다.
const shelfText = (body) => `cemong-shelf-1\n${body}`;
function sealShelf(keys, { id, turn, groups }) { // groups: [{ cards: [명함], docs: [{title, text, day}] }]
  const body = JSON.stringify({ v: 1, id, turn, groups: groups.map(({ cards, docs }) => {
    const [once, key, iv] = [generateKeyPairSync('x25519'), randomBytes(32), randomBytes(12)];
    const open = rawPublic(once.publicKey);
    return { once: open, iv: iv.toString('hex'), data: pack(key, iv, gzipSync(JSON.stringify(docs)), `${id}|docs`),
      to: cards.map((c) => { const own = randomBytes(12); return [c.id, own.toString('hex'), pack(lockOf(once.privateKey, publicOf('seal', c.seal), open, `${id}|${c.id}|shelf`), own, key, id)]; }) };
  }) });
  return JSON.stringify({ body, sig: signed(keys, shelfText(body)) });
}
function openShelf(keys, { me, from, text }) { // 나에게 허락된 글만. 읽을 수 없으면 빈 목록
  const out = [];
  try {
    const { body, sig } = JSON.parse(text);
    const s = JSON.parse(body);
    if (s.v !== 1 || s.id !== from.id || !Array.isArray(s.groups) || !isSigned(from.sign, shelfText(body), sig)) return out;
    for (const g of s.groups) {
      const mine = g.to.find((t) => t[0] === me);
      if (!mine || !KEY.test(g.once)) continue;
      const key = unpack(lockOf(privateOf(keys.seal.secret), publicOf('seal', g.once), g.once, `${s.id}|${me}|shelf`), Buffer.from(mine[1], 'hex'), mine[2], s.id);
      const docs = JSON.parse(gunzipSync(unpack(key, Buffer.from(g.iv, 'hex'), g.data, `${s.id}|docs`), { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8'));
      if (Array.isArray(docs)) out.push(...docs.slice(0, 200));
    }
  } catch { /* 깨졌거나 내 것이 아님 */ }
  return out;
}
module.exports = { makeKeys, isKeys, writeCard, readCard, checkNumber, sealLetter, openLetter, sealShelf, openShelf };
