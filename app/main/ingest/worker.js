'use strict';
// 큰 파일을 풀고 거르는 일을 화면과 따로 돌린다. 하는 일은 digest.js 그대로다.
const { parentPort, workerData } = require('node:worker_threads');
const { work } = require('./digest');
const made = work(workerData);
// 그림은 그 조각만 베껴 넘긴다. 그대로 넘기면 파일 전체가 그림 수만큼 복사된다.
for (const one of made.looks || []) one.bytes = new Uint8Array(one.bytes);
parentPort.postMessage(made, (made.looks || []).map((one) => one.bytes.buffer));
