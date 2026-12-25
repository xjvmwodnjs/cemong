'use strict';

const DAYS = '일월화수목금토';
const dayPattern = String.raw`(?:오늘|내일|모레|글피|(?:다음\s*주\s*)?[일월화수목금토]요일|(?:\d{1,2}월\s*)?\d{1,2}일)`;
const clockPattern = String.raw`(?:정오|(?:(?:오전|오후|아침|저녁)\s*)?\d{1,2}시(?:\s*(?:반|\d{1,2}분))?)`;
const relativePattern = String.raw`\d{1,4}\s*(?:분|시간|일)\s*뒤(?:에)?`;
const dateTimePattern = '(?:' + relativePattern + '|(?:' + dayPattern + '\\s*)?' + clockPattern + '|' + dayPattern + ')';
const dueParts = new RegExp('^(' + dayPattern + ')?\\s*(' + clockPattern + ')?$');

function shiftDay(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function midnight(date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

const serialDay = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;

function parseDay(text, now) {
  const base = midnight(now);
  const relative = ['오늘', '내일', '모레', '글피'].indexOf(text);
  if (relative >= 0) return shiftDay(base, relative);
  const weekday = text.match(/^(다음\s*주\s*)?([일월화수목금토])요일$/);
  if (weekday) {
    const target = (DAYS.indexOf(weekday[2]) + 6) % 7;
    const today = (base.getDay() + 6) % 7;
    return shiftDay(base, weekday[1] ? 7 + target - today : (target - today + 7) % 7);
  }
  const calendar = text.match(/^(?:(\d{1,2})월\s*)?(\d{1,2})일$/);
  if (!calendar) return null;
  const month = calendar[1] ? Number(calendar[1]) - 1 : base.getMonth();
  const date = Number(calendar[2]);
  // 12월에 말하는 "1월 5일"은 내년이다. 반년 넘게 지난 날은 다음 해로 본다.
  const near = new Date(base.getFullYear(), month, date);
  const result = calendar[1] && serialDay(base) - serialDay(near) > 183 ? new Date(base.getFullYear() + 1, month, date) : near;
  return result.getMonth() === month && result.getDate() === date ? result : null;
}

// 말한 때를 시각으로. 지난 때도 그대로 준다(시차 계산이 쓴다).
function parseAt(text, now) {
  const relative = text.match(/^(\d{1,4})\s*(분|시간|일)\s*뒤(?:에)?$/);
  let due;
  if (relative) {
    const amount = Number(relative[1]);
    if (!amount) return null;
    due = relative[2] === '일' ? shiftDay(now, amount)
      : new Date(now.getTime() + amount * (relative[2] === '시간' ? 3600000 : 60000));
    // 분 단위로 저장하므로 요청한 시각보다 일찍 울리지 않게 올린다.
    due = new Date(Math.ceil(due.getTime() / 60000) * 60000);
  } else {
    const parts = text.match(dueParts);
    if (!parts || (!parts[1] && !parts[2])) return null;
    due = parts[1] ? parseDay(parts[1], now) : midnight(now);
    if (!due) return null;
    let hour = parts[2] === '정오' ? 12 : 9;
    let minute = 0;
    const clock = parts[2]?.match(/^(오전|오후|아침|저녁)?\s*(\d{1,2})시(?:\s*(반|(\d{1,2})분))?$/);
    if (clock) {
      hour = Number(clock[2]);
      minute = clock[3] === '반' ? 30 : Number(clock[4] || 0);
      if (minute > 59 || hour > 23 || (clock[1] && (hour < 1 || hour > 12))) return null;
      if (clock[1]) hour = hour % 12 + (['오후', '저녁'].includes(clock[1]) ? 12 : 0);
      else if (hour >= 1 && hour <= 6) hour += 12;
    }
    due.setHours(hour, minute, 0, 0);
    if (due.getHours() !== hour || due.getMinutes() !== minute) return null;
  }
  return due;
}
// 알림에 쓰는 때. 지난 때는 받지 않는다.
const parseDue = (text, now) => { const due = parseAt(text, now); return due > now ? due : null; };

const pad = (n) => String(n).padStart(2, '0');
const dateLabel = (d) => (d.getMonth() + 1) + '/' + d.getDate() + '(' + DAYS[d.getDay()] + ')';
const timeLabel = (d) => (d.getHours() < 12 ? '오전 ' : '오후 ') + (d.getHours() % 12 || 12) + ':' + pad(d.getMinutes());
const dueArg = (d) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-') + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());

module.exports = { dayPattern, dateTimePattern, parseDay, parseAt, parseDue, shiftDay, midnight, serialDay, dateLabel, timeLabel, dueArg };
