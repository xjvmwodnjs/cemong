'use strict';
// 시험이 쓴 임시 폴더 치우기. 치우기가 늦는 것(백신이나 막 끝난 프로그램이 폴더를 잠깐 쥐고 있음)은 고장이 아니다. 시험이 실패하면 새 틀 넣기가 되돌아간다
const fs = require('node:fs');
const tidy = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }).catch(() => {});
module.exports = { tidy };
