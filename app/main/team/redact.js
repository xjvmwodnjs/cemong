'use strict';
// 팀에 나갈 글을 가린다. 찾는 규칙은 내 PC에 저장할 때와 같은 표(privacy/rules.js)이고, 여기서는 사내 주소와 팀 정책의 추가 모양까지 본다.
const { clean } = require('../privacy/clean');
const { isPrivate } = require('../privacy/intake');

// me: 올리는 사람의 이름. 내 PC에서는 [나]로 적지만, 남이 읽는 글에서는 누구인지 헷갈리므로 [작성자]로 적는다.
function redact(value, { extraPatterns = [], own = [], me = '' } = {}) {
  const { text, hits } = clean(value, { team: true, own, me, patterns: Array.isArray(extraPatterns) ? extraPatterns : [] });
  return { text: text.replace(/\[나\]/g, '[작성자]'), hits };
}

// 경로 식별자와 날짜는 유지하고 공유되는 자유 입력만 가린다.
function redactIssue(issue, options) {
  const result = { ...issue };
  const counts = new Map();
  const mask = (value) => {
    if (typeof value !== 'string') return value;
    const { text, hits } = redact(value, options);
    for (const { type, count } of hits) counts.set(type, (counts.get(type) || 0) + count);
    return text;
  };
  for (const field of ['title', 'summary', 'nextAction', 'customer', 'project', 'authorName', 'category']) {
    if (Object.hasOwn(result, field)) result[field] = mask(result[field]);
  }
  if (Array.isArray(result.tags)) result.tags = result.tags.map(mask);
  if (Array.isArray(result.history)) {
    result.history = result.history.map((entry) => (
      entry && typeof entry === 'object' ? { ...entry, text: mask(entry.text) } : entry
    ));
  }
  return { issue: result, hits: Array.from(counts, ([type, count]) => ({ type, count })) };
}

// 급여·인사·건강 같은 사적인 내용은 가려서 올리는 것이 아니라 아예 올리지 않는다.
const PRIVATE = '업무가 아닌 사적인 내용(급여·인사·건강·가족 일) 같아서 팀 폴더에 올릴 수 없어.';
const privateError = (title, text) => (isPrivate({ title: String(title ?? ''), text: String(text ?? '') }) ? PRIVATE : '');
module.exports = { redact, redactIssue, privateError };
