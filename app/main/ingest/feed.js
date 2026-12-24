'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { work } = require('./digest');
const { choose } = require('../features/speak');

const PRIVATE = '업무가 아닌 사적인 자료 같아서 담지 않았어. 급여·인사·건강·가족 일은 저장하지 않아.|업무가 아닌 사적인 자료 같아서 담지 않았어요. 급여·인사·건강·가족 일은 저장하지 않아요.';
const STOPPED = '파일 읽기를 멈췄어. 필요하면 다시 읽어 줘.';
// 이보다 크면 따로 돌린다. 그 자리에서 하면 화면이 50ms 넘게 멈추는 크기다. 문서(zip)는 풀면 열 배쯤 커진다.
const BIG = 160 * 1024;
const BIG_ZIP = 32 * 1024;
const BIG_TEXT = 150000;
const isBig = (file) => { try { return fs.statSync(file).size > (/\.(?:docx|xlsx|pptx)$/i.test(file) ? BIG_ZIP : BIG); } catch { return false; } };

// 따로 돌리는 동안에도 캐릭터와 창은 움직인다. 시작조차 못 하면 여기서 바로 한다.
function aside(job, signal) {
  return new Promise((resolve) => {
    let worker = null;
    let online = false;
    const finish = (result) => { signal?.removeEventListener('abort', stop); void worker?.terminate(); resolve(result); };
    const stop = () => finish({ error: STOPPED });
    const failed = () => finish(online ? { error: '자료가 너무 커서 읽다가 멈췄어. 더 작게 나눠서 넣어 줘.' } : work(job));
    try { worker = new Worker(path.join(__dirname, 'worker.js'), { workerData: job }); } catch { return failed(); }
    signal?.addEventListener('abort', stop, { once: true });
    worker.once('online', () => { online = true; });
    worker.once('message', finish);
    worker.once('error', failed);
  });
}

// 파일과 붙여넣기 모두 같은 길로 저장한다. 자료를 넣는 문은 여기 하나다(tests/rules.test.js가 지킨다).
function createFeeder({ store, bus, getConfig }) {
  function keep(made) {
    if (made.error) return { ok: false, error: made.error };
    if (made.private) { store.privacy?.refuse(); return { ok: false, private: true, error: choose(getConfig?.() || {}, PRIVATE) }; }
    const existing = store.feeds.list({ hash: made.feed.meta.hash, limit: 1 })[0];
    if (existing) return { ok: true, feed: existing, duplicate: true };
    store.privacy?.count?.(made.hits);
    const feed = store.feeds.add(made.feed);
    bus?.emit('data', { kind: 'feed' }); // 메일 폴더처럼 스스로 들어온 자료도 화면 목록에 바로 보인다
    return { ok: true, feed, duplicate: false, removed: made.hits.reduce((n, h) => n + h.count, 0) };
  }
  const run = (job, big, signal) => {
    const full = { ...job, privacy: store.privacy?.options() || {} };
    return big ? aside(full, signal).then(keep) : keep(work(full));
  };

  // 붙여넣은 본문이 없으면 빈 자료를 저장하지 않는다. 아주 큰 글만 약속(Promise)으로 답한다. 부르는 쪽은 늘 await한다.
  function addText({ text, title, source = '', kind = 'text', meta } = {}) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: '저장할 내용이 없어. 글을 붙여넣고 다시 넣어 줘.' };
    }
    const own = text.trim();
    return run({ input: { text: own, title: title || own.slice(0, 60), source, kind, meta } }, own.length > BIG_TEXT);
  }

  // 메일 연결에서 파일을 읽을 때는 선택한 폴더와 확인한 파일 정보를 함께 넘긴다.
  function addFile(filePath, { signal, expected, ...options } = {}) {
    if (signal?.aborted) return { ok: false, error: STOPPED };
    const same = expected && { dev: expected.dev, ino: expected.ino, size: expected.size, mtimeMs: expected.mtimeMs };
    return run({ file: filePath, read: { extensions: getConfig?.()?.mail?.extensions, ...options, expected: same } }, isBig(filePath), signal);
  }

  return { addText, addFile };
}

module.exports = { createFeeder };
