'use strict';

const { createHash } = require('node:crypto');
const { extractText } = require('./text');

// 파일과 붙여넣기 모두 같은 본문 중복 규칙으로 저장한다.
function createFeeder({ store, bus, getConfig }) {
  // 원본의 내용으로 중복을 확인하고 저장소에는 정제된 본문만 남긴다.
  function save({ text, title, source, kind, meta = {} }) {
    // 자동으로 가져온 것은 원본 번호까지 본다. "확인했습니다"처럼 본문이 같은 다른 메일을 하나로 여기지 않기 위해서다.
    const own = meta.sync && meta.externalId ? `${meta.sync}\n${meta.externalId}\n` : '';
    const hash = createHash('sha256').update(own + text).digest('hex');
    const existing = store.feeds.list({ hash, limit: 1 })[0];
    if (existing) return { ok: true, feed: existing, duplicate: true };
    const feed = store.feeds.add({ text, title, source, kind, meta: { ...meta, hash } });
    bus?.emit('data', { kind: 'feed' }); // 메일 폴더처럼 스스로 들어온 자료도 화면 목록에 바로 보인다
    return { ok: true, feed, duplicate: false };
  }

  // 붙여넣은 본문이 없으면 빈 자료를 저장하지 않는다.
  function addText({ text, title, source = '', kind = 'text', meta } = {}) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: '저장할 내용이 없어. 글을 붙여넣고 다시 넣어 줘.' };
    }
    const clean = text.trim();
    return save({ text: clean, title: title || clean.slice(0, 60), source, kind, meta });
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
