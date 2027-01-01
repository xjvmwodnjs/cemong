'use strict';
// 자료가 들어오는 문에서 하는 두 가지: 업무가 아닌 사적인 자료는 아예 안 받고, 보낸 사람은 누구인지 대신 어디 소속인지만 남긴다.
const path = require('node:path');
const { createHash } = require('node:crypto');
const { looksLikePerson, ORG_EN } = require('./names');
const { clean, tag, HAS_MASK } = require('./clean');

// 제목에 있으면 그것만으로 사적인 자료로 보는 말. 회사가 모두에게 보내는 안내("건강검진 안내")도 과제·업무 자료가 아니므로 받지 않는다.
const TITLE = /급여\s?(?:명세|내역|이체|지급)|월급|연봉|성과급|상여금?|인센티브\s?(?:지급|내역)|연말정산|원천징수|퇴직금|인사\s?(?:평가|고과|기록|카드)|업적\s?평가|역량\s?평가\s?결과|고과\s?(?:결과|면담)|평가\s?면담|징계|경고장|시말서|건강\s?검진|건강\s?진단|진단서|처방전|소견서|진료|병가|산재\s?신청|심리\s?상담|상담실|마음\s?건강|노조|노동조합|쟁의|(?<!(?:로트|설비|장비|공정|제품|부품|금형|자재|웨이퍼|변경|개정|수정|정비|교체|수리|점검|관리|보전|교정)\s?)이력서|자기소개서|경력기술서|면접\s?(?:평가|결과|일정)|지원자\s?(?:평가|명단)|채용\s?(?:결과|확정|면접)|(?<![가-힣])부고(?![객가-힣])|부친상|모친상|빙부상|빙모상|조의금|축의금|경조(?:사|금|휴가)|청첩장|결혼식|돌잔치|육아\s?휴직|출산\s?휴가|난임|(?<!(?:장비|기기|도서|비품|공구)\s?)대출(?!\s?(?:장비|기기|대장|이력))|신용\s?(?:등급|조회)|개인\s?회생|압류|가족\s?관계|등본|초본|인감|학자금|의료비|보험금|신분증\s?사본|여권\s?사본|통장\s?사본|고충\s?(?:상담|신고|처리)|성희롱|괴롭힘|\b(?:payslip|salary|payroll|resume|curriculum vitae|medical (?:record|certificate)|performance review|disciplinary)\b/i;
// 본문에서는 업무 글에 스치듯 나올 수 있어, 서류 이름처럼 뚜렷한 말이 있거나 서로 다른 말이 셋 넘게 있을 때만 사적인 자료로 본다.
const BODY = /급여\s?명세서|연봉\s?계약서|근로\s?계약서|근로소득\s?원천징수|가족관계\s?증명서|주민등록\s?(?:등본|초본)|건강검진\s?결과|진단서를?\s?(?:첨부|제출)|징계\s?(?:위원회|의결|통보)|인사\s?평가\s?결과|고과\s?등급|자기소개서|처방전|심리\s?상담\s?(?:결과|기록)|지급\s?총액.{0,200}공제\s?총액|실\s?수령액|본인\s?부담금/s;
const WEAK = /급여|연봉|성과급|고과|징계|병가|진료|수술|입원|우울|이혼|임신|대출|신용등급|노조|가족관계|부친|모친|배우자|자녀|종교|장애\s?등급|범죄\s?경력|면접관|지원자|합격자/g;

