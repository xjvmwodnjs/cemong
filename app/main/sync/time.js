'use strict';
// 사내 시스템마다 다른 날짜 적는 법을 한곳에서 다룬다. 읽을 때는 여러 모양을 받고, 부를 때는 {since}, {sinceYmd} 같은 말로 고르게 한다.
const pad = (n, len = 2) => String(n).padStart(len, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const real = (y, m, d, h = 0, min = 0, s = 0) => {
  const t = new Date(y, m - 1, d, h, min, s);
  return y >= 1970 && y < 2200 && t.getMonth() === m - 1 && t.getDate() === d && h < 24 && min < 60 && s < 60 ? t : null;
};

// 읽을 수 없으면 비워 둔다. 틀린 날짜를 적는 것보다 없는 편이 낫다.
function toIso(v) {
  if (v === undefined || v === null || v === '' || typeof v === 'boolean') return '';
  if (typeof v !== 'number' && typeof v !== 'string') return '';
  const text = String(v).trim();
  // 20261224, 202612240930, 20261224093000. 밀리초 숫자(13자리)와는 길이로, 초 숫자(10자리)와도 길이로 갈린다.
  const run = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/.exec(text);
  if (run) { const t = real(...run.slice(1).filter((x) => x !== undefined).map(Number)); if (t) return t.toISOString(); }
  // 2026.12.24 09:30, 2026/12/24, 2026. 12. 24. 9:30, 2026년 12월 24일. 시간대가 없으면 이 PC의 시각으로 본다.
  const loose = /^(\d{4})\s*(?:[./]|년)\s*(\d{1,2})\s*(?:[./]|월)\s*(\d{1,2})\s*(?:[.]|일)?(?:\s*(?:\([^)]{1,3}\))?\s*(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*$/i.exec(text);
  if (loose) {
    const [, y, m, d, half, h = '0', min = '0', s = '0'] = loose;
    const hour = half && /오후|PM/i.test(half) && Number(h) < 12 ? Number(h) + 12 : half && /오전|AM/i.test(half) && Number(h) === 12 ? 0 : Number(h);
    return real(Number(y), Number(m), Number(d), hour, Number(min), Number(s))?.toISOString() || '';
  }
  const net = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(text);
  const n = net ? Number(net[1]) : /^\d{10,13}$/.test(text) || typeof v === 'number' ? Number(text) : NaN;
  const d = Number.isFinite(n) ? new Date(!net && n < 1e12 ? n * 1000 : n) : new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00` : text);
  return Number.isNaN(+d) ? '' : d.toISOString();
}

// 이름 뒤에 붙는 모양. {since}는 세계 표준시 글자, {today}는 YYYY-MM-DD이고 나머지는 뒤에 붙여 고른다.
const SHAPES = {
  Ms: (d) => +d, Sec: (d) => Math.floor(+d / 1000), Iso: (d) => d.toISOString(), Date: dateKey,
  Ymd: (d) => dateKey(d).replace(/-/g, ''),
  YmdHms: (d) => `${dateKey(d).replace(/-/g, '')}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`,
  Local: (d) => `${dateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
};
const BASES = ['since', 'now', 'today', 'tomorrow', 'nextweek'];
const WORD = new RegExp(`\\{(${BASES.join('|')})(${Object.keys(SHAPES).join('|')})?\\}`, 'g');
const WHOLE = new RegExp(`^\\{(${BASES.join('|')})(Ms|Sec)\\}$`);

// values: { since, now, today, tomorrow, nextweek } 모두 Date
function fillTimes(text, values) {
  // 칸이 {sinceMs} 하나뿐이면 글자가 아니라 숫자로 넘긴다. 시각을 숫자로 적어 두는 DB와 API가 많다.
  const whole = WHOLE.exec(text);
  if (whole) return SHAPES[whole[2]](values[whole[1]]);
  return text.replace(WORD, (_, base, form) => String(SHAPES[form || (['since', 'now'].includes(base) ? 'Iso' : 'Date')](values[base])));
}
module.exports = { toIso, dateKey, fillTimes, SHAPES, BASES };
