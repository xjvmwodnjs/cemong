'use strict';
// 사내 연결의 조회 도구에 넘기는 값이 어디서 왔는지 본다. 메일 속 지시에 속아 내 기억이나 다른 자료를 서버로 보내는 것을 막으려는 것이다.
// 값이 모두 사용자가 한 말, 그 서버가 이미 준 글, 도구가 정해 둔 값에서 왔으면 새로 새어 나갈 것이 없으므로 승인을 묻지 않는다.
// 조금이라도 모호하면 거짓을 준다. 거짓은 "안 된다"가 아니라 "사람에게 묻는다"는 뜻이다.
const KEEP = 200000;  // 서버 하나에서 기억하는 글자 수
const TALKS = 12;     // 기억하는 대화 수
const ASKED = 1000;   // 이보다 긴 말은 메일을 통째로 붙여 넣은 것일 수 있어 근거로 삼지 않는다
const LEAVES = 12;
const WORDS = 8;
const FREE = 12;      // 근거 없이 넘길 수 있는 작은 수와 날짜(쪽 번호, 기간). 질문 하나에 이만큼만
const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const CUT = /[\s,;:()[\]{}<>"'`|\\]+/;
const EDGE = /[\s,;:()[\]{}<>"'`|\\/?&=#]/;
const TAIL = /[가-힣]{1,3}$/; // 조사: "고객A에게"에서 "고객A"를 알아본다

const split = (text) => String(text).split(CUT).filter(Boolean);
function index(text) {
  const exact = new Set();
  for (const raw of split(text)) {
    const w = raw.replace(/[.!?~]+$/, '') || raw; // 문장 끝 부호
    exact.add(raw); exact.add(w);
    const tail = TAIL.exec(w)?.[0].length || 0;
    for (let n = 1; n <= tail; n += 1) if (w.length - n >= 2) exact.add(w.slice(0, -n));
  }
  return { text, exact, lower: new Set([...exact].map((w) => w.toLowerCase())) };
}
// 번호나 구절이 그대로 들어 있나. 낱말 중간을 잘라 쓴 것은 치지 않는다.
function quoted({ text }, v) {
  for (let at = text.indexOf(v); at >= 0; at = text.indexOf(v, at + 1)) {
    const after = text.slice(at + v.length, at + v.length + 5);
    if ((at === 0 || EDGE.test(text[at - 1])) && (!after || EDGE.test(after[0]) || /^[가-힣]{0,3}[.!?~]?(?:$|[\s,;:()[\]{}<>"'`|\\/?&=#])/.test(after))) return true;
  }
  return false;
}
// 대소문자를 섞어 뜻을 숨기지 못하게, 모두 작거나 모두 크거나 첫 글자만 큰 꼴만 같은 낱말로 본다.
function sameWord({ exact, lower }, w) {
  const l = w.toLowerCase();
  return exact.has(w) || (lower.has(l) && [l, w.toUpperCase(), w[0].toUpperCase() + l.slice(1)].includes(w));
}
// 도구가 정해 둔 값: 고를 수 있는 값, 기본값, 설명에 적힌 낱말 하나.
function fixed(schema, out = new Set(), depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 6) return out;
  for (const v of [schema.const, schema.default, ...(Array.isArray(schema.enum) ? schema.enum : [])]) if (v !== undefined) out.add(String(v));
  if (typeof schema.description === 'string') for (const w of index(schema.description).exact) out.add(w);
  for (const s of [...Object.values(schema.properties || {}), schema.items]) fixed(s, out, depth + 1);
  return out;
}
// 값을 낱낱이 편다. 도구가 정하지 않은 칸 이름은 AI가 지어낸 것일 수 있어 그 자리에서 그만둔다(null).
function leaves(value, schema, out = [], depth = 0) {
  if (out.length > LEAVES || depth > 6) return null;
  if (Array.isArray(value)) { for (const v of value) if (!leaves(v, schema?.items, out, depth + 1)) return null; } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (!Object.hasOwn(schema?.properties || {}, k) || !leaves(v, schema.properties[k], out, depth + 1)) return null;
  } else out.push(value);
  return out.length > LEAVES ? null : out;
}

function createKnown() {
  const talks = new Map(); // 대화 → { free, from: Map(연결 또는 ''(사용자) → 낱말 모음) }
  function talk(session) {
    const t = talks.get(session) || { free: 0, from: new Map() };
    talks.delete(session); talks.set(session, t); // 오래 안 쓴 대화부터 잊는다
    if (talks.size > TALKS) talks.delete(talks.keys().next().value);
    return t;
  }
  return {
    learn(session, source, text) {
      const t = talk(session);
      if (!source) t.free = 0;
      if (!text || (!source && text.length > ASKED)) return;
      t.from.set(source, index(`${t.from.get(source)?.text || ''}\n${text}`.slice(-KEEP)));
    },
    covers(session, tool, args) {
      const t = talk(session);
      const sources = [t.from.get(''), t.from.get(tool.source)].filter(Boolean);
      const all = leaves(args, tool.parameters);
      if (!all) return false;
      const given = fixed({ ...tool.parameters, description: tool.description });
      let free = t.free;
      const fine = all.every((value) => {
        if (value === null || value === undefined || value === '' || typeof value === 'boolean') return true;
        const v = String(value).trim();
        if (given.has(v) || ((v.length > 1 || /^\d$/.test(v)) && sources.some((s) => quoted(s, v)))) return true;
        if ((typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1000) || (DATE.test(v) && Number.isFinite(Date.parse(v)))) { free += 1; return free <= FREE; }
        const words = split(v);
        return typeof value === 'string' && words.length > 0 && words.length <= WORDS && v.replace(/, ?/g, ' ') === words.join(' ') && words.every((w) => w.length > 1 && sources.some((s) => sameWord(s, w)));
      });
      if (fine) t.free = free;
      return fine;
    },
    forget(session) { if (session === undefined) talks.clear(); else talks.delete(session); }
  };
}
module.exports = { createKnown };
