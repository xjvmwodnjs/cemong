'use strict';
// 날짜 계산. 기능마다 따로 만들면 자정과 시간대에서 틀리기 쉬워 한곳에 둔다. 날짜 글은 모두 내 PC 시각의 'YYYY-MM-DD'.
const p = (n) => String(n).padStart(2, '0');
const NAMES = ['일', '월', '화', '수', '목', '금', '토'];
const key = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// 'YYYY-MM-DD'는 그날 0시, 시각이 붙은 글은 그 시각. 있을 수 없는 날짜(2월 30일)는 null.
function read(value) {
  if (value instanceof Date) return Number.isFinite(+value) ? value : null;
  const m = DATE.exec(value || '');
  if (m) { const d = new Date(+m[1], m[2] - 1, +m[3]); return key(d) === value ? d : null; }
  const t = Date.parse(value || '');
  return Number.isFinite(t) ? new Date(t) : null;
}

function createDays(now) {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return {
    today: () => key(now()),
    key: (value) => { const d = read(value); return d ? key(d) : ''; },
    add(n, from) { const d = midnight(read(from) || now()); d.setDate(d.getDate() + n); return key(d); },
    // 오늘부터 며칠 남았나. 지났으면 음수, 날짜가 아니면 null.
    until(value) { const d = read(value); return d ? Math.round((midnight(d) - midnight(now())) / 86400000) : null; },
    label(value) { const d = read(value); return d ? `${d.getMonth() + 1}월 ${d.getDate()}일(${NAMES[d.getDay()]})` : ''; },
    time(value) { const d = read(value); return d ? `${p(d.getHours())}:${p(d.getMinutes())}` : ''; },
    weekday: () => now().getDay()
  };
}
module.exports = { createDays, read, key };
