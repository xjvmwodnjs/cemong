'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { work } = require('./digest');
const { weave } = require('./eyes');
const { isPicture } = require('./text');
const { choose } = require('../features/speak');
const { STILL } = require('./sealed');

const PRIVATE = '업무가 아닌 사적인 자료 같아서 담지 않았어. 급여·인사·건강·가족 일은 저장하지 않아.|업무가 아닌 사적인 자료 같아서 담지 않았어요. 급여·인사·건강·가족 일은 저장하지 않아요.';
const STOPPED = '파일 읽기를 멈췄어. 필요하면 다시 읽어 줘.';
const NO_EYES = '그림에서 읽을 글자를 못 찾았어. 사내 이미지 모델을 연결하면 그림 내용도 볼 수 있어.|그림에서 읽을 글자를 못 찾았어요. 사내 이미지 모델을 연결하면 그림 내용도 볼 수 있어요.';
// 이보다 크면 따로 돌린다. 그 자리에서 하면 화면이 50ms 넘게 멈추는 크기다. 글자만 든 파일이 아니면 풀 때 몇 배로 커진다.
const BIG = 160 * 1024;
const BIG_ZIP = 32 * 1024;
const BIG_TEXT = 150000;
const MOST_PICTURE = 30 * 1024 * 1024;
const isBig = (file) => { try { return fs.statSync(file).size > (/\.(?:docx?|docm|xlsx?|xlsm|pptx?|pptm|hwpx?|pdf|od[tsp]|vsdx|epub|zip|t?gz|xlsb|rtf|msg|7z|rar|bz2|xz|zst|cab|iso|db|sqlite3?|one|mpp|pub|accdb|mdb|stdf?|gds|dwg)$/i.test(file) ? BIG_ZIP : BIG); } catch { return false; } };

// 따로 돌리는 동안에도 캐릭터와 창은 움직인다. 시작조차 못 하면 여기서 바로 한다.
function aside(job, signal) {
  return new Promise((resolve) => {
    let worker = null;
    let online = false; let ended = false;
    const finish = (result) => { ended = true; signal?.removeEventListener('abort', stop); void worker?.terminate(); resolve(result); };
    const stop = () => finish({ error: STOPPED });
    const failed = () => finish(online ? { error: '자료가 너무 커서 읽다가 멈췄어. 더 작게 나눠서 넣어 줘.' } : work(job));
    try { worker = new Worker(path.join(__dirname, 'worker.js'), { workerData: job }); } catch { return failed(); }
    signal?.addEventListener('abort', stop, { once: true });
    worker.once('online', () => { online = true; });
    worker.once('message', finish);
    worker.once('error', failed);
    worker.once('exit', () => { if (!ended) failed(); }); // 말없이 죽어도 기다리게 두지 않는다
  });
}

// 문서 보안이 걸려 못 읽은 파일을 회사에서 되는 길(sealed.js)로 열어 다시 한다. again: 받은 것으로 다시 읽는 일(plain이면 글만 뽑아 준 것). 먹이기와 맡은 폴더의 읽기가 함께 쓴다.
async function unseal({ made, file, open, signal, again }) {
  if (!open || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return made;
  const got = await open(file, { signal });
  if (!got.ok) return { error: made.unsure ? made.error : got.error };
  const next = await again(got.bytes, got.plain === true);
  return next.sealed && next.error ? { error: made.unsure ? made.error : STILL } : next;
}

// 파일과 붙여넣기 모두 같은 길로 저장한다. 자료를 넣는 문은 여기 하나다(tests/rules.test.js가 지킨다).
// eyes: 그림을 읽는 눈(eyes.js). 없으면 그림은 건너뛰고 글만 담는다. openSealed: 문서 보안이 걸린 파일을 여는 길(sealed.js)
function createFeeder({ store, bus, getConfig, eyes, openSealed }) {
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
    const end = (made) => (made.looks ? look(made, signal) : keep(made));
    const next = (made) => (made.sealed && made.error && !job.read?.root ? unseal({ made, file: job.file, open: openSealed, signal, again: (bytes, plain) => aside({ ...full, bytes, plain }, signal) }).then(end, () => ({ ok: false, error: STOPPED })) : end(made));
    return big ? aside(full, signal).then(next) : next(work(full));
  };
  // 글자가 그림 속에 있는 자료. 그림을 읽어 글로 이은 뒤 똑같은 문을 지난다. 그림 자체는 담지 않는다.
  async function look({ looks, raw }, signal) {
    const words = (pair) => choose(getConfig?.() || {}, pair);
    const own = raw.text.replace(/\u0001\d+\u0001|\[\d+쪽\]|\[읽지 못한 것\][\s\S]*$/g, '').trim(); // 그림 말고 글로 읽은 것
    let seen;
    try { seen = eyes ? await eyes.read({ looks, more: Boolean(own), title: raw.title, options: store.privacy?.options() || {}, signal }) : { parts: [], notes: ['그림은 읽지 않음'] }; } catch (e) {
      if (signal?.aborted || e.name === 'AbortError') return { ok: false, error: STOPPED };
      seen = { parts: [], notes: ['그림은 읽지 못함'] };
    }
    if (seen.private) return keep({ private: true });
    const text = weave(raw.text, seen).trim();
    if (!seen.parts.some((p) => p.text || p.about) && !own) return { ok: false, error: seen.error || words(seen.notes.some((n) => n.startsWith('사적인')) ? PRIVATE : NO_EYES) };
    const saved = await run({ input: { ...raw, text } }, text.length > BIG_TEXT, signal);
    return saved.ok ? { ...saved, looked: { read: seen.parts.length, shown: seen.shown || 0, ...(seen.modelError ? { modelError: seen.modelError } : {}) } } : saved;
  }

  // 붙여넣은 본문이 없으면 빈 자료를 저장하지 않는다. 아주 큰 글만 약속(Promise)으로 답한다. 부르는 쪽은 늘 await한다.
  function addText({ text, title, source = '', kind = 'text', meta } = {}) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: '저장할 내용이 없어. 글을 붙여넣고 다시 넣어 줘.' };
    }
    const own = text.trim();
    return run({ input: { text: own, title: title || own.slice(0, 60), source, kind, meta } }, own.length > BIG_TEXT);
  }

  // 캡처해서 붙여넣은 그림처럼 파일이 아닌 그림. 저장하지 않고 읽기만 한다.
  function addPicture({ bytes, title }, { signal } = {}) {
    const b = Buffer.from(bytes || []);
    if (!isPicture(b) || b.length > MOST_PICTURE) return { ok: false, error: '그림이 아니거나 너무 커서 못 읽어. PNG나 JPG 파일로 넣어 줘.' };
    return look({ looks: [{ kind: 'picture', name: title, bytes: b }], raw: { title, kind: 'file', meta: {}, text: '', source: title } }, signal);
  }

  // 메일 연결에서 파일을 읽을 때는 선택한 폴더와 확인한 파일 정보를 함께 넘긴다.
  function addFile(filePath, { signal, expected, ...options } = {}) {
    if (signal?.aborted) return { ok: false, error: STOPPED };
    const same = expected && { dev: expected.dev, ino: expected.ino, size: expected.size, mtimeMs: expected.mtimeMs };
    return run({ file: filePath, read: { extensions: getConfig?.()?.mail?.extensions, ...options, expected: same } }, isBig(filePath), signal);
  }

  return { addText, addFile, addPicture };
}

module.exports = { createFeeder, aside, unseal };
