'use strict';
/* 새 판 안내문(releases/latest.json)과 파일 목록을 믿어도 되는지 본다.
   안내문에는 배포 담당이 자기 PC의 열쇠로 한 서명이 있고, 맞는 공개 열쇠는 이미 깔린 policy.json(locked.update의 key와 keys)에 있다.
   그래서 서버나 공유 폴더를 누가 바꿔 놓아도, 담당의 서명이 없는 것은 이 PC에서 돌지 않는다. */
const { createPublicKey, verify, createHash } = require('node:crypto');

const TAG = Buffer.from('CEmong release 1\n'); // 같은 열쇠로 다른 것에 한 서명을 가져다 쓰지 못하게 앞에 붙인다
const SHA = /^[0-9a-f]{64}$/;
const TEXT_MAX = 256 * 1024; // 서버가 안내문으로 주는 가장 큰 글
const LIST_MAX = 4 * 1024 * 1024;
const FILE_MAX = 1024 * 1024 * 1024;
const NEED = ['CEmong.exe', 'manifest.json', 'resources/app/package.json', 'resources/app/app/main/main.js', 'resources/app/app/main/update/helper.js'];
// 표에 적힌 자리를 믿어도 되는가. Windows가 다르게 읽는 이름(끝의 점과 빈칸, 짧은 이름, 다른 드라이브)은 검사와 실제 자리가 어긋날 수 있어 받지 않는다.
const isPlace = (rel) => typeof rel === 'string' && !/[\\:*?"<>|\u0000-\u001f]/.test(rel) && rel.split('/').every((p) => p && !/[. ]$/.test(p) && !/~\d/.test(p));

function keyOf(text) {
  try {
    const key = createPublicKey({ key: Buffer.from(String(text || ''), 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch { return null; }
}
/* 정책이 믿는 열쇠 모두. key는 처음 담당자의 것, keys는 그 뒤에 더한 사람들의 것("이름표: 열쇠"). 이름표는 사람이 알아보려고 적는다 */
const bare = (v) => String(v || '').replace(/^.*:\s*/, '').trim();
const trustedOf = (update) => [...new Set([update?.key, ...(Array.isArray(update?.keys) ? update.keys : [])].map(bare).filter(Boolean))].slice(0, 11);
const message = (payload) => Buffer.concat([TAG, payload]);
const whole = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const isRelease = (r) => Boolean(r) && r.schema === 1 && whole(r.turn) && r.turn > 0 && whole(r.release) && r.release > 0
  && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(r.version) && SHA.test(r.list?.sha256) && whole(r.list.size, LIST_MAX)
  && whole(r.share, 100) && whole(r.over, 1440) && typeof r.hold === 'boolean' && typeof r.notes === 'string' && r.notes.length <= 300
  && Array.isArray(r.bad) && r.bad.length <= 100 && r.bad.every((n) => whole(n));

/* why: none(안내문 없음) unsigned(서명 없는 옛 방식의 안내문) forged(서명이 맞지 않음) shape(서명은 맞지만 이 판이 모르는 모양) */
function openRelease(text, trusted) {
  if (!text || Buffer.byteLength(text) > TEXT_MAX) return { ok: false, why: 'none' };
  let card;
  try { card = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return { ok: false, why: 'none' }; }
  if (typeof card?.sealed !== 'string' || typeof card.sign !== 'string') return { ok: false, why: 'unsigned' };
  const payload = Buffer.from(card.sealed, 'base64');
  const good = [trusted].flat().some((one) => { const key = keyOf(one); try { return Boolean(key) && verify(null, message(payload), key, Buffer.from(card.sign, 'base64')); } catch { return false; } }); // 서명의 모양이 아니면 verify가 던진다
  if (!good) return { ok: false, why: 'forged' };
  let release;
  try { release = JSON.parse(payload.toString('utf8')); } catch { release = null; }
  return isRelease(release) ? { ok: true, release } : { ok: false, why: 'shape' };
}

// 파일 목록. 안내문이 적은 지문과 같은 글만 들어온다(fetch.js가 확인). 여기서는 자리와 모양을 본다.
function readList(text) {
  let files;
  try { ({ files } = JSON.parse(text)); } catch { files = null; }
  const names = Object.keys(files && typeof files === 'object' && !Array.isArray(files) ? files : {});
  const strange = names.find((rel) => !isPlace(rel) || !SHA.test(files[rel]?.sha256) || !whole(files[rel].size, FILE_MAX));
  const low = new Set(names.map((n) => n.toLowerCase()));
  if (strange !== undefined || low.size !== names.length || names.length > 20000 || NEED.some((n) => !Object.hasOwn(files || {}, n))) throw new Error('새 판의 파일 목록이 올바르지 않아.');
  return files;
}
const digest = (buf) => createHash('sha256').update(buf).digest('hex');

module.exports = { openRelease, trustedOf, bare, readList, keyOf, message, isRelease, isPlace, digest, SHA, NEED, TEXT_MAX, LIST_MAX };
