'use strict';
// 내 자료 전체를 한 덩어리로. 파일로 내보낼 때는 exportWorker.js가 다른 줄에서 읽고 적어서, 자료가 많아도 캐릭터와 창이 멈추지 않는다.
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { KEY: PRIVACY_KEY } = require('./guard');

const open = (field) => (row) => ({ ...row, [field]: JSON.parse(row[field]) });
// 예전 분류 'user'는 사실(fact) 기억이다.
const unpackMemory = (row) => (row ? { ...row, kind: row.category === 'user' ? 'fact' : row.category } : undefined);

// 부르는 쪽이 한 묶음(BEGIN) 안에서 불러야 같은 시점의 모습이 된다.
function dump(db) {
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  return {
    feeds: all('SELECT * FROM feeds ORDER BY createdAt DESC, rowid DESC').map(open('meta')),
    todos: all('SELECT * FROM todos ORDER BY createdAt DESC, rowid DESC').map((row) => ({ ...row })),
    memories: all('SELECT * FROM memories ORDER BY updatedAt DESC, createdAt DESC, rowid DESC').map(unpackMemory),
    chat: all('SELECT * FROM chat ORDER BY createdAt DESC, rowid DESC').reverse().map(open('extra')),
    kv: Object.fromEntries(all('SELECT * FROM kv WHERE key != ?', PRIVACY_KEY).map(({ key, value }) => [key, JSON.parse(value)]))
  };
}

function dumpTo(filePath, to) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'exportWorker.js'), { workerData: { filePath, to } });
    worker.once('message', (r) => (r.ok ? resolve(r) : reject(new Error(r.error))));
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('내보내다가 멈췄어. 다시 해 줘.')));
  });
}
module.exports = { dump, dumpTo, unpackMemory };
