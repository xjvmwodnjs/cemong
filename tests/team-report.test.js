'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOverview, buildWeeklyMarkdown } = require('../app/main/team/report');

const now = new Date(2026, 11, 23, 0, 15);

// UTC 자정과 어긋날 수 있는 시각으로 날짜 경계를 확인한다.
function time(day) {
  return new Date(2026, 11, day, 23, 50).toISOString();
}

const base = {
  customer: '고객A', status: 'open', severity: 'mid', title: '응답 확인',
  summary: '응답을 확인하고 있습니다.', nextAction: '회신 확인', createdAt: time(16), updatedAt: time(18)
};
const open = { ...base, severity: 'high', due: '2026-12-22', nextAction: '' };
const waiting = { ...base, status: 'waiting', due: '2026-12-23', updatedAt: time(22) };
const closed = { ...base, customer: '고객B', title: '점검 완료', status: 'closed', createdAt: time(22), closedAt: time(23) };
const oldClosed = { ...base, status: 'closed', closedAt: time(16) };

// 주의 항목, 고객 집계, 7일 경계와 월요일 추이를 검사한다.
test('현황은 로컬 날짜와 고객 기준으로 집계한다', () => {
  const result = buildOverview([open, waiting, closed, oldClosed], { now });
  assert.deepEqual(result.counts, { open: 1, waiting: 1, closed: 1, attention: 2 });
  assert.deepEqual(result.byCustomer, [{ customer: '고객A', open: 1, waiting: 1, high: 1, oldestDays: 7 }]);
  assert.deepEqual(result.recentClosed, [closed, oldClosed]);
  assert.deepEqual(result.attention, [
    { issue: open, reasons: ['기한 지남', '높은 심각도', '5일째 업데이트 없음', '다음 할 일 없음'] },
    { issue: waiting, reasons: ['오늘 마감'] }
  ]);
  assert.equal(result.trend.length, 6);
  assert.deepEqual(result.trend.at(-1), { week: '2026-12-21', opened: 1, closed: 1 });
  assert.deepEqual(result.trend.at(-2), { week: '2026-12-14', opened: 3, closed: 1 });
});

// 각 고객 아래 네 섹션과 빈 보고서 문구가 나타나야 한다.
test('주간 보고는 고객별이며 기간 밖 해결과 작성자별 집계를 넣지 않는다', () => {
  const markdown = buildWeeklyMarkdown([open, waiting, { ...closed, authorName: '작성자A' }, oldClosed], { now, days: 2 });
  assert.match(markdown, /## 고객A[\s\S]+## 고객B/);
  for (const title of ['이번 주 새 이슈', '해결', '진행 중', '확인 필요']) {
    assert.equal(markdown.split('### ' + title).length - 1, 2);
  }
  assert.match(markdown, /### 이번 주 새 이슈\n\n- \*\*점검 완료\*\*/);
  assert.match(markdown, /### 해결\n\n- \*\*점검 완료\*\*/);
  assert.match(markdown, /해당 이슈가 없습니다/);
  assert.doesNotMatch(markdown, /작성자A/);
  assert.match(buildWeeklyMarkdown([oldClosed], { now }), /보고할 이슈가 없습니다/);
});
