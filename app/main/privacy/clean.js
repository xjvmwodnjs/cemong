'use strict';
// 개인정보 빼기. 어디서 온 글이든 이 함수를 지나면 이름·연락처·번호·비밀값이 [이름], [전화번호]처럼 종류만 남는다.
// 원래 값은 돌려주지도, 적어 두지도 않는다. 되돌릴 수 있는 것은 AI에게 보낼 때 쓰는 vault.js(메모리에만 있음)뿐이다.
const { createHash } = require('node:crypto');
const { RULES, workNumbers } = require('./rules');
const { findNames } = require('./names');
const { findCells } = require('./layout');

const MASKS = '이름|이메일|전화번호|비밀번호|토큰|주민번호|카드번호|운전면허|여권번호|계좌번호|생년월일|주소|사번|차량번호|보험번호|금액|건강정보|메신저 아이디|내부 주소';
const TOKEN = /\[(이름|이메일|전화번호) (\d{1,6})\]/g; // vault.js가 붙인 번호표
const HAS_MASK = new RegExp(`\\[(?:나|이름[A-Z]?|(?:${MASKS})(?: \\d{1,6})?)\\]`);
const PERSON_KEY = /^(?:who|from|sender|owner|people|person|names?|author|authorName|assignee|attendees|participants|contact|contacts|manager)$/i;
// 칸 이름만으로 값이 무엇인지 아는 것. 숫자나 날짜로 적혀 있어도 값을 남기지 않는다.
const KEYED = [
  ['비밀번호', /^(?:password|passwd|pwd|pw|비밀번호|패스워드|비번|암호)$/i], ['토큰', /^(?:secret|api_?key|access_?token|refresh_?token|client_?secret|authorization)$/i],
  ['건강정보', /^(?:진단명|알레르기|allerg(?:y|ies)|hba1c)$/i],
  ['전화번호', /^(?:phone|tel|mobile|cell|fax)(?:_?(?:no|number))?$|^(?:연락처|전화번호|휴대폰|휴대폰번호)$/i], ['생년월일', /^(?:birth_?(?:day|date)?|dob|date_?of_?birth|생년월일|생일)$/i],
  ['주민번호', /^(?:ssn|rrn|주민(?:등록)?번호)$/i], ['사번', /^(?:employee_?(?:id|no|number)|emp_?(?:id|no)|사번|사원번호)$/i], ['계좌번호', /^(?:bank_?)?account_?(?:no|number)$|^계좌번호$/i],
  ['여권번호', /^passport(?:_?(?:no|number))?$|^여권번호$/i], ['카드번호', /^card_?(?:no|number)$|^카드번호$/i], ['금액', /^(?:salary|annual_?salary|wage|급여|연봉|월급|성과급)$/i]
];
const SAFE = /^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|[\da-f]{16,64}|\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?)$/i; // 앱이 만든 번호와 시각
const tag = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 24);

// 눈에 안 보이는 글자를 끼우거나 전각 숫자로 적어 규칙을 비껴가지 못하게, 글자 수가 같은 보통 글자로 바꿔 놓고 찾는다.
const PLAIN = { '＠': '@', '．': '.', '／': '/', '－': '-', '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-', '（': '(', '）': ')', '：': ':', '＝': '=', '\u00a0': ' ', '\u3000': ' ', '\u2002': ' ', '\u2003': ' ', '\u2009': ' ' };
const flat = (text) => text.replace(/[＠．／－‐‑‒–—−（）：＝\u00a0\u3000\u2002\u2003\u2009０-９Ａ-Ｚａ-ｚ]/g, (c) => PLAIN[c] ?? String.fromCharCode(c.charCodeAt(0) - 0xfee0));

// 글자만 남긴다. 그림·파일이 글로 바뀐 덩어리와 제어 문자는 버린다.
const IN_URL = 3; // 주소 속 비밀번호가 있던 자리(taken)
const KEY_END = /-----END [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g;
const isBlob = (v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v);
function onlyText(value) {
  return value.normalize('NFC')
    .replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff\u00ad]/g, (c) => (c === '\u2028' || c === '\u2029' ? '\n' : ''))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/data:[a-z]+\/[\w.+-]+;base64,[A-Za-z0-9+/=\s]*/gi, '(글이 아닌 내용은 뺐음)')
    .replace(/(?:[A-Za-z0-9+/]{60,}\r?\n){3,}[A-Za-z0-9+/]*={0,2}|[A-Za-z0-9+/]{400,}={0,2}/g, (v) => (isBlob(v) ? '(글이 아닌 내용은 뺐음)' : v));
}

const compiled = new Map(); // 팀 정책의 모양은 자주 안 바뀌므로 한 번만 만든다
function patternOf(source) {
  if (!compiled.has(source)) { let made = null; try { made = new RegExp(source, 'g'); } catch { /* 한 줄이 잘못돼도 나머지 규칙은 계속 쓴다 */ } compiled.set(source, made); }
  return compiled.get(source);
}
const nextLetter = (used) => { for (let i = 0; ; i += 1) { const v = i < 26 ? String.fromCharCode(65 + i) : ''; if (!v || !used.has(v)) { used.add(v); return v; } } };

