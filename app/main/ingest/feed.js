'use strict';

const { extractText } = require('./text');
const { clean } = require('../privacy/clean');
const { isPrivate, cleanMeta, fingerprint, sourceName } = require('../privacy/intake');

const { choose } = require('../features/speak');
const PRIVATE = '업무가 아닌 사적인 자료 같아서 담지 않았어. 급여·인사·건강·가족 일은 저장하지 않아.|업무가 아닌 사적인 자료 같아서 담지 않았어요. 급여·인사·건강·가족 일은 저장하지 않아요.';

// 파일과 붙여넣기 모두 같은 길로 저장한다. 자료를 넣는 문은 여기 하나다(tests/rules.test.js가 지킨다).
function createFeeder({ store, bus, getConfig }) {
  /* 순서: 사적인 자료면 안 받는다 → 메일 머리글의 이름을 배운다 → 개인정보를 뺀다 → 글자만 남겨 저장한다.
     원본 파일, 첨부, 받는 사람, 메일 주소, 파일이 있던 자리는 남기지 않는다. */
  function save({ text, title, source, kind, meta = {} }) {
    if (isPrivate({ title, text })) { store.privacy?.refuse(); return { ok: false, private: true, error: choose(getConfig?.() || {}, PRIVATE) }; }
    const options = { ...(store.privacy?.options() || {}), own: [] };
    const known = clean([meta.from, meta.to, meta.cc].filter(Boolean).join('\n'), { ...options, label: true }).names;
    // 제목과 본문을 함께 봐야 같은 사람이 같은 표시([이름A])가 된다.
    const head = String(title).replace(/\s*[\r\n]+\s*/g, ' ');
    const both = clean(`${head}\n${text}`, { ...options, known });
    const cut = both.text.indexOf('\n');
    const body = both.text.slice(cut + 1).trim();
    const about = cleanMeta(meta, { name: options.me, options });
    // 자동으로 가져온 것은 원본 번호까지 본다. "확인했습니다"처럼 본문이 같은 다른 메일을 하나로 여기지 않기 위해서다.
    const hash = fingerprint(about, body, both.text.slice(0, cut));
    const existing = store.feeds.list({ hash, limit: 1 })[0];
    if (existing) return { ok: true, feed: existing, duplicate: true };
    store.privacy?.count?.(both.hits);
    const feed = store.feeds.add({ text: body, title: both.text.slice(0, cut), source: clean(sourceName(source), options).text, kind, meta: { ...about, hash } });
    bus?.emit('data', { kind: 'feed' }); // 메일 폴더처럼 스스로 들어온 자료도 화면 목록에 바로 보인다
    return { ok: true, feed, duplicate: false, removed: both.hits.reduce((n, h) => n + h.count, 0) };
  }

  // 붙여넣은 본문이 없으면 빈 자료를 저장하지 않는다.
  function addText({ text, title, source = '', kind = 'text', meta } = {}) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: '저장할 내용이 없어. 글을 붙여넣고 다시 넣어 줘.' };
    }
    const own = text.trim();
    return save({ text: own, title: title || own.slice(0, 60), source, kind, meta });
  }

  // 메일 연결에서 파일을 읽을 때는 선택한 폴더와 확인한 파일 정보를 함께 넘긴다.
  function addFile(filePath, options = {}) {
    const result = extractText(filePath, { extensions: getConfig?.()?.mail?.extensions, ...options });
    if (!result.ok) return { ok: false, error: result.error };
    if (options.signal?.aborted) return { ok: false, error: '파일 읽기를 멈췄어. 필요하면 다시 읽어 줘.' };
    return save({ ...result, text: result.text.trim(), source: filePath });
  }

  return { addText, addFile };
}

module.exports = { createFeeder };
