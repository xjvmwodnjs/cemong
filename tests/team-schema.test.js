'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeIssue } = require('../app/main/team/schema');

const author = { id: 'author-a', name: '작성자A' };
const now = new Date(2026, 11, 23, 9);
const base = { title: '문서 요청', summary: '고객A의 요청 사항입니다.' };

// 제한 길이와 기본값, 저장 허용 필드를 한 번에 확인한다.
test('공유 필드만 남기고 길이와 분류를 정리한다', () => {
  const result = normalizeIssue({
    ...base, title: '가'.repeat(81), summary: '나'.repeat(601), nextAction: '다'.repeat(201),
    category: '알 수 없음', severity: 'urgent', status: 'other', authorId: 'author-b',
    feedId: 'feed-a', raw: '원문', tags: [' 검토 ', 42],
    history: [{ at: now.toISOString(), text: '등록', raw: '원문' }]
  }, { author, now });
  assert.equal(result.ok, true);
  const { issue } = result;
  assert.match(issue.id, /^[a-f0-9-]{36}$/);
  assert.equal(issue.authorId, author.id);
  assert.equal(issue.authorName, author.name);
  assert.deepEqual([issue.title.length, issue.summary.length, issue.nextAction.length], [80, 600, 200]);
  assert.deepEqual([issue.category, issue.severity, issue.status, issue.closedAt], ['기타', 'mid', 'open', null]);
  assert.deepEqual(issue.tags, ['검토']);
  assert.deepEqual(issue.history, [{ at: now.toISOString(), text: '등록' }]);
  assert.equal('feedId' in issue || 'raw' in issue, false);
});

// 유효한 수기 날짜와 기존 생성 정보는 그대로 사용할 수 있어야 한다.
test('기존 ID와 시각, 팀 분류, 윤년 기한을 보존한다', () => {
  const createdAt = '2024-02-29T09:00:00+09:00';
  const result = normalizeIssue({
    ...base, id: 'A_1', createdAt, due: '2024-02-29', category: '검토', status: 'closed'
  }, { author, now, categories: ['검토'] });
  assert.equal(result.ok, true);
  assert.equal(result.issue.id, 'A_1');
  assert.equal(result.issue.createdAt, createdAt);
  assert.equal(result.issue.due, '2024-02-29');
  assert.equal(result.issue.category, '검토');
  assert.equal(result.issue.closedAt, now.toISOString());
});

// 각 위치의 식별자로 경로 문자나 빈 값을 넘길 수 없다.
test('이슈 및 작성자 ID와 필수값 오류를 반환한다', () => {
  for (const id of ['../a', 'a\\b', 'a/b', 'a\n', '가', '', 'a'.repeat(65), null, 12]) {
    assert.equal(normalizeIssue({ ...base, id }, { author, now }).ok, false);
    assert.equal(normalizeIssue(base, { author: { ...author, id }, now }).ok, false);
    assert.equal(normalizeIssue({ ...base, authorId: id }, { author, now }).ok, false);
  }
  const result = normalizeIssue({ title: ' ', due: '2026-02-29' }, { author, now });
  assert.equal(result.ok, false);
  assert.equal(result.issue.due, null);
  assert.equal(result.errors.length, 3);
});
