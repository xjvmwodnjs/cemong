'use strict';
// 저장 폴더가 공유 스토리지에 있으면 다른 컴퓨터의 서버도 같은 폴더를 열 수 있다. 둘이 함께 쓰면 줄이 섞이므로, 쓰는 동안 lease.json의 시각을 새로 적어 둔다.
// 모양과 규칙은 Flask판(server-flask/cemong_store/disk.py의 Lease)과 같다. 같은 컴퓨터의 Node판끼리는 index.js의 lock이 막는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { retry, swap } = require('./store');

const RENEW = 10000;
const LAST = 45000;

function createLease({ dir, now = Date.now }) {
  const file = path.join(dir, 'lease.json');
  const id = `node-${randomUUID()}`;
  let timer = null;
  let writing = Promise.resolve();
  const read = () => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return typeof v?.at === 'number' ? v : null; } catch { return null; } };
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
  // 이 폴더를 지금 쓰고 있는 다른 서버. 같은 컴퓨터에서 갑자기 꺼진 서버가 남긴 것은 치지 않는다
  function other() {
    const v = read();
    if (!v || v.id === id || now() / 1000 - v.at > LAST / 1000) return null;
    return v.host === os.hostname() && Array.isArray(v.pid) && v.pid.every((p) => Number.isInteger(p) && p > 0 && !alive(p)) ? null : v;
  }
  const write = () => swap(file, Buffer.from(JSON.stringify({ id, host: os.hostname(), pid: [process.pid], at: Math.round(now() / 100) / 10 })));
  return {
    other,
    async take(lost = () => {}) {
      const v = other();
      if (v) throw new Error(`다른 서버(${v.host})가 이 저장 폴더를 쓰고 있어요. 한 대만 켜야 해요. 방금 껐으면 1분 뒤에 다시 해요.`);
      await write();
      timer = setInterval(() => { writing = writing.then(async () => { if (!timer) return; const w = other(); if (w) lost(w); else await write(); }).catch(() => {}); }, RENEW); // 한 번 못 적어도 다음에 적는다
      timer.unref();
    },
    async release() { clearInterval(timer); timer = null; await writing; if (read()?.id === id) await retry(() => fs.promises.rm(file, { force: true })).catch(() => {}); }
  };
}
module.exports = { createLease, LAST };
