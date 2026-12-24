'use strict';
// 읽기 전용 SQLite 작업자. 메인 줄이 멈추지 않게 조회를 별도 줄에서 돌리고, 조회 뒤 바로 닫는다.
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

// 암호가 걸렸거나 DB가 아닌 파일은 오류 코드만 돌려주고, 우회하지 않는다.
function runJob(job) {
  let db;
  try {
    db = new DatabaseSync(job.file, { readOnly: true });
    const rows = db.prepare(job.probe ? 'SELECT 1' : job.sql).all(job.args || {});
    return { ok: true, rows };
  } catch (err) {
    return { ok: false, errcode: err.errcode, errstr: err.errstr, message: String(err.message || err) };
  } finally {
    try { if (db) db.close(); } catch { /* 닫기 실패는 무시한다 */ }
  }
}

if (parentPort) parentPort.postMessage(runJob(workerData));

module.exports = { runJob };