function isPrivate({ title = '', text = '' } = {}) {
  const head = String(title);
  const body = String(text).slice(0, 20000);
  // 붙여넣은 글에는 제목이 없어 첫 줄과 "제목:" 줄을 제목으로 본다.
  const first = `${body.split('\n', 1)[0].slice(0, 80)}\n${/^(?:제목|subject)\s*[:：]\s*(.{0,150})$/im.exec(body)?.[1] || ''}`;
  if (TITLE.test(head) || TITLE.test(first) || BODY.test(body)) return true;
  return new Set(body.match(WEAK) || []).size >= 3;
}
// 사적인 서류를 그대로 옮긴 글인가. "급여 명세서 어디서 봐?" 같은 짧은 물음은 아니고, 금액이나 여러 줄의 내용이 따라오면 그렇다.
const MONEY = /\d[\d,.]{0,20}\s{0,3}(?:[만천백]\s?){0,3}(?:원|억)/;
function isPrivateDoc(value) {
  const text = String(value ?? '').slice(0, 20000).trim();
  return isPrivate({ text }) && (text.length >= 200 || MONEY.test(text) || /\n[^\n]*\d/.test(text));
}
// 창·클립보드·사내 서버에서 읽어 온 것 가운데 사적인 것은 AI에게도 주지 않는다. 목록이면 그 줄만 뺀다.
const NOT_READ = '(업무가 아닌 사적인 자료라 읽지 않았다. 내용을 짐작하거나 다시 읽지 말고, 사적인 자료라 보지 않았다고 답할 것.)';
const headOf = (v) => ['title', 'subject', 'name', 'summary', '제목'].map((k) => v[k]).filter((x) => typeof x === 'string').join('\n');
function withoutPrivate(value, depth = 0) {
  if (typeof value === 'string') {
    // 사내 서버의 목록은 <자료> 안에 JSON 글자로 들어온다. 풀어서 줄마다 본 뒤 다시 싼다.
    const m = depth ? null : /^(<자료 제목="[^"]*">\n)([[{][\s\S]*)(\n<\/자료>)$/.exec(value);
    if (m) try { return m[1] + JSON.stringify(withoutPrivate(JSON.parse(m[2]), 1)) + m[3]; } catch { /* JSON이 아니면 글로 본다 */ }
    return isPrivate({ title: /제목="([^"]*)"/.exec(value.slice(0, 500))?.[1], text: `\n${value}` }) ? NOT_READ : value;
  }
  if (!value || typeof value !== 'object' || depth > 12) return value;
  if (Array.isArray(value)) return value.filter((v) => !(v && typeof v === 'object' && TITLE.test(headOf(v)))).map((v) => withoutPrivate(v, depth + 1));
  if (TITLE.test(headOf(value))) return NOT_READ;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutPrivate(v, depth + 1)]));
}
/* 웹 페이지 한 장({ title, lines }, 줄 속의 누를 수 있는 것은 "#3 [링크] 이름" 꼴). 급여 명세서 같은 서류면 통째로 안 읽고(blocked), 포털이나 메일함처럼 그런 말이 섞였을 뿐이면 그 줄만 뺀다.
   "급여명세서 조회" 같은 짧은 메뉴 이름은 길을 찾는 데 필요하고 내용이 아니라서 둔다 */
