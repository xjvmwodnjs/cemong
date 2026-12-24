'use strict';
// 자료 파일을 처음부터 끝까지 확인하고 오늘 백업을 만드는 작업자. 자료가 많아도 화면이 멈추지 않게 다른 줄에서 돈다.
const { parentPort, workerData } = require('node:worker_threads');
const { verifyDatabase, isCorruptionError, backupDatabase } = require('./backup');

function run({ filePath, backupDir, keep, busyTimeoutMs, force, at }) {
  try { verifyDatabase(filePath, { busyTimeoutMs, requireInitialized: true }); } catch (e) { return { ok: false, corrupt: isCorruptionError(e), error: e.message }; }
  return { ...backupDatabase(filePath, { backupDir, keep, busyTimeoutMs, force, now: () => new Date(at) }), checked: true };
}

parentPort.postMessage(run(workerData));
