'use strict';
// 자료의 모양만 남긴다. 회사 안에서는 진짜 자료 → 모양(shape), 회사 밖에서는 모양 → 지어낸 자료(sample)로 같은 고장을 다시 만든다.
const fs = require('node:fs');
const path = require('node:path');

const FORMS = [
  ['날짜시각', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/, '2026-01-02T03:04:05Z'],
  ['날짜', /^\d{4}-\d{2}-\d{2}$/, '2026-01-02'], ['날짜8', /^(?:19|20)\d{6}$/, '20260102'], ['날짜14', /^(?:19|20)\d{12}$/, '20260102030405'],
  ['날짜빗금', /^\d{4}[./]\d{1,2}[./]\d{1,2}(?: \d{1,2}:\d{2}(?::\d{2})?)?$/, '2026/01/02 03:04'], ['시각', /^\d{1,2}:\d{2}(?::\d{2})?$/, '03:04'],
  ['고유번호', /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i, '00000000-0000-4000-8000-000000000000'],
  ['주소', /^[a-z][a-z0-9+.-]*:\/\/\S+$/i, 'https://portal.example.internal/x'], ['메일주소', /^[^\s@]+@[^\s@]+$/, 'a@mail.example.internal'],
  ['참거짓글', /^(?:true|false|y|n|yes|no)$/i, 'Y'], ['HTML', /<\/?[a-z][^>]*>/i, '<p>가나</p>'], ['JSON글', /^\s*[[{][\s\S]*[\]}]\s*$/, '{}'], ['빈글', /^$/, '']
];
const KINDS = [['한글', /[가-힣]/g, '가'], ['영문', /[a-z]/gi, 'a'], ['숫자', /\d/g, '1'], ['줄바꿈', /\n/g, '\n'], ['빈칸', /[ \t]/g, ' '], ['기호', /[!-/:-@[-`{-~]/g, '-']];

// "보내기 2건" → "한글4 숫자1 빈칸1"
function textShape(text) {
  const s = String(text ?? '');
  const form = FORMS.find(([, rx]) => rx.test(s));
  if (form) return form[0];
  let rest = s.length;
  const parts = KINDS.map(([name, rx]) => { const n = (s.match(rx) || []).length; rest -= n; return n ? `${name}${n}` : ''; }).filter(Boolean);
  return [...parts, rest > 0 ? `기타${rest}` : ''].filter(Boolean).join(' ');
}
function textSample(shape) {
  const form = FORMS.find(([name]) => name === shape);
  if (form) return form[2];
  return String(shape).split(' ').map((p) => { const m = /^([가-힣]+?)(\d+)$/.exec(p); return m ? (KINDS.find(([n]) => n === m[1])?.[2] ?? '※').repeat(Math.min(Number(m[2]), 20000)) : ''; }).join('');
}

// 칸 이름도 회사 것일 수 있다. 틀의 안내서와 코드에 나오는 흔한 이름만 그대로 두고 나머지는 칸1, 칸2로 바꾼다.
let known = null;
function commonKeys(root = path.join(__dirname, '..', '..')) {
  if (known) return known;
  known = new Set('id name title subject body content text type status state date time from to cc bcc sender receiver items item list data result results value values count total page size limit offset next prev cursor message messages error errors code key url link html summary description created updated createdat updatedat start end user users author owner attachments files file response success ok meta header headers payload records rows row fields field'.split(' '));
  try { for (const m of fs.readFileSync(path.join(root, 'connections.example.json'), 'utf8').matchAll(/"([A-Za-z][\w$]{0,30})"\s*:/g)) known.add(m[1].toLowerCase()); } catch { /* 예시가 없어도 된다 */ }
  return known;
}

function shape(value) {
  const names = new Map();
  const keyOf = (k) => (commonKeys().has(k.toLowerCase()) ? k : names.get(k) ?? names.set(k, `칸${names.size + 1}`).get(k));
  const go = (v, deep) => {
    if (v === null) return '빈값';
    if (typeof v === 'boolean') return '참거짓';
    if (typeof v === 'number') return Number.isInteger(v) ? `정수${String(Math.abs(v)).length}` : '소수';
    if (typeof v === 'string') return textShape(v);
    if (deep > 12) return '깊음';
    if (Array.isArray(v)) return { 목록: v.length, 줄: [...new Map(v.slice(0, 50).map((x) => { const s = go(x, deep + 1); return [JSON.stringify(s), s]; })).values()].slice(0, 3) };
    return { 묶음: Object.fromEntries(Object.entries(v).slice(0, 200).map(([k, x]) => [keyOf(k), go(x, deep + 1)])) };
  };
  return go(value, 0);
}
function sample(s) {
  if (typeof s === 'string') {
    if (s === '빈값' || s === '깊음') return null;
    if (s === '참거짓') return true;
    if (s === '소수') return 1.5;
    const n = /^정수(\d+)$/.exec(s);
    return n ? Number('1'.repeat(Math.min(Number(n[1]), 15))) : textSample(s);
  }
  if (s?.목록 !== undefined) return Array.from({ length: s.줄.length ? Math.min(s.목록, 200) : 0 }, (_, i) => sample(s.줄[i % s.줄.length]));
  return Object.fromEntries(Object.entries(s?.묶음 || {}).map(([k, v]) => [k, sample(v)]));
}
module.exports = { textShape, textSample, shape, sample };