/* text에서 개인정보를 뺀 글과 무엇을 몇 곳 뺐는지를 준다.
   team: 팀에 나갈 글(사내 주소도 뺀다)  patterns: 팀 정책의 추가 모양  own: 사용자가 정한 자기 호칭(빼지 않는다)  me: 사용자의 이름([나]로 적는다)
   known: 이미 아는 이름(메일 머리글)  label: 글 전체가 "담당자" 칸의 값  token(종류, 값, 그 자리의 글자): 번호표를 붙일 때만(vault.js, folder/seal.js) */
function clean(value, { team = false, patterns = [], own = [], me = '', known = [], label = false, token = null } = {}) {
  if (typeof value !== 'string' || !value) return { text: '', hits: [], names: [] };
  const text = onlyText(value);
  const view = flat(text);
  const taken = new Uint8Array(view.length);
  const spans = [];
  const counts = new Map();
  // 앞 규칙이 가린 자리는 건너뛰고, 일부만 겹치면 남은 글자까지 가린다.
  function mark(type, start, raw) {
    let fresh = 0;
    for (let i = start; i < start + raw.length; i += 1) if (!taken[i]) fresh += 1;
    if (!fresh) return;
    for (let i = start; i < start + raw.length; i += 1) {
      if (taken[i]) continue;
      let end = i;
      while (end < start + raw.length && !taken[end]) { taken[end] = 1; end += 1; }
      spans.push({ start: i, end, type, value: raw });
      i = end;
    }
    counts.set(type, (counts.get(type) || 0) + 1);
  }
  for (const m of view.matchAll(new RegExp(HAS_MASK.source, 'g'))) taken.fill(2, m.index, m.index + m[0].length);
  if (/[\d@=:]/.test(view)) {
    const isWorkNumber = workNumbers(view);
    for (const rule of RULES) {
      if (rule.where === 'team' && !team) continue;
      const ok = (!team && rule.atHome) || rule.accepts;
      for (const m of view.matchAll(rule.pattern)) {
        const raw = rule.tail ? (m[1] ?? m[2] ?? m[3]) : m[0];
        if (!raw) continue;
        if (rule.type === '이메일' && taken[m.index] === IN_URL) { let end = m.index; while (taken[end] === IN_URL) end += 1; if (view[end] === '@') continue; } // 주소 속 비밀번호 뒤의 @서버는 메일이 아니다
        const at = rule.tail ? m.index + m[0].lastIndexOf(raw) : m.index;
        if (rule.work && isWorkNumber(at, raw, rule.work === 'expiry')) continue;
        if (!ok || ok(raw)) { mark(rule.type, at, raw); if (rule.inUrl) taken.fill(IN_URL, at, at + raw.length); }
      }
    }
    // 긴 명령 결과의 뒤쪽처럼 머리글이 잘려 나간 개인 열쇠. 끝 표시에서 거꾸로 열쇠 모양의 줄을 따라 올라간다.
    if (view.includes('PRIVATE KEY')) for (const m of view.matchAll(KEY_END)) {
      if (taken[m.index]) continue;
      let at = m.index;
      while (at > 0) { const up = view.lastIndexOf('\n', at - 2) + 1; if (!/^[A-Za-z0-9+/=]{1,80}\r?\n$/.test(view.slice(up, at).slice(-90))) break; at = up; }
      mark('토큰', at, view.slice(at, m.index + m[0].length));
    }
  } else for (const rule of RULES) if (rule.type === '주소') for (const m of view.matchAll(rule.pattern)) mark(rule.type, m.index, m[0]);
  for (const p of patterns) {
    if (typeof p?.type !== 'string' || !p.type.trim() || typeof p.pattern !== 'string' || !p.pattern || (!team && p.everywhere !== true)) continue;
    for (const m of view.matchAll(patternOf(p.pattern) || /$^/g)) if (m[0]) mark(p.type, m.index, m[0]);
  }
  const cells = findCells(view);
  for (const c of cells) if (c.type !== '이름') mark(c.type, c.at, c.v);
  const mine = new Set(own.map((v) => String(v || '').trim()).filter((v) => v.length >= 2));
  const self = String(me || '').trim();
  const isMe = (v) => self.length >= 2 && (v === self || (self.length === 3 && v === self.slice(1)));
  for (const [at, v] of findNames(view, { known: self ? [...known, self] : known, label, cells })) if (!mine.has(v)) mark('이름', at, v);

  // "사번 남겨 주세요" 다음 줄처럼 이름표와 떨어져 있는 사번
  if (/사번/.test(view)) for (const m of view.matchAll(/(?<![\w-])[A-Z]{1,2}\d{4}-\d{4}(?![\w-])/g)) mark('사번', m.index, m[0]);
  // 이름 바로 옆에 적힌 옛 날짜는 생년월일이다("김철수, 1990-07-28").
  for (const s of spans.filter((v) => v.type === '이름')) {
    const m = /^(?:\s*(?:님|씨|[가-힣]{2,4}))?[\s,/|(·:]{1,4}((?:19[3-9]\d|200\d)\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}일?|(?:[4-9]\d|0\d)(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?!\d)/.exec(view.slice(s.end, s.end + 40));
    if (m) mark('생년월일', s.end + m[0].lastIndexOf(m[1]), m[1]);
    // 이름 바로 뒤의 이름표 없는 번호. 세 토막 번호는 계좌, 글자나 여덟 자리로 된 번호는 사번이다.
    const n = /^[\s,/|(·:]{1,4}(?:(\d{3,6}-\d{2,6}-\d{4,8}(?:-\d{1,3})?)|((?:[A-Z]{1,3}-?\d{4}-?|\d{4})\d{3,5}))(?![\d-]|[가-힣A-Za-z])/.exec(view.slice(s.end, s.end + 40));
    if (n) mark(n[1] ? '계좌번호' : '사번', s.end + n[0].lastIndexOf(n[1] || n[2]), n[1] || n[2]);
  }

  // 한 글에 여러 사람이 나오면 [이름A], [이름B]로 적어 누가 무엇을 맡았는지는 읽을 수 있게 한다.
  spans.sort((a, b) => a.start - b.start);
  const people = [...new Set(spans.filter((s) => s.type === '이름' && !isMe(s.value)).map((s) => s.value))];
  const fullNames = people.filter((v) => v.length >= 3);
  const whole = (v) => fullNames.find((n) => n !== v && (/^[A-Z]/.test(v) ? n.split(/[\s,]+/).includes(v) : v.length === 2 && n.endsWith(v))) || v; // "철수님"은 "김철수"와, "John"은 "John Smith"와 같은 사람
  const used = new Set([...text.matchAll(/\[이름([A-Z])\]/g)].map((m) => m[1]));
  const tokens = token ? [] : [...new Set([...text.matchAll(TOKEN)].filter((m) => m[1] === '이름').map((m) => m[2]))];
  const many = new Set([...people.map(whole), ...tokens.map((n) => `#${n}`)]).size + used.size > 1;
  const letters = new Map();
  const letter = (key) => { if (!many) return ''; if (!letters.has(key)) letters.set(key, nextLetter(used)); return letters.get(key); };
  let out = '';
  let at = 0;
  // 앞에서 vault.js가 번호표로 바꿔 둔 것도 이 글에서 뺀 것으로 센다.
  const keep = (part) => (token ? part : part.replace(TOKEN, (_, type, n) => { counts.set(type, (counts.get(type) || 0) + 1); return type === '이름' ? `[이름${letter(`#${n}`)}]` : `[${type}]`; }));
  for (const s of spans) {
    out += keep(text.slice(at, s.start));
    out += s.type === '이름' && isMe(s.value) ? '[나]' : token?.(s.type, s.value, text.slice(s.start, s.end)) || (s.type === '이름' ? `[이름${letter(whole(s.value))}]` : `[${s.type}]`);
    at = s.end;
  }
  out += keep(text.slice(at));
  return { text: out, hits: Array.from(counts, ([type, count]) => ({ type, count })), names: people };
}

const addHits = (all, hits) => { for (const { type, count } of hits) all.set(type, (all.get(type) || 0) + count); };

// 묶음 안의 글을 모두 지난다. 글이 아닌 덩어리(버퍼)는 받지 않는다. 칸 이름에 개인정보가 있으면 알아볼 수 없는 번호로 바꾼다.
function cleanDeep(value, options = {}, hits = new Map(), key = '', depth = 0) {
  if (depth > 40) throw new Error('자료가 너무 깊이 겹쳐 있어서 저장하지 않았어.');
  const keyed = key && ['string', 'number', 'bigint'].includes(typeof value) && String(value).trim() && !HAS_MASK.test(String(value)) && KEYED.find(([, name]) => name.test(key));
  if (keyed) { addHits(hits, [{ type: keyed[0], count: 1 }]); return options.token?.(keyed[0], String(value)) || `[${keyed[0]}]`; }
  if (typeof value === 'string') {
    if (SAFE.test(value)) return value;
    const r = clean(options.before ? options.before(value) : value, PERSON_KEY.test(key) ? { ...options, label: true } : options);
    addHits(hits, r.hits);
    return r.text;
  }
  if (value === null || typeof value !== 'object') return typeof value === 'bigint' ? String(value) : value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) throw new Error('글이 아닌 자료는 저장하지 않아.');
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => cleanDeep(v, options, hits, key, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [safeKey(k, options), cleanDeep(v, options, hits, k, depth + 1)]));
}
// 번호나 칸 이름은 가려 버리면 서로 겹친다. 개인정보가 들었으면 되돌릴 수 없는 짧은 번호로 바꾼다.
function safeKey(key, options) {
  if (SAFE.test(key) || /^past:[a-p]{32}$/.test(key)) return key;
  return clean(key, options).hits.length ? `x${tag(key)}` : key;
}
const listHits = (map) => Array.from(map, ([type, count]) => ({ type, count }));

module.exports = { clean, cleanDeep, safeKey, tag, listHits, addHits, HAS_MASK, TOKEN };
