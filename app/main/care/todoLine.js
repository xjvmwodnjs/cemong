'use strict';
// 한 줄로 적은 할 일("금요일까지 고객A 회신")에서 날짜와 고객을 읽는다. AI를 부르지 않는다.
// 넘겨짚지 않는다: 날짜는 "~까지"이거나 줄의 맨 앞·맨 뒤에 있을 때만 읽는다. "회의 3일 연기"의 3일은 날짜가 아니다.
const { dayPattern, dateTimePattern, parseAt, shiftDay, midnight, dateLabel, timeLabel } = require('../agent/instant/dates');

const WEEKDAY = String.raw`(?:이번\s*주\s*)[일월화수목금토]요일`;
const SPAN = String.raw`(?:(?:이번|다음)\s*주(?:\s*말)?|주말|(?:이번\s*|이\s*|다음\s*)?(?:달|월)\s*말|연말)`; // 하루를 콕 집지 않은 말. "이번 주까지", "다음 주 안에"처럼 끝이 분명할 때만 읽는다
const SLASH = String.raw`(?:\d{1,2}\/\d{1,2}(?:\s*\([일월화수목금토]\))?|(?:\d{1,2}월\s*)?\d{1,2}일\s*\([일월화수목금토]\))`; // 1/5(화), 1월 5일(화), 5일(화)
const CLOCK = String.raw`(?:\s*(?:정오|(?:(?:오전|오후|아침|저녁)\s*)?\d{1,2}시(?:\s*(?:반|\d{1,2}분))?))?`;
const ISO = String.raw`20\d\d(?:-\d{1,2}-\d{1,2}|\.\s?\d{1,2}\.\s?\d{1,2}\.?|\/\d{1,2}\/\d{1,2}|년\s*\d{1,2}월\s*\d{1,2}일)(?:\s*\([일월화수목금토]\))?`; // 해까지 적은 날
const WHEN = `(?:${ISO}${CLOCK}|${WEEKDAY}${CLOCK}|${SLASH}${CLOCK}|${dateTimePattern})`;
const BY = new RegExp(`(^|\\s)(${WHEN}|${SPAN})\\s*(?:까지|안에|안으로|내로)(?:는|만)?(?=\\s|$|[,.])`);
const PAREN = new RegExp(`(\\s*)\\((?:(?:기한|마감)\\s*:?\\s*|~\\s*)?(${WHEN}|${SPAN})\\s*(?:까지|안에|안으로|내로)?\\)$`); // 답이 뽑아 준 "견적 회신 (1/3까지)"
const FRONT = new RegExp(`^()(${WHEN})(?:에는|에|은|는)?(?=\\s|$|[,:])`);
const BACK = new RegExp(`(\\s)(${WHEN})(?:에)?$`);
const DATE_ONLY = new RegExp(`^${dayPattern}$`);
const ASKED = /\s*할\s*일(?:로|에)?\s*(?:추가|등록|넣어|적어).*$/; // 채팅처럼 적었으면 부탁하는 말은 뺀다

const atNine = (day) => { const d = new Date(day); d.setHours(9, 0, 0, 0); return d; };

// "이번 주까지"는 금요일, 이미 주말이면 일요일. "월말"은 그달의 마지막 날.
function endOf(text, now) {
  const today = midnight(now); const nth = (today.getDay() + 6) % 7; // 월요일이 0
  if (/주말/.test(text)) return shiftDay(today, 6 - nth + (/다음/.test(text) ? 7 : 0));
  if (/주/.test(text)) return shiftDay(today, /다음/.test(text) ? 11 - nth : nth > 4 ? 6 - nth : 4 - nth);
  if (/연말/.test(text)) return new Date(today.getFullYear(), 11, 31);
  return new Date(today.getFullYear(), today.getMonth() + (/다음/.test(text) ? 2 : 1), 0);
}

function dayOf(raw, now) {
  let text = raw.trim().replace(/\s+/g, ' ');
  const full = new RegExp(`^${ISO}`).test(text) && text.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})[일.]?(?:\s*\(.\))?\s*(.*)$/);
  if (full) {
    const [y, m, d] = full.slice(1, 4).map(Number); const day = new Date(y, m - 1, d, 9);
    return day.getMonth() !== m - 1 ? null : full[4] ? parseAt(full[4], day) : day;
  }
  if (new RegExp(`^${SPAN}$`).test(text)) return atNine(endOf(text, now));
  text = text.replace(/^(\d{1,2})\/(\d{1,2})(?:\s*\([일월화수목금토]\))?/, '$1월 $2일').replace(/^((?:\d{1,2}월\s*)?\d{1,2}일)\s*\([일월화수목금토]\)/, '$1');
  const thisWeek = /^이번\s*주\s*/.test(text);
  text = text.replace(/^이번\s*주\s*/, '');
  const bare = text.match(/^(\d{1,2})일/);
  let at = parseAt(text, now);
  if (!at && !bare) return null;
  if (at && thisWeek && at - midnight(now) >= 7 * 86400000 - ((midnight(now).getDay() + 6) % 7) * 86400000) at = shiftDay(at, -7); // 이미 지난 요일
  // 31일에 적은 "3일까지"는 다음 달 3일이다.
  // 2월 28일에 적은 "31일까지"는 그 날이 있는 가장 가까운 달이다.
  for (let k = 1; bare && k <= 2 && (!at || at < midnight(now)); k += 1) at = parseAt(`${((now.getMonth() + k) % 12) + 1}월 ${text}`, now);
  // 때만 적었는데 이미 지났으면 무슨 날인지 알 수 없다.
  if (at && at < now && !DATE_ONLY.test(text) && !new RegExp(`^${dayPattern}`).test(text)) return null;
  return at;
}

const whenLabel = (due) => { const d = new Date(due); return dateLabel(d) + (d.getHours() === 9 && !d.getMinutes() ? '' : ` ${timeLabel(d)}`); };

// 아는 고객 이름이 들어 있으면 그 이름. 긴 이름을 먼저 본다("고객A2"를 "고객A"로 읽지 않게).
function customerIn(title, customers) {
  const names = [...new Set((customers || []).map((n) => String(n || '').trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
  return names.find((name) => { const at = title.indexOf(name); return at >= 0 && !/[가-힣A-Za-z0-9]/.test(title[at - 1] || '') && !/[A-Za-z0-9]/.test(title[at + name.length] || ''); }) || '';
}

function readTodoLine(line, { now = new Date(), customers = [], plain = false } = {}) {
  const whole = String(line || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const text = whole.replace(ASKED, '').trim() || whole;
  let title = text; let due = null;
  for (const rule of plain ? [] : [PAREN, BY, FRONT, BACK]) {
    const hit = text.match(rule);
    const at = hit && dayOf(hit[2], now);
    if (!at) continue;
    const rest = `${text.slice(0, hit.index)} ${text.slice(hit.index + hit[0].length)}`.replace(/\s+/g, ' ').replace(/^[\s,.:·-]+|[\s,:·-]+$/g, '');
    if (!rest) continue; // 날짜만 적었으면 그대로 제목으로 둔다
    title = rest; due = at;
    break;
  }
  return { title, due: due ? due.toISOString() : null, when: due ? whenLabel(due) : '', customer: customerIn(title, customers) };
}

module.exports = { readTodoLine, whenLabel };
