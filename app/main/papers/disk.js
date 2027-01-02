'use strict';
// 문서를 디스크에 적는 곳. 옆에 다 적은 뒤 이름만 바꿔서 중간에 꺼져도 반쪽 문서가 남지 않고, 되돌릴 수 있게 앞의 모습을 메모리에 들고 있는다.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { sleepBriefly } = require('../config-file');
const UNDO = 60 * 1024 * 1024;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const BAD = /[\u0000-\u001f<>:"/\\|?*\u200b-\u200f\u202a-\u202e]/g;
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
// 사람이 말한 이름을 파일 이름으로
const nameOf = (text) => { const n = String(text || '').replace(BAD, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 120); return DEVICE.test(n) ? `_${n}` : n; };

// 같은 이름이 있으면 (2), (3)을 붙인다
function spare(dir, name) {
  const ext = path.extname(name); const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 1000; i += 1) { const file = path.join(dir, i === 1 ? name : `${stem} (${i})${ext}`); if (!fs.existsSync(file)) return file; }
  return path.join(dir, `${stem} ${randomUUID().slice(0, 8)}${ext}`);
}
const failed = (e) => (BUSY.has(e.code) ? '다른 프로그램에서 열려 있거나 쓸 수 없는 자리라 저장하지 못했어. 그 문서를 닫고 다시 말해 줘.' : e.code === 'EEXIST' ? '그사이 같은 이름의 파일이 생겨서 멈췄어.' : e.code === 'ENOSPC' ? '디스크가 가득 차서 저장하지 못했어.' : '저장하지 못했어. 저장할 자리를 봐 줘.');

// 자리 → CE몽이 마지막으로 둔 파일의 번호. 같은 이름과 내용으로 다시 만든 남의 파일을 되돌리다가 지우지 않는다
const kept = new Map();
const idOf = (file) => { const s = fs.statSync(file, { bigint: true }); return `${s.dev}:${s.ino}`; };
const mark = (file) => { try { kept.set(file, idOf(file)); } catch { kept.delete(file); } };
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES']);
// 방금 만든 파일은 백신이나 동기화 프로그램이 잠깐 잡고 있을 때가 많다. 조금씩 기다렸다가 다시 한다(모두 0.4초쯤)
function steady(work) { for (let i = 1; ; i += 1) { try { return work(); } catch (e) { if (i > 6 || !BUSY.has(e.code)) throw e; sleepBriefly(20 * i); } } }
// 새 파일을 올린다. 빈 파일로 이름부터 잡고(같은 이름이 있으면 여기서 실패) 다 쓴 것으로 바꿔치기한다.
// 이름을 하나 더 다는 방법(link)은 쓰지 않는다. Windows가 그 파일을 몇 초씩 잡고 있어서 바로 이어 고치지 못할 때가 있었다
function place(beside, file) {
  fs.closeSync(fs.openSync(file, 'wx'));
  try { steady(() => fs.renameSync(beside, file)); } catch (e) { try { if (!fs.statSync(file).size) fs.rmSync(file); } catch { /* 빈 파일만 남는다 */ } throw e; }
}

// was: 덮어쓸 파일의 지금 바이트(새 파일이면 null). 카드를 보는 사이에 달라졌으면 멈춘다
function write({ file, bytes, was = null }) {
  const dir = path.dirname(file); const beside = path.join(dir, `.${path.basename(file)}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (was ? !fs.existsSync(file) || sha(fs.readFileSync(file)) !== sha(was) : fs.existsSync(file)) return { ok: false, error: '그사이 파일이 바뀌어서 멈췄어. 다시 확인하고 할게.' };
    fs.writeFileSync(beside, bytes, { flag: 'wx' });
    if (was) steady(() => fs.renameSync(beside, file)); else place(beside, file);
    return sha(fs.readFileSync(file)) === sha(bytes) ? { ok: true } : { ok: false, error: '저장한 뒤에 보니 내용이 달라. 디스크나 보안 프로그램을 봐 줘.' };
  } catch (e) { try { fs.rmSync(beside, { force: true }); } catch { /* 다음에 사람이 지울 수 있다 */ } return { ok: false, error: failed(e) }; }
}
// 되돌리기 한 단계(care/undo.js). 그 뒤에 또 바뀐 문서는 건드리지 않는다
function stepOf({ file, bytes, was = null }) {
  mark(file); if ((was?.length || 0) > UNDO) return null;
  const name = `문서 "${path.basename(file)}"`; const hash = sha(bytes);
  return { kind: 'file', verb: was ? 'edit' : 'add', title: path.basename(file), back() {
    try {
      if (!fs.existsSync(file) || sha(fs.readFileSync(file)) !== hash) return { skipped: `${name}: 그 뒤에 또 바뀌어서 그대로 뒀어` };
      if (!was && kept.get(file) !== idOf(file)) return { skipped: `${name}: 같은 이름으로 다시 만든 파일이라 그대로 뒀어` };
      if (!was) { steady(() => fs.rmSync(file)); return { did: `${name} 지웠어` }; }
      const beside = `${file}.${randomUUID().slice(0, 8)}.tmp`; fs.writeFileSync(beside, was); steady(() => fs.renameSync(beside, file)); mark(file);
      return { did: `${name} 원래대로 돌려놨어` };
    } catch { return { skipped: `${name}: 다른 프로그램에서 열려 있어서 못 되돌렸어` }; }
  } };
}
module.exports = { write, stepOf, nameOf, spare, sha };
