'use strict';
// 개인정보와 비밀값의 모양. 저장, AI에 보내기, 팀 공유가 모두 이 표 하나를 쓴다. 이름은 모양이 없어 names.js가 따로 찾는다.
// 느슨하게 고치지 않는다. 업무 글이 잘못 가려지면 예외를 좁게 더하고 tests/privacy-rules.test.js에 그 문장을 넣는다.
const { isIP } = require('node:net');

// 체크섬이 맞는 숫자열만 카드번호로 취급한다. 붙여 쓴 숫자는 시각이나 로트 번호와 헷갈려서 카드 앞자리까지 본다.
function isCard(value) {
  const digits = value.replace(/\D/g, '');
  if (!/^[1-9]\d{12,18}$/.test(digits)) return false;
  if (digits === value && !/^(?:4\d{12}(?:\d{3}){0,2}|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|3[0568]\d{12,14}|6\d{15,18}|9\d{15})$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const digit = Number(digits[i]) * ((digits.length - i) % 2 === 0 ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

// 버전처럼 점으로 이어진 숫자도 있어서 IPv4 형식과 사설 대역을 함께 확인한다.
function isPrivateIp(value) {
  const version = isIP(value);
  if (version === 6) return /^(?:f[cd]|fe[89ab]|::1$)/i.test(value);
  if (version !== 4) return false;
  const [a, b] = value.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 169 && b === 254);
}

// 호스트의 종류를 판정할 때 URL 경로나 쿼리의 문자열은 보지 않는다.
function isInternalUrl(value) {
  try {
    const { hostname } = new URL(value);
    const host = hostname.replace(/^\[|\]$|\.$/g, '');
    return Boolean(isIP(host)) || /\.(?:internal|local|corp)$/i.test(host);
  } catch {
    return false;
  }
}

// 'bearer of', 'SK-2026', 'key=2026-12-23' 같은 일반 표기는 토큰으로 보지 않는다.
function isToken(value) {
  const bearer = value.match(/^Bearer[ \t]+(.+)$/i);
  if (bearer) return bearer[1].length >= 16 || (bearer[1].length >= 8 && /[\d._+/=]/.test(bearer[1]));
  if (/^sk-/i.test(value)) return value.startsWith('sk-') && value.length >= 11;
  return !/^key\s*=\s*\d{4}-\d{2}-\d{2}$/i.test(value);
}
// 내 PC에만 남는 업무 글의 'key = 3' 같은 식은 비밀값이 아니다. 길고 글자와 숫자가 섞인 것만 가린다.
const isLongKey = (value) => isToken(value) && (!/^key\s*=/i.test(value) || /^key\s*=\s*["']?(?=[^"']*\d)(?=[^"']*[a-z])[^"']{12,}/i.test(value));
// 열쇠 칸의 값. 다른 변수의 이름(SECRET_KEY_V2, lot_id_2026)을 적은 것은 비밀값이 아니다.
const isKeyValue = (v) => /\d/.test(v) && /[a-z]/i.test(v) && !/^[a-z]+(?:_[a-z0-9]+)+$/i.test(v);
const digitsBetween = (min, max) => (value) => { const n = value.replace(/\D/g, '').length; return n >= min && n <= max; };

const CITY = '수원|성남|의정부|안양|부천|광명|평택|동두천|안산|고양|과천|구리|남양주|오산|시흥|군포|의왕|하남|용인|파주|이천|안성|김포|화성|광주|양주|포천|여주|춘천|원주|강릉|동해|태백|속초|삼척|청주|충주|제천|천안|공주|보령|아산|서산|논산|계룡|당진|전주|군산|익산|정읍|남원|김제|목포|여수|순천|나주|광양|포항|경주|김천|안동|구미|영주|영천|상주|문경|경산|창원|진주|통영|사천|김해|밀양|거제|양산|제주|서귀포';
const PROVINCE = '서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|충청[남북]도|전라[남북]도|경상[남북]도';
const SEOUL = '종로|중|용산|성동|광진|동대문|중랑|성북|강북|도봉|노원|은평|서대문|마포|양천|강서|구로|금천|영등포|동작|관악|서초|강남|송파|강동';
const STREET = /[가-힣\d]{1,10}(?:대로|로|길|동|읍|면|리|가)[ \t]{0,8}(?:\d{1,5}번?길[ \t]{0,8})?\d{1,5}(?:-\d{1,5})?(?:번지)?(?![\d-]|[ \t]{0,8}(?:건|개|차|시|일|분|월|주|회|명|종|단계|장|%))/.source;
const HOUSE = /(?:[ ,]{0,8}[가-힣A-Za-z\d]{0,15}(?:아파트|빌라|오피스텔|타워|자이|래미안|푸르지오|힐스테이트))?(?:[ ,]{0,8}\d{1,4}[ \t]{0,8}동)?(?:[ ,]{0,8}\d{1,4}[ \t]{0,8}(?:층|호))?/.source;
const ADDRESS = `(?<![가-힣])(?:(?:${PROVINCE})(?:특별자치시|특별자치도|특별시|광역시|도|시)?\\s+(?:[가-힣]{1,5}[시군구]\\s+){0,2}|(?:${CITY})시\\s+(?:[가-힣]{1,4}[구읍면동]\\s+){0,2}|(?:${SEOUL})구\\s+)(?:[가-힣\\d]{1,8}[읍면동리]\\s+)?${STREET}${HOUSE}`;
// 12 Sample Street, Townville, TV1 2AB
const ABROAD = /(?<![\w.-])\d{1,5}[A-Z]?\s+(?:[A-Z][a-z]{1,20}\s+){1,3}(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Boulevard|Blvd\.?|(?:Drive|Dr\.|Lane|Ln\.|Court|Way|Place)(?=,\s*[A-Z]))(?![A-Za-z])(?:,\s*[A-Z\d][A-Za-z\d .-]{1,24}){0,4}/g;
const NUM = /(?:번호|no\.?|number|#)?[ \t]{0,8}(?:은|는|이|가)?[ \t]{0,8}[:.=]?[ \t]{0,8}/.source;
const PASS = /(?<![가-힣\w])(?:비밀번호|패스워드|비번|암호|password|passwd|pwd|pw)(?!\w)/i.source;
const MONEY = /(?:(?:[₩$€£¥]|USD|KRW|EUR|JPY|GBP)[ \t]{0,4})?\d{1,18}(?:[,.]\d{1,3}){0,6}(?:[ \t]{0,3}[억만천백십](?:[ \t]{0,3}\d{1,4})?){0,5}(?:[ \t]{0,3}(?:원|달러))?/.source;
const CARD_LABEL = /(?:카드[ \t]?번호|\bcard[ _-]?(?:number|no\.?))[ \t]{0,8}(?:은|는)?[ \t]{0,8}(?:[:=][ \t]{0,8})?/.source;
const WORK_ID = /(?<![\w가-힣])(?:LOT|랏|장비[ \t]?번호|설비[ \t]?번호|WO|Wafer|부품[ \t]?번호|P\/N)[ \t]{0,8}(?:[:=#][ \t]{0,8})?$/i;
const PRIVATE_ID = /주민(?:등록)?[ \t]?번호|카드[ \t]?번호|면허|\b(?:RRN|SSN|card[ _-]?(?:no|number)|licen[cs]e)\b/i;
const EXPIRY_SPEC = /^[ \t]{0,8}\((?:접착제|수지|자재|소재|부품|장비|설비|제품|공정|시험)[^)\r\n]{0,30}규격[ \t]{0,4}\)/;

// 바로 앞 업무 표시가 있어도 같은 줄에서 개인정보 번호를 먼저 밝혔으면 가린다.
function workNumbers(text) {
  let start = -1;
  let end = -1;
  let privateAt = Infinity;
  return (at, raw, expiry = false) => {
    const work = expiry ? EXPIRY_SPEC.test(text.slice(at + raw.length, at + raw.length + 60))
      : WORK_ID.test(text.slice(Math.max(0, at - 36), at));
    if (!work) return false;
    if (at < start || at >= end || start === -1) {
      start = text.lastIndexOf('\n', at - 1) + 1;
      end = text.indexOf('\n', at);
      if (end < 0) end = text.length;
      const label = PRIVATE_ID.exec(text.slice(start, end));
      privateAt = label ? start + label.index : Infinity;
    }
    return privateAt >= at;
  };
}

// [종류, 모양, 확인, { where, tail }]. where가 team이면 팀에 나갈 때만 가린다(사내 주소는 내 PC에서는 업무 자료다).
// tail이면 이름표("계좌번호:")는 남기고 잡힌 묶음만 가린다. atHome은 내 PC에 저장할 때 대신 쓰는 확인이다.
const RULES = [
  // 개인 열쇠 묶음은 끝 표시가 잘려 나갔어도 거기서부터 모두 가린다
  ['토큰', /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,20000}?(?:-----END [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----|$)/g],
  ['비밀번호', /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/"'<>]{0,64}:([^\s@/"'<>]{1,128})@/gi, null, { tail: true, inUrl: true }], // 주소 속의 비밀번호(postgres://app:비밀번호@서버)
  ['비밀번호', /(?:비밀번호|패스워드|비번|암호|password|passwd|pwd)["'][ \t]*[:=][ \t]*(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s"'[\],;]+)/gi], // 기존 JSON 칸의 가림 모양
  ['비밀번호', new RegExp(String.raw`${PASS}[ \t]{0,8}(?:는|은|이|가)?[ \t]{0,8}[:=][ \t]{0,8}(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'[\],;|]+))`, 'gi'), null, { tail: true }],
  ['비밀번호', new RegExp(String.raw`${PASS}(?:[ \t]{1,8}is|(?:[ \t]?(?:초기[ \t]?값|초기|임시|기본[ \t]?값))?[ \t]{0,8}(?:는|은|이|가|를|을)?)[ \t]{1,8}["']?([^\s"'[\],;|]{4,80})(?=["'\s,;|\]]|$)(?![ \t]{0,3}(?:비트|bits?\b|자리|회|개|종))`, 'gi'), (v) => /^\d{4,}$/.test(v) || (/[a-z]/i.test(v) && /\d/.test(v) && !/^(?:AES|SHA|MD5|RSA|HMAC|v?\d+\.)/i.test(v)), { tail: true }],
  ['비밀번호', /(?<![\w가-힣])(?:PIN|핀)(?:(?:[ \t]?번호)?[ \t]{0,8}(?:은|는)?[ \t]{0,8}[:=][ \t]{0,8}|(?:[ \t]?번호)?(?:은|는)[ \t]{1,8}|[ \t]?번호[ \t]{1,8})["']?(\d{4,12})(?![\w가-힣]|[ \t]{0,8}(?:전압|단자|볼트|개|[mk]?[vV]\b))/gi, null, { tail: true }],
  ['금액', new RegExp(String.raw`(?<![가-힣\w])(?:급여|연봉|월급|성과급|상여금?|퇴직금|실[ \t]?수령액|기본급|월[ \t]?지급액|salary)(?:[ \t]?(?:은|는|이|가))?(?:[ \t]{0,8}[:=][ \t]{0,8}|[ \t]{1,8})(${MONEY})(?![\d-]|[,.]\d|[ \t]{0,3}[%/억만천백십원])`, 'gi'), null, { tail: true }],
  ['금액', /(?:급여|연봉|월급|성과급|상여금?|퇴직금|실\s?수령액|기본급|월\s?지급액)[^\d\n]{0,20}(\d[\d,.]*\s*(?:만\s?|천\s?|백\s?)*(?:원|억))/g, null, { tail: true }], // 사이에 다른 말이 낀 문장
  ['건강정보', /(?<![가-힣])(?:진단명|알레르기)[ \t]{0,8}[:=][ \t]{0,8}([^\s;|[\]][^;\r\n|[\]]{0,79}?)(?=[ \t]{0,8}(?:[;\r\n|[\]]|$))/g, null, { tail: true }],
  ['건강정보', /\bHbA1c(?:[ \t]{0,8}[:=][ \t]{0,8}|[ \t]{1,8})(\d{1,3}(?:\.\d{1,3})?[ \t]{0,4}%)/gi, null, { tail: true }],
  ['토큰', /\b(?:[a-z]+[_-])?(?:token|secret)["']?\s*[:：=]\s*["']?([\w.\/+=-]{8,})/gi, (v) => /[a-z]/i.test(v) && /\d/.test(v), { tail: true }],
  ['토큰', /\bBearer[ \t]+[A-Z0-9_~+/=-]+(?:\.[A-Z0-9_~+/=-]+)*|\bsk-[A-Z0-9_-]+|\b(?:api[_-]?key|key)\s*=\s*(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s"'[\],;&]+)/gi, isToken, { atHome: isLongKey }],
  ['토큰', /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}\b|\b(?:gh[pousr]_|github_pat_|glpat-|xox[baprs]-)[\w-]{16,}|\bA[KS]IA[A-Z0-9]{16}\b|\bAIza[\w-]{35}|\b(?:npm|hf)_[A-Za-z0-9]{30,}/g],
  ['토큰', /(?:api|access|secret|private|account|client|encryption|license)[ _-]?key["']?\s*[:=]\s*["']?([\w+/=-]{12,})(?![\w.(\[])/gi, isKeyValue, { tail: true }],
  ['토큰', /\bBasic[ \t]+([A-Za-z0-9+/]{12,}={0,2})(?![\w+/=])/g, (v) => /[\d=]/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v), { tail: true }],
  ['내부 주소', /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi, isInternalUrl, { where: 'team' }],
  ['이메일', /[A-Z0-9가-힣.!#$%&'*+/=?^_~-]{1,64}[ \t]{0,4}(?:@|%40)[ \t]{0,4}(?:[A-Z0-9-]{1,63}\.){1,8}[A-Z]{2,24}/gi],
  ['내부 주소', /(?<![a-z0-9.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:internal|local|corp)(?![a-z0-9-]|\.[a-z0-9])(?::\d+)?(?:\/[^\s<>"']*)?/gi, null, { where: 'team' }],
  ['주민번호', /(?<![A-Z0-9])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[. -]?[1-8](?:\d{6}|[*xX●]{6})(?![A-Z0-9])/gi, null, { work: true }],
  ['전화번호', /(?<![\w/])0(?:1[016789]|2|[3-6][1-5]|70|50\d?)\/\d{3,4}\/\d{4}(?![\w/])/g],
  ['전화번호', /(?<![A-Z0-9+]|(?<![A-Z])(?!TEL|HP|PHONE|MOBILE|CELL|FAX)[A-Z]{2,6}[-_])(?:\+82[ .-]*(?:\(0\)[ .-]*|0)?(?:1[016789]|2|[3-6][1-5]|70|50\d?)|0(?:1[016789]|2|[3-6][1-5]|70|50\d?)|\(0(?:1[016789]|2|[3-6][1-5]|70|50\d?)\))\)?[ .-]?\d{3,4}[ .-]?\d{4}(?![A-Z0-9]|-\d)/gi],
  ['전화번호', /(?<![\w+])\+\d{1,3}[ .-]?\(?\d{1,4}\)?(?:[ .-]?\d{2,4}){2,4}(?!\w)/g, digitsBetween(10, 15)],
  ['전화번호', /(?:휴대폰|휴대전화|핸드폰|전화|연락처|\b(?:tel|mobile|cell|phone|hp))\s*(?:번호)?\s*(?:은|는)?\s*[.:：]?\s*(\+?\(?\d[\d() .-]{6,18}\d)(?!\w)/gi, digitsBetween(8, 15), { tail: true }],
  ['전화번호', /내선\s*(?:번호)?\s*(?:은|는)?\s*[:：]?\s*(\d{3,5})(?=번|으?로|[^\d가-힣]|$)/g, null, { tail: true }],
  ['카드번호', new RegExp(String.raw`${CARD_LABEL}(?:(?:LOT|랏|WO|Wafer|P/N)[ \t]{0,8}(?:[:=#][ \t]{0,8})?)?(\d(?:[ /-]?\d){12,18})(?![\d/-]| \d)`, 'gi'), null, { tail: true }],
  ['카드번호', /(?<![A-Z0-9./-])(?:\d{13,19}|\d{4}[- /]\d{4,6}[- /]\d{4,5}(?:[- /]\d{3,5})?)(?![A-Z0-9]|[./]\d)/gi, isCard, { work: true }],
  ['카드번호', /(?<![A-Z0-9.-])\d{4}[- ]?(?:\d{2})?[X*●]{2,4}[- ]?[X*●]{4}[- ]?\d{3,4}(?![A-Z0-9])/gi, null, { work: true }],
  ['카드번호', /(?:카드|결제|\bcard)[^\n]{0,40}?(?<!\d)(\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4})(?![\d-])/gi, null, { tail: true, work: true }],
  ['카드번호', /카드\s?(?:번호)?\s*(?:은|는)?\s*[:：]\s*(\d(?:[ -]?\d){12,18})(?!\d)/g, null, { tail: true }],
  ['카드번호', /(?:유효\s?기간|만료일|\bexp(?:iry|\.)?)[ \t]*[:：]?[ \t]*((?:0[1-9]|1[0-2])[ \t]?\/[ \t]?\d{2})(?![\d/])/gi, null, { tail: true, work: 'expiry' }],
  ['운전면허', /(?<![\d-])\d{2}-\d{2}-\d{6}-\d{2}(?![\d-])/g, null, { work: true }],
  ['운전면허', /면허[^\d\n]{0,14}((?:\d{2}-)?\d{2}-?\d{6}-?\d{2}(?:-\d{2})?)(?![\d-])/g, null, { tail: true }],
  ['여권번호', /(?:여권|passport)[^\n]{0,30}?(?<![A-Z0-9])([A-Z]{1,2}[ \t]?\d{3}(?:[ \t]?[A-Z])?[ \t]?\d{4,5})(?![A-Z0-9])/gi, null, { tail: true }],
  ['계좌번호', /(?:계좌|입금|송금|이체|예금주|은행|뱅크|농협|새마을금고|\baccount|\bIBAN|\bA\/C)[^\d\n]{0,24}?((?:[A-Z]{2}\d{2}[ -]?)?\d(?:[. -]?\d){8,23})(?![\d-]|[. ]\d|[ \t]{0,8}(?:원|건|개))/gi, digitsBetween(10, 24), { tail: true }],
  ['생년월일', /(?:생년월일|생일|출생일?|date of birth|birth\s?(?:day|date)|\bDOB)(?:[ \t]?\((?:양력|음력)\))?\s*(?:은|는|이|가)?\s*[:：]?\s*((?:\d{4}|\d{2})\s*[-./년]\s*\d{1,2}\s*[-./월]\s*\d{1,2}(?:\s*일)?|\d{8}|\d{6}|\d{1,2}월\s*\d{1,2}일)/gi, null, { tail: true }],
  ['주소', new RegExp(String.raw`(?:(?<!(?:IP|메일|서버|메모리|레지스터|접속|웹)[ \t]?)주소|거주지|자택|본적|배송지|우편물[ \t]?받을[ \t]?곳)[ \t]{0,8}[:=][ \t]{0,8}((?:[가-힣]{1,10}[시도군구읍면동리][ \t]{1,8}){0,4}${STREET}${HOUSE})`, 'gi'), null, { tail: true }],
  ['주소', new RegExp(ADDRESS, 'g')],
  ['주소', /(?<![가-힣])(?:서울특별시|세종특별자치시|(?:부산|대구|인천|광주|대전|울산)광역시|(?:경기|충청[남북]|전라[남북]|경상[남북])도|(?:강원|전북|제주)특별자치도)(?:[가-힣]{1,6}[시군구]){1,2}[가-힣\d]{1,16}(?:대로|로|길)\d{1,5}(?:-\d{1,5})?(?!\d)/g],
  ['주소', ABROAD],
  ['주소', /우편\s?번호\s*[:：]?\s*(\d{5}|\d{3}-\d{3})(?!\d)/g, null, { tail: true }],
  ['주소', /(?<![가-힣])[가-힣]{2,8}(?:대로|(?<!으)로|길)\s?\d{1,4}(?:-\d{1,4})?[ ,]+(?:\d{1,4}\s?동\s*)?\d{1,4}\s?(?:층|호)(?![가-힣])/g], // 시·구 없이 "하늘로 12, 3층"
  ['주소', /(?<!(?:생산|공장|창고|시험|연구|설비|제조|클린룸|건물|라인)\s?)(?<!\d)\d{3,4}\s*동\s*\d{2,4}\s*호(?!\s*(?:기|선|차))/g],
  ['사번', new RegExp(String.raw`(?:사번|사원[ \t]?번호|직원[ \t]?번호|\bemployee[ _-]?(?:id|no\.?|number)|\bemp\.?[ _-]?(?:id|no\.?))[ \t]*${NUM}([A-Z]{0,4}-?\d{3,10}(?:-\d{1,4})?)(?![\w-])`, 'gi'), null, { tail: true }],
  ['보험번호', /(?:증권|보험)\s?번호\s*(?:은|는)?\s*[:：]?\s*([A-Z\d][A-Z\d-]{5,24})/gi, null, { tail: true }],
  ['차량번호', /차대\s?번호\s*(?:은|는)?\s*[:：]?\s*([A-Z\d]{8,17})/gi, null, { tail: true }],
  ['차량번호', new RegExp(`(?:${PROVINCE})\\s?\\d{1,3}[가-힣]\\s?\\d{4}(?!\\d)`, 'g')],
  ['차량번호', /(?<!\d)\d{2,3}[가나다라마거너더러머버허하]\s?\d{4}(?![\d가-힣])/g],
  ['차량번호', /(?:차량|차\s?번호|번호판|주차)[^\d\n]{0,12}(\d{2,3}[가-힣]\s?\d{4})(?!\d)/g, null, { tail: true }],
  ['메신저 아이디', /(?:카카오톡|카톡|텔레그램|위챗|wechat|whatsapp)\s*(?:아이디|id)\s*(?:은|는)?\s*[:：]?\s*([\w.-]{3,30})/gi, null, { tail: true }],
  ['내부 주소', /(?<![A-Z0-9.])(?:\d{1,3}\.){3}\d{1,3}(?![A-Z0-9]|\.\d)(?::\d+)?/gi, (value) => isPrivateIp(value.split(':')[0]), { where: 'team' }],
  ['내부 주소', /(?<![a-z0-9:])(?:[a-f0-9]{0,4}:){2,7}[a-f0-9]{0,4}(?![a-z0-9:])/gi, isPrivateIp, { where: 'team' }]
].map(([type, pattern, accepts = null, { where = 'all', tail = false, atHome = null, inUrl = false, work = false } = {}]) => ({ type, pattern, accepts, where, tail, atHome, inUrl, work }));

module.exports = { RULES, workNumbers };
