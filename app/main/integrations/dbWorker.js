'use strict';
// 읽기 전용 SQLite 작업자. 파일 확인과 조회를 별도 줄에서 돌려, 끊긴 드라이브나 느린 조회가 앱을 멈추지 않게 한다.
const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { createRows } = require('./dbShape');

const EXT = /\.(?:db|sqlite|sqlite3)$/i;
// 링크를 따라간 진짜 위치로 확인한다. Z:처럼 연결해 둔 네트워크 드라이브는 진짜 위치가 \\서버로 나온다.
function openable(file, { realpath = fs.realpathSync.native, own = process.env.APPDATA ? path.join(process.env.APPDATA, 'CEmong') : '' } = {}) {
  let real;
  try { real = realpath(file); } catch { return { code: 'missing' }; }
  if (/^\\\\(?![?.]\\[a-z]:)/i.test(real)) return { code: 'network' };
  if (!fs.statSync(real).isFile()) return { code: 'folder' };
  if (!EXT.test(real)) return { code: 'ext' };
  let home = '';
  try { home = own && realpath(own); } catch { /* 아직 폴더가 없으면 볼 것이 없다 */ }
  const rel = home ? path.relative(home, real) : '..';
  return !rel.startsWith('..') && !path.isAbsolute(rel) ? { code: 'own' } : { real };
}

// 암호가 걸렸거나 DB가 아닌 파일은 오류 코드만 돌려주고, 우회하지 않는다.
function runJob(job) {
  let db;
  try {
    const { real, code } = openable(job.file);
    if (code) return { ok: false, code };
    db = new DatabaseSync(real, { readOnly: true });
    const query = db.prepare(job.probe ? 'SELECT count(*) FROM sqlite_master' : job.sql);
    query.setReadBigInts(true); // 시각이나 번호가 아주 큰 정수면 그냥 읽을 때 오류가 난다.
    const out = createRows({ limit: job.limit || 1, raw: job.raw });
    for (const row of query.iterate(job.args || {})) if (!out.add(row)) break;
    return { ok: true, ...out.result() };
  } catch (err) {
    return { ok: false, errcode: err.errcode, errstr: err.errstr, message: String(err.message || err) };
  } finally {
    try { if (db) db.close(); } catch { /* 닫기 실패는 무시한다 */ }
  }
}

if (parentPort) parentPort.postMessage(runJob(workerData));

module.exports = { runJob, openable };
