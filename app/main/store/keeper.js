'use strict';
// 자료 파일 지킴이. 켤 때마다 자료 전체를 훑지 않도록, 잘 닫은 파일에는 확인 표를 남기고 전체 확인과 백업은 뒤에서 한다.
// 확인 표는 크기와 고친 시각이 그대로이고 덜 옮긴 기록(-wal)이 없을 때만 믿는다. 하나라도 다르면 켤 때 전체를 훑는다.
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { backupPathFor, cleanTemps } = require('./backup');

const DAY = 86400000;
const TRUST_DAYS = 14; // 뒤에서 하는 전체 확인이 이만큼 밀렸으면 켤 때 훑는다
const sealFile = (filePath) => `${filePath}.checked`;

function look(filePath) {
  const { size, mtimeMs } = fs.statSync(filePath);
  let left = 0;
  try { left = fs.statSync(`${filePath}-wal`).size; } catch { /* 없으면 다 옮긴 것이다 */ }
  return { size, mtimeMs, left };
}
function readSeal(filePath) {
  try {
    const v = JSON.parse(fs.readFileSync(sealFile(filePath), 'utf8'));
    return v && Number.isFinite(v.size) && Number.isFinite(v.mtimeMs) && Number.isFinite(v.checkedAt) ? v : null;
  } catch { return null; }
}
function dropSeal(filePath) { try { fs.rmSync(sealFile(filePath), { force: true }); } catch { /* 못 지워도 크기와 시각이 다르면 믿지 않는다 */ } }

// 지난번에 확인하고 닫은 그대로면 마지막으로 전체를 훑은 시각을, 아니면 0을 준다.
function trusted(filePath, at) {
  const seal = readSeal(filePath);
  if (!seal) return 0;
  try {
    const now = look(filePath);
    const age = at - seal.checkedAt;
    return !now.left && now.size === seal.size && now.mtimeMs === seal.mtimeMs && age >= 0 && age < TRUST_DAYS * DAY ? seal.checkedAt : 0;
  } catch { return 0; }
}

// checkedAt: 이번에 열 때 믿은(또는 새로 한) 전체 확인의 시각. onBroken은 뒤에서 하던 확인이 손상을 찾았을 때 한 번 부른다.
function createKeeper({ filePath, backupDir, store, checkedAt, now = () => new Date(), keep = 3, busyTimeoutMs = 5000, log, onBroken = () => {} }) {
  let checked = checkedAt;
  let sealedAt = -1; // 표를 남긴 때까지의 바뀐 수
  let broken = false;
  let closed = false;
  let job = null;
  let timers = [];

  function write() {
    if (broken) return false;
    try {
      const { size, mtimeMs, left } = look(filePath);
      if (left) return false;
      fs.writeFileSync(sealFile(filePath), JSON.stringify({ size, mtimeMs, checkedAt: checked }));
      return true;
    } catch { return false; }
  }
  // 밀린 기록을 본 파일로 옮기고 표를 남긴다. 창이 갑자기 꺼져도(윈도우 종료) 다음에 빨리 켜진다.
  function seal() {
    if (closed || broken) return false;
    const changes = store.changes();
    if (changes === sealedAt) return true;
    if (!store.settle() || !write()) return false;
    sealedAt = changes;
    return true;
  }

  // 자료 전체 확인과 오늘 백업을 다른 줄에서 한다. 같은 날 이미 했으면 아무것도 하지 않는다.
  function tidy({ force = false } = {}) {
    if (job) return job.done;
    if (closed || broken) return Promise.resolve({ ok: false, skipped: true });
    if (!force && fs.existsSync(backupPathFor(filePath, backupDir, now())) && now().getTime() - checked < DAY) return Promise.resolve({ ok: true, skipped: true });
    const started = now().getTime();
    const worker = new Worker(path.join(__dirname, 'backupWorker.js'), { workerData: { filePath, backupDir, keep, busyTimeoutMs, force, at: started } });
    worker.unref();
    const done = new Promise((resolve) => {
      worker.once('message', resolve);
      worker.once('error', (e) => resolve({ ok: false, error: e.message }));
      worker.once('exit', () => resolve({ ok: false, stopped: true }));
    }).then((r) => {
      job = null;
      if (r.checked) { checked = started; sealedAt = -1; }
      if (r.corrupt && !broken) {
        broken = true; dropSeal(filePath); // 다음에 켤 때 전체를 훑고 복구한다
        log?.error?.('[store]', '뒤에서 확인하다가 자료 파일의 손상을 찾았습니다.', r.error);
        onBroken();
      } else if (!r.ok && !r.stopped) log?.warn?.('[store:backup]', r.error);
      return r;
    });
    job = { worker, done };
    return done;
  }
  // 하던 일을 멈추고 만들다 만 백업을 치운다. 자료를 모두 지울 때와 끌 때 쓴다.
  async function stop() {
    const running = job;
    if (!running) return;
    await running.worker.terminate();
    await running.done;
    cleanTemps(backupDir, path.basename(filePath, path.extname(filePath)), path.extname(filePath) || '.db');
  }

  return {
    seal, tidy, stop,
    // 켠 직후에는 화면이 먼저다. 20초 뒤에 한 번, 그 뒤로 6시간마다 본다. 표는 바뀐 것이 있을 때만 1분에 한 번 남긴다.
    start() {
      timers = [setTimeout(tidy, 20000), setInterval(tidy, 6 * 3600000), setInterval(seal, 60000)];
      for (const t of timers) t.unref?.();
    },
    // 저장소를 닫은 바로 뒤에 부른다.
    closed() {
      if (closed) return;
      closed = true;
      for (const t of timers) { clearTimeout(t); clearInterval(t); }
      write();
    }
  };
}

module.exports = { createKeeper, trusted, dropSeal, sealFile, TRUST_DAYS };
