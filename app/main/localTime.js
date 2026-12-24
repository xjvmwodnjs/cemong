'use strict';
// 저장된 때는 모두 세계 표준시(…Z)다. 사람과 AI에게 보일 때는 여기를 지나 이 PC의 시각으로 바꾼다.
// 글자를 그대로 자르면 아침 9시 전에 한 일이 전날 일이 된다.
const two = (n) => String(n).padStart(2, '0');
const read = (iso) => { const d = new Date(iso || NaN); return Number.isNaN(d.getTime()) ? null : d; };

function localDay(iso) { const d = read(iso); return d ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : ''; }
function localMinute(iso) { const d = read(iso); return d ? `${localDay(iso)} ${two(d.getHours())}:${two(d.getMinutes())}` : ''; }

const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
function withOffset(iso) { // 2026-12-23T23:30:00.000Z → 2026-12-24T08:30:00+09:00. 같은 때라서 AI가 그대로 돌려줘도 뜻이 변하지 않는다
  const d = read(iso);
  if (!d) return iso;
  const off = -d.getTimezoneOffset();
  return `${localDay(iso)}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}${off < 0 ? '-' : '+'}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
}
function localTimes(value) {
  if (typeof value === 'string') return UTC.test(value) ? withOffset(value) : value;
  if (Array.isArray(value)) return value.map(localTimes);
  if (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localTimes(v)]));
  return value;
}
module.exports = { localDay, localMinute, localTimes };
