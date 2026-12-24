'use strict';
// 읽기 전용 SQLite 작업자. 메인 줄이 멈추지 않게 조회를 별도 줄에서 돌리고, 조회 뒤 바로 닫는다.
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

// 암호가 걸렸거나 DB가 아닌 파일은 오류 코드만 돌려주고, 우회하지 않는다.
function runJob(job) {
  let db;
  try {
    db = new DatabaseSync(job.file, { readOnly: true });
    const query = db.prepare(job.probe ? 'SELECT count(*) FROM sqlite_master' : job.sql);
    query.setReadBigInts(true); // 시각이나 번호가 아주 큰 정수면 그냥 읽을 때 오류가 난다.
    const rows = [];
    for (const row of query.iterate(job.args || {})) if (rows.push(row) >= (job.limit || 1)) break;
    return { ok: true, rows };
  } catch (err) {
    return { ok: false, errcode: err.errcode, errstr: err.errstr, message: String(err.message || err) };
  } finally {
    try { if (db) db.close(); } catch { /* 닫기 실패는 무시한다 */ }
  }
}

if (parentPort) parentPort.postMessage(runJob(workerData));

module.exports = { runJob };
