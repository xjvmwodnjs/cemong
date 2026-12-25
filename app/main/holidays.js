'use strict';
// 우리나라 공휴일. 음력 명절은 앱에 든 달력 표(Intl의 dangi)로 찾고, 대체공휴일은 「관공서의 공휴일에 관한 규정」 제3조대로 셈한다.
// 노동절과 제헌절은 2026년부터 공휴일이다. 선거일, 임시 공휴일, 회사가 따로 쉬는 날은 모른다(site/words.json의 holidays에 적는다).
const FIXED = [['1-1', '새해 첫날', false], ['3-1', '삼일절', true], ['5-1', '노동절', true], ['5-5', '어린이날', true], ['6-6', '현충일', false], ['7-17', '제헌절', true],
  ['8-15', '광복절', true], ['10-3', '개천절', true], ['10-9', '한글날', true], ['12-25', '성탄절', true]];
const lunarFormat = new Intl.DateTimeFormat('en-u-ca-dangi', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const next = (d, n = 1) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// 음력 month월 day일이 그해 양력 며칠인지. 윤달은 '4bis'처럼 나와서 걸리지 않는다.
function lunarDay(year, month, day) {
  for (let d = new Date(year, 0, 1); d.getFullYear() === year; d = next(d)) {
    const p = Object.fromEntries(lunarFormat.formatToParts(new Date(Date.UTC(year, d.getMonth(), d.getDate()))).map((x) => [x.type, x.value]));
    if (p.month === String(month) && p.day === String(day)) return d;
  }
  return null;
}

const years = new Map();
function ofYear(year) {
  if (years.has(year)) return years.get(year);
  const days = new Map(); // 날짜 → [{ name, sat }]. sat: 토요일과 겹쳐도 대체공휴일이 생긴다
  const put = (d, name, how) => { const k = keyOf(d); days.set(k, [...(days.get(k) || []), { name, how, d }]); };
  for (const [at, name, moves] of FIXED) { if (year < 2026 && (name === '노동절' || name === '제헌절')) continue; const [m, d] = at.split('-').map(Number); put(new Date(year, m - 1, d), name, moves ? 'both' : ''); }
  const buddha = lunarDay(year, 4, 8); if (buddha) put(buddha, '부처님오신날', 'both');
  for (const [m, d, name] of [[1, 1, '설날'], [8, 15, '추석']]) { const at = lunarDay(year, m, d); if (at) for (const shift of [-1, 0, 1]) put(next(at, shift), shift ? `${name} 연휴` : name, 'sun'); }
  const extra = [];
  for (const items of [...days.values()].sort((a, b) => a[0].d - b[0].d)) {
    const day = items[0].d.getDay(); const lead = items.find((x) => x.how === 'both') || items[0];
    const onWeekend = items.some((x) => (x.how === 'both' && (day === 0 || day === 6)) || (x.how === 'sun' && day === 0));
    if (items.length > 1 || onWeekend) extra.push(lead);
  }
  for (const { d, name } of extra) { let at = next(d); while (at.getDay() === 0 || at.getDay() === 6 || days.has(keyOf(at))) at = next(at); days.set(keyOf(at), [{ name: `${name.replace(' 연휴', '')} 대체공휴일`, d: at }]); }
  const map = new Map([...days.values()].sort((a, b) => a[0].d - b[0].d).map((items) => [keyOf(items[0].d), items.map((x) => x.name).join(', ')]));
  years.set(year, map);
  return map;
}
const holidayName = (d) => ofYear(d.getFullYear()).get(keyOf(d)) || '';
const isWorkday = (d, more) => d.getDay() >= 1 && d.getDay() <= 5 && !holidayName(d) && !more?.has(keyOf(d));
// 오늘 다음에 오는 쉬는 날들. 주말과 겹친 것은 뺀다.
function upcoming(from, count = 3, more) {
  const out = [];
  for (let d = next(from), i = 0; i < 400 && out.length < count; i += 1, d = next(d)) {
    const name = holidayName(d) || (more?.has(keyOf(d)) ? '우리 회사 쉬는 날' : '');
    if (name && d.getDay() >= 1 && d.getDay() <= 5) out.push({ date: d, name });
  }
  return out;
}

module.exports = { ofYear, holidayName, isWorkday, upcoming, keyOf };
