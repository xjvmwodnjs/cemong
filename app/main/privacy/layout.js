'use strict';
// 글의 생김새로 찾는 개인정보. 표는 머리글 칸이 "성명"·"사번"이면 그 아래 칸이 모두 값이고, 대화록은 "이름: 말"처럼 줄머리가 사람이다.
// 값 하나만 봐서는 알 수 없는 것(여덟 자리 사번, 드문 이름)을 칸의 뜻으로 알아본다.

const PEOPLE = '이름|담당(?:자|엔지니어)?|[정부]담당자?|작성자?|접수자|요청자|신청자|승인자|검토자|확인자|점검자|작업자|측정자|발표자|참석자?|참가자|보고자|등록자|문의자|수령인|수령자|인수자|인계자|책임자|관리자|대상자|근무자|교육생|서명자?|예금주|방문자|동행자|수신자?|발신자?|보낸\\s?사람|받는\\s?사람|name|owner|assignee|author|requester|reviewer|approver|contact|attendees?|pic';
const digits = (v) => v.replace(/\D/g, '').length;
const only = (pattern, min, max) => (v) => pattern.test(v) && digits(v) >= min && digits(v) <= max;
// [종류, 머리글, 그 칸의 값인가]. 이름 칸은 names.js가 마저 본다. 첫 줄은 사람 말고는 올 수 없는 칸이다.
const COLUMNS = [
  ['이름', /^(?:성명|성함|직원명|사원명|full name)$/i, null],
  ['이름', new RegExp(`^(?:${PEOPLE})$`, 'i'), null],
  ['전화번호', /^(?:연락처|(?:비상\s?)?전화(?:\s?번호)?|휴대폰(?:\s?번호)?|휴대전화|핸드폰(?:\s?번호)?|내선(?:\s?번호)?|직통|phone(?: number)?|mobile|tel|cell|ext\.?)$/i, only(/^\+?[\d() .-]{3,20}$/, 3, 15)],
  ['생년월일', /^(?:생년월일|생일|출생일?|birth\s?(?:day|date)|date of birth|dob)$/i, only(/^[\d년월일 ./-]{4,16}$/, 3, 8)],
  ['사번', /^(?:사번|사원\s?번호|직원\s?번호|employee\s?(?:id|no\.?|number)|emp\.?\s?(?:id|no\.?))$/i, only(/^[A-Za-z]{0,4}-?[\d-]{3,14}$/, 3, 12)],
  ['주민번호', /^(?:주민(?:등록)?\s?번호|외국인\s?등록\s?번호)$/, only(/^[\d*xX●-]{6,14}$/, 6, 13)],
  ['계좌번호', /^(?:계좌(?:\s?번호)?|입금\s?계좌|account(?: number)?)$/i, (v) => digits(v) >= 9 && digits(v) <= 24],
  ['여권번호', /^(?:여권(?:\s?번호)?|passport(?: no\.?| number)?)$/i, only(/^[A-Za-z]{1,2}[\dA-Za-z]{6,9}$/, 5, 9)],
  ['운전면허', /^(?:운전)?면허(?:\s?번호)?$/, only(/^[\d-]{8,16}$/, 8, 14)],
  ['카드번호', /^(?:법인|신용|결제)?\s?카드(?:\s?번호)?$|^결제\s?수단$/, only(/^[\d*xX● -]{12,24}$/, 4, 19)],
  ['차량번호', /^(?:차량|차)\s?번호$|^번호판$/, (v) => /\d{2,3}\s?[가-힣]\s?\d{4}/.test(v)],
  ['주소', /^(?:(?:자택|집|거주|배송|수령)\s?)?주소$|^(?:거주지|배송지|본적)$/, (v) => /[가-힣]/.test(v) && /[시군구읍면동리로길가]\s?\d/.test(v)],
  ['비밀번호', /^(?:비밀번호|패스워드|비번|password|passwd)$/i, (v) => v.length >= 4 && /[A-Za-z\d]/.test(v) && !/\s/.test(v)]
];
const columnOf = (cell) => { const v = cell.replace(/[*:：]|\([^)]{0,12}\)/g, '').trim(); return v && v.length <= 16 ? COLUMNS.find(([, head]) => head.test(v)) : undefined; };

