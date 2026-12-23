'use strict';

const { randomUUID } = require('node:crypto');

const DEFAULT_CATEGORIES = Object.freeze(['기술문의', '일정', '품질', '요청', '기타']);
const SEVERITIES = ['high', 'mid', 'low'];
const STATUSES = ['open', 'waiting', 'closed'];

// 식별자는 파일과 폴더 이름에 그대로 쓴다.
function isValidId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}(?![\s\S])/.test(value);
}

// 업무 날짜는 시간대 변환 없이 유효한 달력 날짜인지 확인한다.
function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?![\s\S])/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

// 시간대가 명시된 시각만 보존해 다른 PC에서도 같은 시각으로 읽게 한다.
function isTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})(?![\s\S])/.test(value)
    && isValidDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

// 공유 필드에는 문자열만 남기고 화면의 글자 수 제한을 적용한다.
function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (limit === undefined || trimmed.length <= limit) return trimmed;
  return trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}

// 저장할 필드만 골라 원문이나 첨부 정보가 넘어가지 않게 한다.
// 팀 분류표에 '기타'가 없으면 표의 마지막 분류를 쓴다. 표에 없는 분류가 저장되지 않게 한다.
function fallbackCategory(categories) {
  return !Array.isArray(categories) || !categories.length || categories.includes('기타') ? '기타' : categories[categories.length - 1];
}

function normalizeIssue(input, { author, now = new Date(), categories = DEFAULT_CATEGORIES } = {}) {
  input = input || {};
  const errors = [];
  const id = Object.hasOwn(input, 'id') ? input.id : randomUUID();
  const date = now.toISOString();
  const title = cleanText(input.title, 80);
  const summary = cleanText(input.summary, 600);
  const status = STATUSES.includes(input.status) ? input.status : 'open';
  if (!isValidId(id)) errors.push('이슈 ID가 올바르지 않아. 새 이슈로 다시 만들어 줘.');
  if (!isValidId(author?.id)) errors.push('작성자 ID가 올바르지 않아. 사용자 설정을 확인해 줘.');
  if (Object.hasOwn(input, 'authorId') && !isValidId(input.authorId)) {
    errors.push('이슈의 작성자 ID가 올바르지 않아. 이슈를 다시 골라 줘.');
  }
  if (!title) errors.push('제목이 비어 있어. 이슈 제목을 적어 줘.');
  if (!summary) errors.push('요약이 비어 있어. 상황을 짧게 적어 줘.');
  if (input.due != null && input.due !== '' && !isValidDate(input.due)) {
    errors.push('기한 날짜가 올바르지 않아. 날짜를 다시 골라 줘.');
  }
  if (input.createdAt != null && !isTimestamp(input.createdAt)) {
    errors.push('만든 날짜가 올바르지 않아. 이슈를 다시 골라 줘.');
  }
  const issue = {
    schema: 1,
    id,
    authorId: author?.id,
    authorName: cleanText(author?.name),
    customer: cleanText(input.customer, 60),
    project: cleanText(input.project, 60),
    category: typeof input.category === 'string' && Array.isArray(categories)
      && categories.includes(input.category) ? input.category : fallbackCategory(categories),
    severity: SEVERITIES.includes(input.severity) ? input.severity : 'mid',
    status,
    title,
    summary,
    nextAction: cleanText(input.nextAction, 200),
    due: isValidDate(input.due) ? input.due : null,
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 10).map((tag) => cleanText(tag, 30)).filter(Boolean) : [],
    history: Array.isArray(input.history) ? input.history
      .filter((entry) => isTimestamp(entry?.at) && cleanText(entry.text))
      .slice(-50).map(({ at, text }) => ({ at, text: cleanText(text, 200) })) : [],
    createdAt: isTimestamp(input.createdAt) ? input.createdAt : date,
    updatedAt: isTimestamp(input.updatedAt) ? input.updatedAt : date,
    closedAt: status === 'closed' ? (isTimestamp(input.closedAt) ? input.closedAt : date) : null
  };
  return { ok: errors.length === 0, issue, errors };
}

module.exports = { normalizeIssue, isValidId, isValidDate, isTimestamp, DEFAULT_CATEGORIES };
