'use strict';

const DAY_MS = 86_400_000;

// 현지 달력의 날짜를 일 번호로 옮겨 서머타임에도 하루를 정확히 센다.
function localDay(value) {
  if (!value) return NaN;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(value) / DAY_MS;
  }
  const date = new Date(value);
  const calendar = new Date(0);
  calendar.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  return calendar.getTime() / DAY_MS;
}

// 날짜 경계는 오늘을 포함하고 미래 값은 제외한다.
function inWindow(value, today, days) {
  const day = localDay(value);
  return day > today - days && day <= today;
}

// 기한과 업데이트 경과를 고객·이슈 화면과 보고서에서 동일하게 판단한다.
function attentionReasons(issue, today, staleDays) {
  const reasons = [];
  const due = localDay(issue.due);
  if (due < today) reasons.push('기한 지남');
  if (due === today) reasons.push('오늘 마감');
  if (issue.severity === 'high') reasons.push('높은 심각도');
  const stale = today - localDay(issue.updatedAt || issue.createdAt);
  if (stale >= staleDays) reasons.push(stale + '일째 업데이트 없음');
  if (!issue.nextAction?.trim()) reasons.push('다음 할 일 없음');
  return reasons;
}

// 같은 주에 열린 건과 닫힌 건을 현지 월요일 기준으로 센다.
function buildTrend(issues, today) {
  const weekday = new Date(today * DAY_MS).getUTCDay();
  const monday = today - (weekday + 6) % 7;
  return Array.from({ length: 6 }, (_, index) => {
    const start = monday - (5 - index) * 7;
    const end = Math.min(start + 6, today);
    const days = end - start + 1;
    return {
      week: new Date(start * DAY_MS).toISOString().slice(0, 10),
      opened: issues.filter((issue) => inWindow(issue.createdAt, end, days)).length,
      closed: issues.filter((issue) => inWindow(issue.closedAt, end, days)).length
    };
  });
}

// 고객을 지정하지 않은 이슈도 집계에서 찾을 수 있게 묶는다.
function customerName(issue) {
  return issue.customer || '미지정';
}

// 현황은 고객과 이슈 단위로만 집계한다.
function buildOverview(issues, { now = new Date(), staleDays = 5 } = {}) {
  const today = localDay(now);
  const customers = new Map();
  const attention = [];
  const counts = { open: 0, waiting: 0, closed: 0, attention: 0 };
  const closed = [];
  for (const issue of issues) {
    if (issue.status === 'closed') {
      if (issue.closedAt) closed.push(issue);
      continue;
    }
    counts[issue.status === 'waiting' ? 'waiting' : 'open'] += 1;
    const customer = customerName(issue);
    const row = customers.get(customer) || { customer, open: 0, waiting: 0, high: 0, oldestDays: 0 };
    row[issue.status === 'waiting' ? 'waiting' : 'open'] += 1;
    if (issue.severity === 'high') row.high += 1;
    const age = today - localDay(issue.createdAt);
    if (age > row.oldestDays) row.oldestDays = age;
    customers.set(customer, row);
    const reasons = attentionReasons(issue, today, staleDays);
    if (reasons.length) attention.push({ issue, reasons });
  }
  counts.closed = closed.filter((issue) => inWindow(issue.closedAt, today, 7)).length;
  counts.attention = attention.length;
  closed.sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
  return {
    counts,
    byCustomer: [...customers.values()].sort((a, b) => a.customer.localeCompare(b.customer, 'ko')),
    attention,
    recentClosed: closed.slice(0, 5),
    trend: buildTrend(issues, today)
  };
}

// 이슈의 문장이 마크다운 제목이나 링크로 해석되지 않게 한다.
function inline(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().replace(/[\\\x60*_{}\[\]<>#|&]/g, '\\$&');
}

// 고객별 이슈를 같은 순서로 나열해 그대로 보고할 수 있게 한다.
function buildWeeklyMarkdown(issues, { now = new Date(), days = 7, issueTerm = '이슈' } = {}) {
  const today = localDay(now);
  const period = Number.isSafeInteger(days) && days > 0 ? days : 7;
  const customers = new Map();
  for (const issue of issues) {
    const opened = inWindow(issue.createdAt, today, period);
    const resolved = issue.status === 'closed' && inWindow(issue.closedAt, today, period);
    const active = issue.status !== 'closed';
    if (!opened && !resolved && !active) continue;
    const customer = customerName(issue);
    const sections = customers.get(customer) || [[], [], [], []];
    const line = '- **' + inline(issue.title) + '**'
      + (issue.summary ? ' — ' + inline(issue.summary) : '');
    if (opened) sections[0].push(line);
    if (resolved) sections[1].push(line);
    if (active) {
      sections[2].push(line + (issue.status === 'waiting' ? ' (대기 중)' : ''));
      const reasons = attentionReasons(issue, today, 5);
      if (reasons.length) sections[3].push(line + ' (' + reasons.join(', ') + ')');
    }
    customers.set(customer, sections);
  }
  const label = inline(issueTerm);
  const subject = /[가-힣]$/.test(issueTerm) && (issueTerm.charCodeAt(issueTerm.length - 1) - 0xac00) % 28 ? '이' : '가';
  const lines = [`# 주간 ${label} 보고`, ''];
  if (!customers.size) lines.push(`보고할 ${label}${subject} 없습니다.`);
  const headings = [`이번 주 새 ${label}`, '해결', '진행 중', '확인 필요'];
  for (const customer of [...customers.keys()].sort((a, b) => a.localeCompare(b, 'ko'))) {
    lines.push('## ' + inline(customer), '');
    customers.get(customer).forEach((entries, index) => {
      lines.push('### ' + headings[index], '', ...(entries.length ? entries : [`해당 ${label}${subject} 없습니다.`]), '');
    });
  }
  return lines.join('\n').trimEnd() + '\n';
}

module.exports = { buildOverview, buildWeeklyMarkdown };