const SPLITS = [/\|/g, /\t/g, /,/g, /;/g, / {2,}/g];
function cellsOf(line, split) {
  const cells = [];
  let from = 0;
  const push = (to) => { const raw = line.slice(from, to); const lead = raw.length - raw.trimStart().length; const quoted = /^\s*"/.test(raw) ? 1 : 0; cells.push({ at: from + lead + quoted, v: raw.trim().replace(/^"|"$/g, '') }); };
  for (const m of line.matchAll(split)) { push(m.index); from = m.index + m[0].length; }
  push(line.length);
  if (split === SPLITS[0]) { if (cells[0]?.v === '') cells.shift(); if (cells.at(-1)?.v === '') cells.pop(); }
  return cells;
}

// 표에서 값이 든 칸을 { type, at, v }로 준다. 옆으로 적은 표(| 성명 | 이름 |)도 본다.
function findCells(text) {
  const out = [];
  const take = (column, cell) => { if (column && cell?.v && cell.v.length <= 80 && (!column[2] || column[2](cell.v))) out.push({ type: column[0], at: cell.at, v: cell.v, sure: column === COLUMNS[0] }); };
  let head = null; // 지금 표의 머리글: 나눈 방법과 칸의 뜻
  let at = 0;
  for (const line of text.split('\n')) {
    const start = at;
    at += line.length + 1;
    if (!line.trim() || line.length > 2000) { head = null; continue; }
    const shift = (cells) => cells.map((c) => ({ at: c.at + start, v: c.v }));
    let made = null;
    for (const split of SPLITS) {
      split.lastIndex = 0;
      if (!split.test(line)) continue;
      split.lastIndex = 0;
      const cells = shift(cellsOf(line, split));
      const columns = cells.map((c) => columnOf(c.v));
      // 쉼표 표는 문장과 헷갈리므로 머리글이 모두 짧은 낱말일 때만 본다.
      if (cells.length >= 2 && columns.some(Boolean) && (split === SPLITS[0] || split === SPLITS[1] || cells.every((c) => c.v.length <= 14 && !/[.?!]$/.test(c.v)))) { made = { split, cells, columns }; break; }
    }
    if (made) {
      made.cells.forEach((c, i) => { if (made.columns[i] && !made.columns[i + 1]) take(made.columns[i], made.cells[i + 1]); });
      head = made;
      continue;
    }
    if (!head) continue;
    head.split.lastIndex = 0;
    const cells = shift(cellsOf(line, head.split));
    if (cells.length < 2 || (head.split !== SPLITS[0] && head.split !== SPLITS[1] && cells.length !== head.cells.length)) { head = null; continue; }
    cells.forEach((c, i) => take(head.columns[i], c));
  }
  return out;
}

// 대화록의 줄머리. sure는 시각이 붙은 메신저 꼴, 나머지는 말처럼 끝나는 줄이 둘 이상일 때만 이름 후보로 준다.
const TIME = '(?:오전|오후|AM|PM)?[ \\t]?\\d{1,2}:\\d{2}(?::\\d{2})?(?:[ \\t]?[AP]M)?';
const STAMP = new RegExp(`^[ \\t]*(?:\\[([가-힣]{2,4})\\][ \\t]*\\[${TIME}\\]|([가-힣]{2,4})[ \\t]*(?:[,(\\[][ \\t]*)?(?:\\d{4}[-./]\\d{1,2}[-./]\\d{1,2}[ \\t]*)?${TIME}[)\\]]?[ \\t]*(?=$|[:：]))`, 'gmd');
const TALK = /^[ \t]*(?:\[[^\]\n]{1,20}\][ \t]*|\(?(?:오전|오후)?[ \t]?\d{1,2}:\d{2}\)?[ \t]*)?([가-힣]{2,4})[ \t]*[:：][ \t]*(\S[^\n]{0,400})$/gmd;
const SPOKEN = /(?:요|죠|까|니다|네|음|어|야|지|래|게|자|ㅋ|ㅎ|ㅠ|넵|넹)[ \t]*[.?!~…^)]*[ \t]*$/;
function findSpeakers(text) {
  const out = [];
  for (const m of text.matchAll(STAMP)) { const i = m[1] ? 1 : 2; out.push({ at: m.indices[i][0], v: m[i], sure: true }); }
  const lines = [...text.matchAll(TALK)];
  const spoken = lines.filter((m) => SPOKEN.test(m[2]));
  if (spoken.length >= 2 && spoken.length * 2 >= lines.length) for (const m of spoken) out.push({ at: m.indices[1][0], v: m[1], sure: false });
  return out;
}

module.exports = { findCells, findSpeakers };
