'use strict';
// 같은 기록 파일을 바꾸거나 덧붙이는 동안 공유 폴더에 잠금을 둔다.
const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

const STALE_MS = 60000;
const sameFile = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs;
const missing = (e) => { if (e.code !== 'ENOENT') throw e; };
const stat = (file) => fs.lstat(file).catch(missing);

async function lock(file, retry) {
  const until = Date.now() + STALE_MS + 5000;
  for (;;) {
    try { return await retry(() => fs.open(file, 'wx')); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    const seen = await retry(() => stat(file));
    if (!seen) continue;
    if (!seen.isFile()) throw new Error('기록 잠금 파일이 올바르지 않아.');
    if (Date.now() - seen.mtimeMs > STALE_MS) {
      await retry(async () => {
        const current = await stat(file);
        if (sameFile(seen, current) && seen.mtimeMs === current.mtimeMs) await fs.unlink(file).catch(missing);
      });
      continue;
    }
    if (Date.now() >= until) throw new Error('다른 PC가 기록을 쓰고 있어. 잠깐 뒤에 다시 해 줘.');
    await delay(30);
  }
}

async function withFileLock(file, retry, run) {
  const path = file + '.lock';
  const handle = await lock(path, retry);
  let renewal = Promise.resolve();
  const timer = setInterval(() => {
    renewal = renewal.then(() => {
      const now = new Date();
      return handle.utimes(now, now);
    }).catch(() => {}); // 잠깐 끊겼으면 다음 차례에 다시 해 본다.
  }, STALE_MS / 4);
  try {
    return await run();
  } finally {
    clearInterval(timer);
    await renewal;
    const held = await handle.stat().finally(() => handle.close());
    await retry(async () => {
      if (sameFile(held, await stat(path))) await fs.unlink(path).catch(missing);
    });
  }
}

module.exports = { withFileLock };
