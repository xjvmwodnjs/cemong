'use strict';
// 외운 일 속의 날짜. 그날의 날짜는 "오늘"로 외워 두었다가, 다시 할 때 그날 날짜로 바꿔 적는다.
const pad = (n) => String(n).padStart(2, '0');
const SHAPES = {
  'yyyy-MM-dd': (y, m, d) => `${y}-${pad(m)}-${pad(d)}`, 'yyyy.MM.dd': (y, m, d) => `${y}.${pad(m)}.${pad(d)}`, 'yyyy/MM/dd': (y, m, d) => `${y}/${pad(m)}/${pad(d)}`, 'yyyy. M. d': (y, m, d) => `${y}. ${m}. ${d}`,
  'yyyy년 M월 d일': (y, m, d) => `${y}년 ${m}월 ${d}일`, yyyyMMdd: (y, m, d) => `${y}${pad(m)}${pad(d)}`, 'yy.MM.dd': (y, m, d) => `${String(y).slice(2)}.${pad(m)}.${pad(d)}`,
  'M월 d일': (_y, m, d) => `${m}월 ${d}일`, 'MM/dd': (_y, m, d) => `${pad(m)}/${pad(d)}`, 'M/d': (_y, m, d) => `${m}/${d}`
};
const TOKEN = /\{\{오늘:([^}]{3,14})\}\}/g;
const parts = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()];
const literal = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "2026-12-25 회의" → "{{오늘:yyyy-MM-dd}} 회의"
function stamp(text, today) {
  let out = String(text);
  for (const [shape, make] of Object.entries(SHAPES)) out = out.replace(new RegExp(`(?<![\\d./-])${literal(make(...parts(today)))}(?![\\d/-]|\\.\\d)`, 'g'), `{{오늘:${shape}}}`);
  return out;
}
// 표시를 그날 날짜로. today가 null이면 word로 바꾼다.
const unstamp = (text, today, word = '그날 날짜') => String(text).replace(TOKEN, (all, shape) => (!SHAPES[shape] ? all : today ? SHAPES[shape](...parts(today)) : word));
// 그날이 아닌 날짜나 때를 가리키는 말. 다음에 그대로 적으면 틀린다.
const OTHER_DAY = /\d{4}\s*[-./년]\s*\d{1,2}(?!\d)|\d{1,2}\s*월|\d{1,2}\s*\/\s*\d{1,2}|\d{1,2}\s*(?:주차|주\s*차|분기)|(?<!\d)20\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])(?!\d)|\bW(?:K|W)?\s?\d{1,2}\b|[월화수목금토일]요일|오늘|내일|모레|어제|(?:이번|지난|다음)\s*(?:주|달|월|분기)|금[주월일](?![가-힣])/i;
module.exports = { stamp, unstamp, OTHER_DAY };
