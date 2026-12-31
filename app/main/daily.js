'use strict';
// 하루에 한 번이면 되는 일: 새 버전이 나왔는지 보기, 보존 기간이 지난 내 PC 자료 지우기.
const fs = require('node:fs');
const path = require('node:path');

const DAY = 86400000;
const num = (v) => String(v).split('.').map(Number).reduce((n, x) => n * 1000 + (x || 0), 0);

function createDaily({ store, getConfig, version, notify, quiet = () => false, release = async () => '', auto = () => false, onExpired = () => {}, now = () => new Date() }) {
  let timer = null;
  let told = ''; // 같은 버전을 하루에 여러 번 말하지 않는다
  // 새 버전 소식은 팀 폴더의 releases/latest.json이나, 팀 폴더 없이 쓰는 저장 서버(release)에서 본다
  async function checkUpdate() {
    if (auto()) return; // 스스로 받아 갈아입는다(update/)
    try {
      const { dir } = getConfig().team;
      const latest = JSON.parse(dir ? fs.readFileSync(path.join(dir, 'releases', 'latest.json'), 'utf8') : await release());
      const key = `${latest.version} ${now().toDateString()}`;
      if (num(latest.version) <= num(version) || told === key || quiet()) return;
      told = key;
      const note = String(latest.notes || '').trim().slice(0, dir ? 40 : 120);
      if (!dir) { notify({ event: 'greeting', text: `새 버전 ${latest.version} 나왔어! ${note || '받는 곳은 팀의 CE몽 담당에게 물어봐 줘.'}`, ttlMs: 30000 }); return; } // 서버가 준 주소는 열지 않고 글로만 보여 준다
      const guide = `새 버전 ${latest.version} 나왔어! 폴더의 install.cmd로 업데이트해 줘(문제 생기면 rollback.cmd로 되돌릴 수 있어).`;
      notify({ event: 'greeting', text: note ? `${guide} ${note}` : guide, ttlMs: 30000, actions: [{ id: 'open_update', label: '폴더 열기' }] });
    } catch { /* 배포 폴더가 없으면 조용히 넘어간다 */ }
  }
  function expire() {
    try {
      const n = store.expire(getConfig().app.keepDays);
      if (n) { console.log(`[retention] 보존 기간이 지난 자료 ${n}건을 지웠습니다.`); onExpired(n); }
      return n;
    } catch (error) { console.error('[retention]', error.message); return 0; }
  }
  const run = () => { checkUpdate(); expire(); };
  return { run, checkUpdate, expire, start(delay = 20000) { timer = setTimeout(() => { run(); timer = setInterval(run, DAY / 4); }, delay); }, stop() { clearTimeout(timer); clearInterval(timer); } };
}
module.exports = { createDaily };
