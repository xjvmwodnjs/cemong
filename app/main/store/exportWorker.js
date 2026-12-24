'use strict';
// 내 자료 전체를 JSON 파일로 적는 작업자. 다 적은 뒤에 이름을 바꿔서, 도중에 꺼져도 반쪽 파일이 남의 눈에 온전해 보이지 않는다.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { parentPort, workerData } = require('node:worker_threads');
const { readOnce } = require('./backup');
const { dump } = require('./dump');

function run({ filePath, to }) {
  const temp = `${to}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(readOnce(filePath, dump), null, 2), 'utf8');
    fs.renameSync(temp, to);
    return { ok: true, path: to };
  } catch (e) {
    try { fs.rmSync(temp, { force: true }); } catch { /* 다음에 다시 만든다 */ }
    return { ok: false, error: e.message };
  }
}
parentPort.postMessage(run(workerData));
