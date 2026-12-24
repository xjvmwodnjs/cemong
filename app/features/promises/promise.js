'use strict';

const DEADLINE_RX = /(까지|내로|안에)/;
const COMMIT_RX = /(드리겠|보내겠|회신하겠|전달하겠|공유하겠|하겠습니다|will\s+send|will\s+share)/i;
const REQUEST_RX = /(주시면|부탁)/;
const WEEKDAYS = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };

function pad2(n) {
  return String(n).padStart(2, '0');
}

function resolveMonthDay(month, day, ctx) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  const now = ctx.now();
  let year = now.getFullYear();
  let candidate = `${year}-${pad2(month)}-${pad2(day)}`;
  const valid = ctx.days.key(candidate);
  if (!valid) return '';
  const diff = ctx.days.until(valid);
  if (Number.isFinite(diff) && diff < -180) {
    year += 1;
    candidate = `${year}-${pad2(month)}-${pad2(day)}`;
    return ctx.days.key(candidate) || '';
  }
  return valid;
}

function parseDue(sentence, ctx) {
  const s = String(sentence || '');
  // 연도까지 적힌 날짜는 그대로 믿는다. 있을 수 없는 날짜면 비워 둔다.
  const full = /(?:^|\D)(\d{4})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})(?!\d)/.exec(s);
  if (full) return ctx.days.key(`${full[1]}-${pad2(full[2])}-${pad2(full[3])}`);
  const mdKor = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(s);
  if (mdKor) return resolveMonthDay(Number(mdKor[1]), Number(mdKor[2]), ctx);

  const mdSlash = /(?:^|[^0-9])(\d{1,2})\/(\d{1,2})(?:$|[^0-9])/.exec(s);
  if (mdSlash) return resolveMonthDay(Number(mdSlash[1]), Number(mdSlash[2]), ctx);

  if (s.includes('모레')) return ctx.days.add(2);
  if (s.includes('내일')) return ctx.days.add(1);
  if (s.includes('오늘')) return ctx.days.today();

  const todayWd = ctx.days.weekday();

  const nextWeekDay = /다음\s*주\s*([일월화수목금토])(?:요일)?/.exec(s);
  if (nextWeekDay) {
    const target = WEEKDAYS[nextWeekDay[1]];
    const daysToNextMon = 7 - (todayWd === 0 ? 6 : todayWd - 1);
    const offsetFromMon = target === 0 ? 6 : target - 1;
    return ctx.days.add(daysToNextMon + offsetFromMon);
  }

  const weekDay = /([일월화수목금토])요일/.exec(s);
  if (weekDay) {
    const target = WEEKDAYS[weekDay[1]];
    let diff = target - todayWd;
    if (diff < 0) diff += 7;
    return ctx.days.add(diff);
  }

  if (/이번\s*주/.test(s)) {
    let diff = 5 - todayWd;
    if (diff < 0) diff += 7;
    return ctx.days.add(diff);
  }

  return '';
}

function extractPromises(text, ctx, limit = 3) {
  const clipped = String(text || '').slice(0, 6000);
  const lines = clipped.split(/\r?\n/).filter((line) => !/^\s*>/.test(line));
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const parts = line.split(/(?<=[.!?。])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
    for (const sentence of parts) {
      if (!DEADLINE_RX.test(sentence) || !COMMIT_RX.test(sentence)) continue;
      if (REQUEST_RX.test(sentence)) continue;
      if (seen.has(sentence)) continue;
      seen.add(sentence);
      out.push({ text: sentence, due: parseDue(sentence, ctx) });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

module.exports = { parseDue, extractPromises };
