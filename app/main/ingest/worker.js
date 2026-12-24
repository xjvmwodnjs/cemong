'use strict';
// 큰 파일을 풀고 거르는 일을 화면과 따로 돌린다. 하는 일은 digest.js 그대로다.
const { parentPort, workerData } = require('node:worker_threads');
const { work } = require('./digest');
parentPort.postMessage(work(workerData));
