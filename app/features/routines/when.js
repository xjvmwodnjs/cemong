'use strict';
// 예약이 언제 돌아오는지 계산한다.
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const LATE_MIN = 120; // PC를 늦게 켰으면 두 시간까지는 뒤늦게라도 한다

const onDay = (r, d, today) => (r.repeat === 'daily' || (r.repeat === 'weekday' && d.getDay() >= 1 && d.getDay() <= 5)
  || (r.repeat === 'weekly' && DAYS[d.getDay()] === r.day) || (r.repeat === 'once' && r.date === today));

function isDue(r, ctx) {
  const d = ctx.now();
  const today = ctx.days.today();
  if (!r.on || r.lastDay === today || !onDay(r, d, today)) return false;
  const at = new Date(`${today}T${r.time}`);
  // 오늘 이 시각이 지난 뒤에 만든 예약은 다음 차례부터 한다.
  return d >= at && d - at <= LATE_MIN * 60000 && new Date(r.since) <= at;
}
// 한 번짜리는 끝나고 하루가 지나면 목록에서 뺀다.
const isWanted = (r, ctx) => r.repeat !== 'once' || r.on || ctx.days.until(r.date) >= 0;

function nextLabel(r, ctx) {
  const when = { daily: '매일', weekday: '평일', weekly: `매주 ${r.day}요일`, once: r.date === ctx.days.today() ? '오늘' : ctx.days.label(r.date) }[r.repeat];
  return `${when} ${r.time}${r.on ? '' : r.repeat === 'once' && r.lastDay ? ' · 했음' : ' · 쉬는 중'}`;
}
module.exports = { nextLabel, isDue, isWanted, DAYS };