const CONTROL = /#\d+ \[[^\]]{1,12}\] [^#]*/g;
function cleanPage({ title = '', lines = [] } = {}) {
  const plain = lines.map((l) => l.replace(CONTROL, ' ').trim()); const own = (l) => TITLE.test(l) || BODY.test(l);
  const head = [title, ...lines.filter((l) => l.startsWith('## ')).slice(0, 2)].join('\n'); const text = plain.filter(Boolean).join('\n').slice(0, 20000);
  const said = plain.filter((l) => l.match(WEAK)); const many = new Set(text.match(WEAK) || []).size >= 3 && said.length * 4 >= plain.filter(Boolean).length;
  if (TITLE.test(head) || (BODY.test(text) && MONEY.test(text)) || many) return { blocked: true, lines: [NOT_READ] };
  const short = (c) => { const name = c.replace(/^#\d+ \[[^\]]+\] /, '').trim(); return name.length <= 14 && !/\d/.test(name); };
  return { blocked: false, lines: lines.map((l, n) => (!own(l) ? l : own(plain[n]) ? '' : l.replace(CONTROL, (c) => (own(c) && !short(c) ? '' : c)).trim())).filter((l) => l.replace(/[|\s]/g, '')) };
}
const WORKING = '(?<!(?:고객사?[A-Z]?|기술|업무|제품|영업|업체|협력사|견적|구매|사양|품질|수주|설비|장비|공정|납기)\\s?)'; // "고객 상담", "기술 면담"은 일이다
const PRIVATE_EVENT = new RegExp(`${WORKING}(?:상담|면담)|(?<![가-힣])아이(?=$|[\\s들랑와의를가는])|병원(?!\\s?(?:고객|납품|설비|장비|시스템))|학교(?!\\s?(?:산학|협력|연구))|${/진료|치과|한의원|검진|면접|결혼|돌잔치|장례|제사|생일|기일|가족|육아|자녀|어린이집|은행|대출|이사\s?(?:날|준비|견적)|부동산|개인\s?(?:일정|용무|사정)|연애|소개팅/.source}`);
const LEAVE = /휴가|연차|반차|휴무|재택/; // 근태는 낱말만 남긴다. 출장과 외근은 업무라 이름만 빼고 둔다
// 일정은 시간이 비었는지가 중요해서 지우지 않고, 사적인 것은 제목과 내용을 뺀 "개인 일정"으로만 남긴다.
function cleanEvent(event, options = {}) {
  if (PRIVATE_EVENT.test(event.title || '') || isPrivate(event)) return { ...event, title: '개인 일정', place: '', people: '', text: '' };
  const one = (v) => clean(v, options).text;
  return { ...event, title: LEAVE.test(event.title || '') ? `${LEAVE.exec(event.title)[0]}` : one(event.title), place: one(event.place), people: attendees(event.people), text: one(event.text) };
}

const PUBLIC_MAIL = /^(?:gmail|naver|daum|hanmail|kakao|nate|outlook|hotmail|live|yahoo|icloud|me|qq|163|proton(?:mail)?)\./i;
/* 보낸 사람 칸을 { label, mine }으로. label에는 이름과 메일 주소가 들어가지 않는다. 내가 보낸 것이면 '나'.
   "김철수 책임/설비팀 <a@customer.example>" → 설비팀, "John Smith <j@customer.example>" → customer.example 담당자, "고객A" → 고객A */
function sender(from, { name = '' } = {}) {
  const raw = String(from || '').slice(0, 500).trim();
  if (!raw) return { label: '', mine: false };
  if (String(name).trim().length >= 2 && raw.includes(String(name).trim())) return { label: '나', mine: true };
  const domain = /@([\w.-]+\.[a-z]{2,})/i.exec(raw)?.[1].toLowerCase() || '';
  const shown = raw.replace(/<[^<>]*>|\S+@\S+/g, ' ').replace(/["']/g, ' ').trim();
  // 이름은 소문자나 대문자로만 적기도 한다("emily carter", "WEI ZHANG"). 조직을 뜻하는 말이 없는 영어는 사람으로 본다.
  const latin = /^[A-Za-z][A-Za-z.'-]*(?:[ ,]+[A-Za-z][A-Za-z.'-]*){0,3}$/.test(shown) && !ORG_EN.test(shown) && (domain || /\s/.test(shown));
  if (shown && !latin && !looksLikePerson(shown) && !clean(shown, { label: true }).hits.length) return { label: shown.slice(0, 60), mine: false }; // 사람 이름이 없는 "고객A 담당"은 그대로
  const parts = shown.split(/[/|,()[\]·]+|\s{2,}/).map((v) => v.trim()).filter(Boolean);
  const org = parts.map((p) => p.split(/\s+/).filter((w) => /(?:팀|그룹|파트|센터|부문|연구소|사업부|본부|실|고객[A-Z가-힣]?|업체[A-Z]?|\bteam|\bdept\.?|\bgroup)$/i.test(w) && !looksLikePerson(w)).join(' ')).filter(Boolean);
  if (org.length) return { label: [...new Set(org)].join(' ').slice(0, 60), mine: false };
  if (domain) return { label: PUBLIC_MAIL.test(domain) ? '외부 담당자' : `${domain} 담당자`, mine: false };
  return { label: '담당자', mine: false };
}
// 참석자는 부서·업체 이름과 사람 수만 남긴다.
function attendees(people) {
  const all = String(people || '').slice(0, 20000).split(/[,;\n]+/).map((v) => v.trim()).filter(Boolean);
  if (!all.length) return '';
  const labels = [...new Set(all.map((v) => sender(v).label).filter((v) => v && v !== '담당자' && !/ 담당자$/.test(v)))];
  const others = [...new Set(all.map((v) => sender(v).label).filter((v) => / 담당자$/.test(v)))];
  if (all.length === 1) return labels[0] || others[0] || '1명';
  return `${[...labels, ...others].slice(0, 8).join(', ')}${labels.length + others.length ? ' ' : ''}(${all.length}명)`;
}

const isTag = (v) => /^[\da-f]{24}$/.test(v);
const toTag = (v) => (isTag(v) ? v : tag(v));

// 자료의 부가 정보. 받는 사람과 첨부 이름은 버리고, 보낸 사람은 소속만 남긴다.
function cleanMeta(meta, { name = '', options = {} } = {}) {
  const from = sender(meta.from, { name });
  const one = (v, size) => clean(String(v), options).text.slice(0, size);
  const url = String(meta.url || '');
  let plain = url;
  try { plain = decodeURIComponent(url); } catch { /* 잘못 적힌 주소는 그대로 본다 */ }
  return {
    ...(meta.sync ? { sync: one(meta.sync, 80) } : {}),
    ...(meta.externalId ? { externalId: toTag(String(meta.externalId)) } : {}),
    ...(from.label ? { from: from.label } : {}),
    ...(from.mine || meta.mine === true ? { mine: true } : {}), ...(meta.practice === true ? { practice: true } : {}),
    ...(meta.date ? { date: one(meta.date, 60) } : {}),
    ...(url && !clean(`${url}\n${plain}`, options).hits.length ? { url: url.slice(0, 1000) } : {}),
    ...(Array.isArray(meta.attachments) ? { attachments: meta.attachments.length } : Number.isInteger(meta.attachments) ? { attachments: meta.attachments } : {}),
    ...(meta.hash ? { hash: String(meta.hash) } : {})
  };
}
// 같은 자료인지 가리는 지문. 가린 글로 만들어 지문에서 원래 값을 짐작할 수 없게 한다.
// 가려서 똑같아진 글("[이름]님 점검 요청")은 제목까지 같아야 같은 자료로 본다.
const fingerprint = (meta, text, title = '') => createHash('sha256').update((meta.sync && meta.externalId ? `${meta.sync}\n${meta.externalId}\n` : '') + (HAS_MASK.test(text) ? `${title}\n` : '') + text).digest('hex');
const sourceName = (source) => (/[\\/]/.test(String(source)) && !/^https?:/i.test(source) ? path.win32.basename(String(source)) : String(source));

module.exports = { isPrivate, isPrivateDoc, withoutPrivate, cleanPage, cleanEvent, sender, attendees, cleanMeta, fingerprint, sourceName, toTag };
