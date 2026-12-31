'use strict';
// 새 판의 폴더를 설치 폴더 옆(CEmong.next)에 통째로 만든다. 바뀌지 않은 파일은 지금 것에서 베끼고, 바뀐 파일만 받은 것을 쓴다.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { computeSha256, verifyManifest } = require('../install');

const ROOM = 1.15; // 다 만든 뒤 도우미가 한 번 더 베낀다. 그 몫까지 있어야 시작한다
const NO_ROOM = '디스크가 모자라서 새 판을 준비하지 못했어.';

async function differs(dir, rel, spec) {
  const file = path.join(dir, rel);
  try { return (await fsp.stat(file)).size !== spec.size || await computeSha256(file) !== spec.sha256; } catch { return true; }
}
// 지금 깔린 것과 다른 파일. 표를 믿지 않고 실제 내용을 본다.
async function changedFiles(installed, files) {
  const out = [];
  for (const [rel, spec] of Object.entries(files)) if (await differs(installed, rel, spec)) out.push(rel);
  return out;
}
async function roomFor(dir, bytes) {
  let free = Infinity;
  try { const s = await fsp.statfs(dir); free = s.bavail * s.bsize; } catch { /* 알 수 없으면 해 본다 */ }
  if (free < bytes * ROOM) throw Object.assign(new Error(NO_ROOM), { room: true });
}

// have(sha256) → 받아 둔 파일의 자리. 다 만든 뒤 하나하나 다시 견준다.
async function buildNext({ installed, next, files, changed, have, going = () => true }) {
  const bytes = Object.values(files).reduce((n, f) => n + f.size, 0);
  await fsp.rm(next, { recursive: true, force: true });
  await roomFor(path.dirname(next), bytes * 2);
  const fresh = new Set(changed);
  for (const [rel, spec] of Object.entries(files)) {
    if (!going()) throw Object.assign(new Error('멈춤'), { stopped: true });
    const to = path.join(next, rel);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.copyFile(fresh.has(rel) ? have(spec.sha256) : path.join(installed, rel), to);
    if (await differs(next, rel, spec)) throw new Error(`새 판을 만들다 ${rel}이(가) 어긋났어.`);
  }
}

// 전 판으로 돌아갈 때는 보관해 둔 전 판을 새 판처럼 옆에 둔다. 그러면 새 판을 넣을 때와 똑같은 확인을 거친다.
async function buildBack({ prev, next }) {
  const check = await verifyManifest(prev);
  if (!check.ok) throw new Error(check.error);
  await fsp.rm(next, { recursive: true, force: true });
  await fsp.cp(prev, next, { recursive: true });
  const again = await verifyManifest(next);
  if (!again.ok) throw new Error(again.error);
}
module.exports = { changedFiles, buildNext, buildBack, NO_ROOM };
