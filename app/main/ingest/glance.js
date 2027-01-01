'use strict';
/* 한눈에 보기: 막 먹인 자료가 무엇이고, 언제까지이고, 내가 할 일이 무엇인지 AI를 부르지 않고 바로 읽는다.
   글에 적힌 것만 그대로 보인다. 넘겨짚지 않는다. 애매하면 빼고, 나머지는 AI에게 물을 말로 권한다. */
const { readTodoLine, whenLabel } = require('../care/todoLine');

const LOOK = 60000; // 앞에서 이만큼만 본다. 50ms 안에 끝나게
const MOST = 6;
const LINE = 140; // 이보다 긴 줄은 설명이지 할 일이 아니다
const MARK = /^\s*(?:[-*•▪◦·※>□☐]|\d{1,2}(?:\)|\.(?=\s))|[가-힣](?:\)|\.(?=\s))|\(\d{1,2}\)|[①-⑳])\s*/;
const BOX = /^\s*(?:[-*•]\s*)?(?:\[ \]|□|☐)\s*/;
const HEAD = /^[\s#[<(【■●○▶*-]*(?:할\s?일|해야\s?할\s?(?:일|것)|요청\s?(?:사항|드리는\s?것)|조치\s?(?:사항|할\s?것)|후속\s?(?:조치|작업)|액션\s?아이템|action\s?items?|to-?do|next\s?steps?)[\s\])>】:：*]*$/i;
const ASK = /(?:부탁\s?(?:드립니다|드려요|드릴게요|합니다|해요|해)|요청\s?(?:드립니다|드려요|합니다)|(?:해|하여|보내|알려|남겨|정해|올려|확인해|회신해|검토해|공유해|전달해)?\s?(?:주시기\s?)?바랍니다|(?:주세요|주십시오|주시면\s?됩니다)|요망|해야\s?(?:합니다|함|해요|돼요|한다)|하셔야\s?합니다|회신\s?요망|please\s.+|(?:need|needs) to .+|must .+)\s*[.!~]*\s*$/i;
// 인사말과 늘 붙는 말은 할 일이 아니다
const POLITE = /(?:잘|많은|참고|양해|협조|관심|이해|너그러운|검토에|문의|연락)\s?(?:을|를)?\s?(?:부탁|바랍|주세요|주십시오)|언제든|궁금한|불편|감사|수신\s?거부|본\s?메일|무단|please (?:feel free|note|let me know|do not reply)/i;
const VAGUE = /^(?:아래|첨부|상기|위|본|해당|관련)\s?(?:의\s?)?(?:내용|파일|자료|건|사항|메일|링크)?.{0,8}(?:확인|참고|검토)/; // 무엇을 하라는지 없는 말
const QUOTED = /^\s*(?:-{3,}\s*(?:원본|original|forwarded)|_{10,}|>{1,}\s|on .+ wrote:)/i;
const HEADER = /^\s*(?:보낸\s?사람|받는\s?사람|참조|제목|from|to|cc|subject|sent|date|보낸\s?날짜)\s*[:：]/i;
const PLEASE = String.raw`\s?(?:주시기\s?바랍니다|주세요|주십시오|주시면\s?됩니다)\s*[.!~]*$`;
// "보내 주세요" → "보내기". 그 밖의 "검토해 주세요"는 "검토"만 남긴다
const VERBS = { 보내: '보내', 알려: '알리', 남겨: '남기', 올려: '올리', 골라: '고르', 적어: '적', 맞춰: '맞추', 채워: '채우', 바꿔: '바꾸', 고쳐: '고치', 써: '쓰', 정해: '정하', 전해: '전하', 구해: '구하', 더해: '더하', 챙겨: '챙기', 돌려: '돌리', 넣어: '넣', 지워: '지우', 만들어: '만들' };
const ENDS = [ // 부탁하는 말을 떼고 할 일의 이름만 남긴다
  [/\s*(?:을|를)?\s*(?:꼭|반드시|빠르게|조속히)?\s*(?:부탁\s?(?:드립니다|드려요|드릴게요|합니다|해요|해)|요청\s?(?:드립니다|드려요|합니다)|요망)\s*[.!~]*$/, ''],
  [new RegExp(`(^|\\s)(${Object.keys(VERBS).join('|')})${PLEASE}`), (_, gap, verb) => `${gap}${VERBS[verb]}기`], [new RegExp(`\\s*해${PLEASE}`), ''],
  [/\s(?:하시기|하기)\s*바랍니다\s*[.!~]*$/, ' 하기'], [/\s*(?:하시기|하기)?\s*바랍니다\s*[.!~]*$/, ''], [/\s*해야\s?(?:합니다|함|해요|돼요|한다)\s*[.!~]*$/, ''],
  [/^(?:please|pls\.?)\s+/i, ''], [/^(?:you|we)\s+(?:need|have)\s+to\s+/i, ''], [/^(?:혹시|그리고|또한|추가로|아울러|그럼|번거로우시겠지만|바쁘시겠지만)[,\s]+/, ''], [/(?:을|를)\s*$/, ''], [/[\s.。:,~-]+$/, '']
];

const KINDS = {
  mail: { label: '메일', asks: [['답장 초안', '붙인 메일에 보낼 답장 초안을 써줘.'], ['쉽게 풀기', '붙인 메일을 처음 보는 사람도 알게 쉬운 말로 풀어 줘. 어려운 말은 뜻을 붙여 줘.'], ['3줄 요약', '붙인 메일 핵심만 3줄로 요약해 줘.']] },
  minutes: { label: '회의 기록', asks: [['결정과 할 일', '붙인 회의 기록에서 결정된 것, 누가 무엇을 언제까지 할지, 안 정해진 것을 나눠서 정리해 줘.'], ['공유 메일', '붙인 회의 기록을 참석하지 않은 사람에게 공유할 짧은 메일로 써줘.'], ['3줄 요약', '붙인 회의 기록 핵심만 3줄로 요약해 줘.']] },
  table: { label: '표', asks: [['눈에 띄는 것', '붙인 표에서 유난히 크거나 작은 값, 빠진 칸, 갑자기 바뀐 곳을 찾아서 어느 줄인지와 함께 알려 줘.'], ['한 줄로 말하면', '붙인 표가 말하는 것을 보고할 때 쓸 한두 문장으로 써줘.'], ['표로 정리', '붙인 표에서 중요한 칸만 골라 작은 표로 다시 정리해 줘.']] },
  slides: { label: '발표 자료', asks: [['쪽마다 한 줄', '붙인 발표 자료를 쪽마다 한 줄로 정리해 줘.'], ['예상 질문', '붙인 발표 자료를 들은 사람이 물어볼 만한 질문 다섯 개와 짧은 답을 써줘.'], ['쉽게 풀기', '붙인 발표 자료를 처음 듣는 사람도 알게 쉬운 말로 풀어 줘.']] },
  notice: { label: '안내문', asks: [['나한테 필요한 것만', '붙인 안내문에서 언제, 어디서, 무엇을 해야 하는지만 짧게 뽑아 줘.'], ['쉽게 풀기', '붙인 안내문을 쉬운 말로 풀어 줘.'], ['3줄 요약', '붙인 안내문 핵심만 3줄로 요약해 줘.']] },
  log: { label: '기록(로그)', asks: [['실패한 곳', '붙인 기록에서 실패하거나 경고가 난 곳을 시각과 함께 모으고, 처음 어긋난 곳이 어디인지 알려 줘.'], ['무슨 일이 있었나', '붙인 기록에서 무슨 일이 있었는지 시간 차례로 짧게 설명해 줘.']] },
  english: { label: '영어 글', asks: [['한국어로', '붙인 자료를 자연스러운 한국어로 옮겨줘.'], ['3줄 요약', '붙인 자료 핵심만 한국어 3줄로 요약해 줘.'], ['답장 초안', '붙인 자료에 보낼 영어 답장 초안을 쓰고, 아래에 한국어 뜻을 붙여 줘.']] },
  text: { label: '글', asks: [['3줄 요약', '붙인 자료 핵심만 3줄로 요약해 줘.'], ['쉽게 풀기', '붙인 자료를 처음 보는 사람도 알게 쉬운 말로 풀어 줘. 어려운 말은 뜻을 붙여 줘.'], ['할 일 뽑기', '붙인 자료에서 내가 해야 할 일을 뽑아줘.']] }
};
const asksOf = (rows) => rows.map(([label, prompt]) => ({ label, prompt }));

function kindOf({ title = '', source = '', kind = '' }, text, lines) {
  const name = `${title} ${source}`; const top = lines.slice(0, 12).join('\n'); const some = lines.filter((l) => l.trim()).slice(0, 200);
  const share = (rx) => (some.length ? some.filter((l) => rx.test(l.trimEnd())).length / some.length : 0); // 줄 끝의 빈칸은 떼고 본다
  const letters = (text.slice(0, 4000).match(/[A-Za-z]/g) || []).length; const korean = (text.slice(0, 4000).match(/[가-힣]/g) || []).length;
  const mail = kind === 'mail' || /\.(?:eml|msg)\b/i.test(name) || lines.slice(0, 8).filter((l) => HEADER.test(l)).length >= 2;
  if (!mail && letters > 200 && korean < letters * 0.05 && !/\.(?:xlsx?|xlsm|xlsb|csv|tsv|log)\b/i.test(name) && share(/\t/) < 0.4) return 'english';
  if (mail) return 'mail';
  if (/\.(?:xlsx?|xlsm|xlsb|csv|tsv|ods)\b/i.test(name) || (some.length >= 4 && share(/\t|^\s*\|.+\|/) > 0.6)) return 'table';
  if (/\.log\b/i.test(name) || (some.length >= 5 && share(/^\W{0,3}(?:\d{4}[-/.]\d\d[-/.]\d\d[ T]|\d\d:\d\d:\d\d)|\b(?:ERROR|WARN|INFO|FAIL(?:ED)?)\b/) > 0.5)) return 'log';
  if (/회의\s?(?:록|메모|기록|결과)|minutes/i.test(title) || /(?:^|\n)\W{0,3}(?:참석자|안건|회의\s?일시)\s*[:：]/.test(top)) return 'minutes';
  if (/\.(?:pptx?|pptm|odp)\b/i.test(name)) return 'slides';
  if (/안내|공지|모집|신청\s?기간/.test(title) || /(?:^|\n)\W{0,3}(?:신청\s?(?:기간|방법)|대상|문의처)\s*[:：]/.test(text.slice(0, 3000))) return 'notice';
  return 'text';
}

// "by Friday", "금일 중"을 우리가 읽는 날짜 말로 바꾼다
const WEEK = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' }; const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const BY_EN = /\s*\b(?:by|before|no later than)\s+(?:the\s+)?(?:end of\s+)?(?:(today|eod|tomorrow)|(next\s+)?(mon|tue|wed|thu|fri|sat|sun)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})\/(\d{1,2}))\b/i;
const OFFICE = { 금일: '오늘', 명일: '내일', 금주: '이번 주', 차주: '다음 주' };
const datesOf = (line) => line.replace(/(^|\s)(\d{1,2})\.(\d{1,2})(?=\s?\([일월화수목금토]\))/, '$1$2/$3').replace(/(금일|명일|금주|차주)\s*(?:중|내|까지)(?:으로|에)?/, (_, w) => `${OFFICE[w]}까지`)
  .replace(BY_EN, (_, day, next, week, month, d, m2, d2) => ` (${day ? (/tom/i.test(day) ? '내일' : '오늘') : week ? `${next ? '다음 주 ' : ''}${WEEK[week.toLowerCase()]}요일` : month ? `${MONTHS.indexOf(month.toLowerCase()) + 1}월 ${d}일` : `${m2}월 ${d2}일`}까지)`);

const nameOf = (line) => ENDS.reduce((t, [rx, to]) => t.replace(rx, to), line.trim()).trim();
function tasksIn(lines, { base, customers, kind }) {
  const out = []; let under = false;
  for (const raw of lines) {
    if (out.length >= MOST) break;
    if (QUOTED.test(raw)) break; // 아래는 지난 메일이다
    if (!raw.trim()) { continue; }
    if (HEAD.test(raw) && raw.trim().length <= 30) { under = true; continue; }
    const box = BOX.test(raw); const mark = MARK.test(raw); if (!mark && !box) under = false;
    if (HEADER.test(raw)) continue;
    // 한 줄에 여러 문장이면 문장마다 본다
    const parts = box || under ? [raw] : raw.replace(/([.!])\s+\(/g, ' (').split(/(?<=[가-힣a-z)][.!])\s+(?=[가-힣A-Z0-9"'])/);
    for (const part of parts) {
      const line = part.replace(BOX, '').replace(MARK, '').replace(/[*_`]/g, '').trim();
      if (line.length < 4 || line.length > LINE || POLITE.test(line) || (!box && VAGUE.test(line)) || /\?\s*$/.test(line)) continue;
      const read = readTodoLine(datesOf(line.replace(/[.!~]+$/, '')), { now: base, customers });
      const asked = ASK.test(line.replace(/\s*\([^)]{1,20}\)$/, '')) && kind !== 'notice';
      const dated = Boolean(read.due) && /까지|안에|내로|기한|마감|\(~/.test(line);
      if (!(box || under || asked || (dated && (mark || /까지\s*\S{2,}/.test(line) && !/(?:습니다|입니다|였다|했다|된다)[.]?$/.test(line))))) continue;
      const title = nameOf(read.title).slice(0, 80);
      if (title.length < 2 || out.some((t) => t.title === title)) continue;
      out.push({ title, due: read.due, customer: read.customer });
      if (out.length >= MOST) break;
    }
  }
  return out;
}

// feed: 먹인 자료. now: 지금. customers: 아는 고객 이름. have: 지금 있는 할 일. 이 자료에서 이미 담은 것은 다시 권하지 않는다
function glance(feed, { now = new Date(), customers = [], have = [] } = {}) {
  const text = String(feed?.text || '').slice(0, LOOK); const lines = text.split(/\r?\n/);
  const kind = kindOf(feed || {}, text, lines);
  const sent = new Date(feed?.meta?.date || NaN); const base = Number.isNaN(+sent) || sent > now ? now : sent; // "내일까지"는 메일을 보낸 날의 내일이다
  const mine = new Set(have.filter((t) => feed?.id && t.feedId === feed.id).map((t) => t.title));
  const all = (kind === 'table' || kind === 'log' ? [] : tasksIn(lines, { base, customers, kind })).map((t) => ({ ...t, when: t.due ? whenLabel(t.due) : '', late: Boolean(t.due) && new Date(t.due) < now && new Date(t.due).toDateString() !== now.toDateString() }));
  const todos = all.filter((t) => !mine.has(t.title)); const next = soonest(todos);
  const rows = lines.filter((l) => l.trim()).length; const size = String(feed?.text || '').replace(/\s/g, '').length;
  const facts = [kind === 'table' ? `${rows.toLocaleString('ko-KR')}줄` : size > 1200 ? `읽는 데 ${Math.max(2, Math.round(size / 600))}분쯤` : '', next ? `가장 가까운 기한 ${next.when}` : ''].filter(Boolean);
  return { kind, label: KINDS[kind].label, facts, todos, taken: all.length - todos.length, asks: asksOf(KINDS[kind].asks) };
}
const soonest = (todos) => todos.filter((t) => t.due && !t.late).sort((a, b) => a.due.localeCompare(b.due))[0];
// 말풍선에 붙일 한마디. 찾은 것이 없으면 아무 말도 하지 않는다
function glanceLine(g, polite = false) {
  if (!g.todos.length) return '';
  const next = soonest(g.todos);
  return `할 일로 보이는 것이 ${g.todos.length}개 있어${polite ? '요' : ''}.${next ? ` 가장 급한 건 ${next.when}까지${polite ? '예요' : '야'}.` : ''}`;
}
module.exports = { glance, glanceLine, KINDS };
