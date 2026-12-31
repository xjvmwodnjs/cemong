'use strict';
/* 방금 새 판으로 바뀐 앱이 "잘 켜졌다"고 알리는 표시. 도우미(helper.js)는 이 표시가 없으면 전 판으로 되돌린다.
   그동안은 오류 창을 띄우거나 스스로 다시 켜지 않고 곧장 끝낸다. 그래야 도우미가 바로 알고 되돌린다. */
const fs = require('node:fs');
const path = require('node:path');

const PROOF = 'proof.json';
const PENDING = 'pending.json'; // 도우미가 새 판을 막 넣고 지켜보는 중이라는 표시
const PENDING_MS = 5 * 60000;
const TAKEN = 3; // 도우미가 켠 앱이, 사람이 먼저 켠 앱이 있어서 물러날 때의 번호
const SETTLE_MS = 12000; // 화면이 뜬 뒤 이만큼 아무 일 없으면 잘 켜진 것으로 본다

function createProof({ argv = process.argv, dir, exe, settleMs = SETTLE_MS }) {
  const own = () => JSON.parse(fs.readFileSync(path.join(path.dirname(exe), 'manifest.json'), 'utf8')).release || 0;
  function pending() { // 도우미보다 사람이 먼저 켰을 때
    try { const p = JSON.parse(fs.readFileSync(path.join(dir, PENDING), 'utf8')); return Math.abs(Date.now() - p.at) < PENDING_MS && p.release === own(); } catch { return false; }
  }
  let proving = argv.includes('--updated') || pending();
  let timer = null;
  function prove() {
    proving = false;
    try {
      const release = own();
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, PROOF), JSON.stringify({ release }));
    } catch (e) { console.error('[update]', e.code || e.message); }
  }
  return {
    proving: () => proving,
    shown() { if (proving && !timer) { timer = setTimeout(prove, settleMs); timer.unref?.(); } }, // 캐릭터 화면이 다 뜬 때 부른다
    broken() { clearTimeout(timer); timer = null; } // 화면이 죽었다. 다시 뜬 때부터 새로 센다
  };
}
module.exports = { createProof, PROOF, PENDING, TAKEN };
