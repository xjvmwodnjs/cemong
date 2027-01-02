'use strict';
// 사람 이름 찾기. 이름은 모양이 없어서 곁에 있는 말로 알아본다: 직함·님·씨, "담당자:" 같은 이름표, 맺음말, 자기소개, 메일 주소 앞, 이름이 줄줄이 적힌 곳.
// 한 곳에서 알아본 이름은 같은 글의 다른 곳에서도 가린다. 곁에 아무 단서가 없이 홀로 적힌 이름은 놓칠 수 있다(docs/PRIVACY.md에 적어 둔 한계).
const { WORDS, STEMS } = require('./words');
const { findSpeakers } = require('./layout');

const SURNAME = '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진나지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥인맹제모탁국어은편용경목예봉육피';
const TWO = '남궁|황보|제갈|사공|선우|서문|독고|동방|망절'; // 두 글자 성
const NAME = `(?:(?:${TWO})[가-힣]{1,2}|[${SURNAME}][가-힣]{1,2})`;
// 이름에 쓰는 글자. WIDE는 단서가 뚜렷할 때, NARROW는 단서가 약할 때 본다.
const NARROW = new Set('민서지현수영진우성준연은경희정미선호철상재훈동석규태용환혁승원윤아라나린빈주하예유채다혜인광종병기명식길순옥숙자애란화향복덕만춘봉웅욱헌찬창건범균근권록슬솔별샘새온율시세소송언익일조천충택필학한해협형홍효후휘림리령희도다건람담태겸솔비안운양늘셉섭');
const WIDE = new Set([...NARROW, ...'가강겸계곤관교구국금귀남노누단달담대도두들람랑래량려련례로루률름매모목묘무문배백보본봄분빛사산삼섭생설솜술신심안양억열엽오완운울월위융을의이임장전제중직초치칠판평행황회흔흥결움']);
const JOSA = '(?:으로부터|로부터|에게서|에게는|에게도|한테서|한테는|께서는|께서도|이라고|이라는|이라도|입니다|이에요|에게|한테|께서|부터|까지|보다|처럼|만큼|하고|이랑|라고|라는|라도|이며|이고|이나|이자|예요|으로|이가|이는|이를|이와|이도|이의|께|랑|로|며|고|나|인|은|는|이|가|을|를|과|와|도|의|만|님|측|쪽|외|등)';
const END = '(?![가-힣])';
const CLEAR = '님|씨|선임|수석|과장|차장|부장|팀장|파트장|그룹장|본부장|부문장|센터장|실장|랩장|상무|전무|부사장|사장|회장|연구원|(?:책임|선임|수석|전임|주임)연구원|연구위원|전문위원|소장|공장장|지점장|지사장|계장|국장|원장|반장|조장|변호사|회계사|노무사';
const VAGUE = '책임|프로|대리|이사|대표|사원|주임|박사|교수|위원|매니저|엔지니어|간사|총무|총괄|기사|담당자?|PL|TL|PM|EM|CL\\d';
const AFTER = `(?:님들|님|들)?(?:${JOSA})?${END}`;
const ORG = /(?:팀|그룹|부서|본부|센터|부문|사업부|파트|연구소|고객|담당|업체|협력사|법인|공장|라인|전원|일동|미정|없음|미상)/;
const ORG_EN = /\b(?:team|dept|department|group|support|engineering|engineer|customer|service|services|center|office|sales|quality|account|admin|system|noreply|no-reply|notification|notice|all|everyone|production|process|line|lot|wafer|fab|project|product|test|report|manager|management|operations?|planning|procurement|purchase|logistics|company|corp|inc|ltd|vendor|supplier|client|partner|unknown|none|tbd)\b/i;

// 뒤에 붙은 조사나 '별·값·률'을 떼면 업무 낱말인 것. "변경은", "공정별", 단서가 약할 때는 "조정안"까지.
// '은·이'는 받침 뒤에만 붙으므로 "유지은", "정지은"은 이름으로 본다.
const closed = (c) => (c.charCodeAt(0) - 0xac00) % 28 > 0;
function isWord(v, strict) {
  if (WORDS.has(v)) return true;
  if (v.length < 3) return false;
  if (strict && STEMS.has(v.slice(0, 2)) && /[은도나한할함해하인된될기지]$/.test(v)) return !v.endsWith('은') || closed(v[1]);
  if (!WORDS.has(v.slice(0, 2))) return false;
  if (/[은이]$/.test(v)) return closed(v[1]);
  return (strict ? /[별팀부실과측품비상시내외의는가을를만로와에적률율량값본판문란도해한할함됨된될안용서일점성화자수명]$/ : /[별팀부실과측품비내외의는가을를만로와에적률율량값본판문란도해할함됨된될명]$/).test(v);
}
const givenOf = (v) => (v.length > 2 && TWO.includes(v.slice(0, 2)) ? v.slice(2) : v.slice(1));
const spelled = (v, set) => [...givenOf(v)].every((c) => set.has(c));
// level: 0은 직함처럼 뚜렷한 단서, 1은 이름표 뒤, 2는 약한 단서(글자까지 이름에 흔한 것만)
function isName(v, level) {
  if (isWord(v, level === 2) || /[다까요]$/.test(v)) return false; // "채운다", "할까"처럼 맺는 말
  if (level === 0) return true;
  if (level === 1) return spelled(v, WIDE);
  return (spelled(v, NARROW) || GIVEN_USUAL.has(givenOf(v))) && !(v.length === 2 && STEMS.has(v));
}

const SIGNER = '서명자?|날인|위임자|수임자|인도자|수령인|수령자|점검자|확인자|입회자|작업자|신고자|반출자|반입자|교육생|지원자|계약자|대리인';
// 업무 낱말이기도 해서 뒤가 이름 하나뿐일 때만 이름표로 보는 말: "(확인: 김도현)", "발표: 김도현"
const DOING = '총괄|책임|팀장|반장|조장|리더|대표|확인|발표|진행|사회|기록|서기|정리|검토|승인|보고|작성|접수|담당|처리|문의|교육|측정|수정|전달|요청|점검|교대|인수|인계|동행|배석|회신|결재|작업';
const re = (source, flags = 'gd') => new RegExp(source, flags); // d: 묶음의 자리까지 받는다
// [모양, 이름으로 볼 기준, 가장 짧은 글자 수, 업무 낱말을 더 엄하게 볼까]. 첫 묶음이 이름이다.
const KOREAN = [
  [re(`(?<![가-힣])(${NAME})(?=[ \\t]?(?:${CLEAR})${AFTER})`), 0],
  [re(`(?<![가-힣])(${NAME})(?=[ \\t]?(?:${VAGUE})${AFTER})`), 1],
  [re(`(?<![가-힣])(${NAME})(?=[ \\t]?[/|,·(][ \\t]?(?:${CLEAR}|${VAGUE})${AFTER})`), 1],
  [re(`(?<![가-힣])(${NAME})(?=[ \\t]*(?:드림|올림|배상|拜上|拜)${END})`), 1],
  [re(`(?:감사합니다|고맙습니다|수고하세요|수고하십시오|부탁드립니다|부탁드려요)[^\\n]{0,10}\\n\\s*(${NAME})(?=[ \\t]*(?:\\n|$|[/|(]))`), 1],
  [re(`(?:안녕하세요|안녕하십니까|반갑습니다)[^\\n]{0,40}?(?<![가-힣])(${NAME})(?=입니다|이라고|라고|이에요|예요|이고|인데)`), 1],
  [re(`(?<![가-힣])(?:저는|제 이름은|나는|내 이름은|담당자?는?|작성자는?|요청자는?|승인자는?)[ \\t]+(${NAME})(?=${JOSA}?${END})`), 2],
  [re(`(?<![가-힣])(${NAME})(?=(?:에게서?|한테서?|께서|께)(?:[은는도])?${END})`), 2, 2], // 사람에게만 붙는 조사
  [re(`(?<![가-힣])(${NAME})(?=(?:에게서?|한테서?|께서|께)(?:[은는도])?${END}|[ \\t]말(?:로는|로|에 따르면|씀)|(?:이가?|가)?[ \\t](?:왈|曰))`), 1, 3, true],
  [re(`(?:^|[\\s([|,·])(?:${DOING})[ \\t]*[:：][ \\t]*(${NAME})(?=[ \\t]*(?:[(),/|\\]·]|\\n|$))`), 1, 3, true],
  [re(`(?:예금주|명의자?|${SIGNER})[ \\t]+(${NAME})(?=(?:${JOSA})?${END})`), 1, 3],
  [re(`\\|[ \\t]*(?:성명|성함|이름|담당자?|작성자?|${SIGNER})[ \\t]*\\|[ \\t]*(${NAME})(?=[ \\t]*\\|)`), 1, 3],
  [re(`(?:팀|그룹|파트|부서|센터|부문|사업부|연구소|고객[A-Z가-힣]?)[ \\t]+(${NAME})(?=(?:에게|한테|께서|께|이가|이는|은|는|이|가|과|와|님)?${END})`), 2],
  [re(`(?<![가-힣])(${NAME})(?=[ \\t]?\\([^)\\n]{0,20}(?:팀|그룹|파트|부서|센터|고객|담당|${CLEAR}|${VAGUE})[^)\\n]{0,10}\\))`), 1],
  [re(`(?<![가-힣])(${NAME})(?=[ \\t]*[(<\\[/,|:-]{0,2}[ \\t]*(?:(?:\\+82|0\\d{1,2})[ .-]?\\d{3,4}[ .-]?\\d{4}|[\\w.+-]{1,64}@[\\w-]))`), 1]
];
// 성 없이 이름만 부른 것. 낱말과 겹치지 않는 흔한 이름은 단서가 없어도, 나머지는 님·씨·부름말·"승찬 책임님"처럼 부를 때만 본다.
const GIVEN_KO = '민수|민준|서준|지훈|현우|준호|준영|준혁|지호|건우|우진|민재|현준|지환|승현|승민|승우|승준|승훈|시우|시윤|지후|준우|도윤|하준|은우|유준|성민|성훈|성현|성진|재훈|재민|재영|재욱|재혁|태현|태민|태영|태훈|태준|동현|동훈|동욱|동혁|상훈|상현|상민|상우|상욱|정훈|정현|정민|정우|정호|진우|진호|진혁|영호|영수|영민|영훈|영진|영철|광수|종현|종훈|종민|창민|창훈|기현|기훈|경민|경훈|용준|규민|규현|찬호|찬영|지민|지영|지현|지윤|지안|지아|지유|수진|수민|수빈|수현|수연|수아|서연|서윤|서현|서영|서진|서아|하은|하윤|하린|은지|은영|은정|은주|은서|은경|은비|예은|예진|예린|예원|민지|민정|민서|민경|민아|미영|미경|미진|혜진|혜원|혜영|혜정|혜린|혜인|혜경|유진|유나|유빈|다은|다혜|다현|다영|소영|소연|소희|소현|소윤|선영|선미|선희|정은|정아|정희|현정|현주|현아|현숙|영희|영미|영숙|영은|윤아|윤서|윤정|윤희|채원|채은|채영|나연|나영|가은|가영|가현|가희|보영|보경|아영|아현|주희|주현|주영|세영|세진|세희|태희|도연|도현|도훈|연우|연희|효진|효정|효주|인영|인호|인혜|승희|승연|승아';
const GIVEN_USUAL = new Set(GIVEN_KO.split('|'));
const GIVEN_SURE = /^(?:지은|지우|지수|용수|지연|인성|정원)$/; // 낱말이기도 하지만 부르는 말이 붙으면 이름
const UNIT = new Set('자재 소재 수주 수송 운영 운송 운용 환경 상황 시설 형상 화학 광학 광원 규격 규정 승인 재정 재고 영상 동력 용접 수리 해외 해상 해석 해양 통신 협상 협동 선행 후원 표준 비상 상담 자동 재활 주간 주말 필드 현지'.split(' '));
const isGiven = (v) => GIVEN_SURE.test(v) || (!WORDS.has(v) && !STEMS.has(v) && !UNIT.has(v) && spelled(`김${v}`, NARROW));
const GIVEN_ONLY = [
  re(`(?<![가-힣])([가-힣]{2})(?=(?:님|씨)${AFTER})`),
  re(`(?<![가-힣])([가-힣]{2})(?=[ \\t]?(?:책임|선임|수석|프로|대리|과장|차장|부장|팀장|주임|사원)님${AFTER})`),
  re(`(?:^|[\\n,.!?\\]][ \\t]*)([가-힣]{2})(?=[아야][ \\t]*[,!~.…\\n])`),
  re(`(?<![가-힣])([가-힣]{2})(?=(?:에게서?|한테서?|께서)(?:[은는도])?${END})`),
  re(`(?<![가-힣])([가-힣]{2})(?=이?(?:형|누나|언니|오빠|선배|후배|쌤)님?(?:${JOSA})?${END})`)
];
const GIVEN_CALL = re(`(?:^|[\\n,.!?][ \\t]*)(${NAME})(?=[아야][ \\t]*(?:[,!~.…\\n]|[ \\t]))`);
const GIVEN_COMMON = re(`(?<![가-힣])(${GIVEN_KO})(?=이?(?:${JOSA})?${END})`);
const FAMILY_ONLY = re(`(?<![가-힣])([김박최정강조윤임서권황송류홍백허남심곽배손문])(?=[ \\t]?(?:${CLEAR.replace('님|씨|', '')}|책임|프로|대리|주임)${AFTER})`);
const FAMILY_POLITE = re(`(?<![가-힣])(?<!(?:이번|다음|지난|저번|매|금|차|\\d)[ \\t]?)([이전신한안양주구우장오유민])(?=[ \\t]?(?:${CLEAR.replace('님|씨|', '')}|책임|프로|대리|주임|사원|이사)님(?:${JOSA})?${END})`);
// 직함도 이름표도 없이 문장에 홀로 나온 세 글자 이름("일정은 김도윤이 확정"). 성과 이름 글자가 모두 이름에 흔하고, 받침에 맞는 조사가 붙었거나 띄어 쓴 것만 본다.
const ALONE = re(`(?<![가-힣])((?:${TWO})[가-힣]{1,2}|[김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진나지엄채원천방공현변염여추도소석선설마길연표명왕옥맹탁경목어봉함][가-힣]{2})(${JOSA})?${END}`);
function isAlone(v, josa = '') {
  if (!isName(v, 2) || ((/^인/.test(josa) || (/라$/.test(v) && /^[고는며도서]/.test(josa))) && v.length === 3 && WORDS.has(v.slice(0, 2))) || (closed(v.at(-1)) ? /^(?:가|는|를|와|랑|로|라|며|고|나|예)/ : /^(?:이(?!에)|은|을|과|으)/).test(josa)) return false;
  if (!josa && v.length === 3 && (WORDS.has(v.slice(0, 2)) || STEMS.has(v.slice(0, 2))) && /[나라인지만도하기용길창권선]$/.test(v)) return false; // "주소나", "손해인", "이유나"는 조사가 붙었을 때만 이름
  return !(/하$/.test(v) && !/^(?:가|를|와|의|에|께|한|님|입)/.test(josa)) && !(/[한할함해]$/.test(v) && !josa); // "정리하고", "조용한 곳"
}
const LIST = re(`(?<![가-힣])${NAME}(?:[ \\t]*[,、·/][ \\t]*${NAME})+(?=${JOSA}?${END})`);
// "김도현과 박서연이"처럼 둘을 잇는 말. 한쪽이 사람이면 다른 쪽도 사람이다.
const JOINED = re(`(?<![가-힣])(${NAME})(?:이?랑|이?하고|과|와)[ \\t]+(${NAME})(?=(?:${JOSA})?${END})`);
const ASIAN = /([\p{Script=Han}\p{Script=Katakana}ー]{2,6})(?=[ \t]?(?:さん|様|さま|先生|女士))/gud;

const EN = "(?<![A-Za-z])[A-Z](?=[A-Za-z'’-]{0,30}[a-z])[A-Za-z'’-]{1,30}(?![A-Za-z])"; // 길이를 묶어 두어야 반복 글자로 된 큰 글에서도 느려지지 않는다
const EN_FULL = `${EN}(?:[ \\t,]+(?:[A-Z]\\.?[ \\t]+)?${EN}){0,3}`;
const FAMILY_EN = 'Kim|Lee|Choi|Jung|Jeong|Chung|Kang|Yoon|Yoo|Lim|Kwon|Hwang|Ahn|Hong|Shin|Seo|Jang|Bae|Ryu|Noh|Heo|Nam|Baek|Cho';
const FAMILY_ABROAD = 'Zhang|Wang|Liu|Chen|Huang|Zhao|Zhou|Patel|Singh|Kumar|Sharma|Gupta|Nguyen|Tran|Tanaka|Suzuki|Sato|Yamamoto|Watanabe|Smith|Johnson|Williams|Miller|Davis|Wilson|Anderson|Thompson|Garcia|Martinez|Rodriguez|Müller|Schmidt';
// 뜻이 있는 낱말(Mark, Grace)이나 땅·제품 이름(Austin, Jordan)과 겹치지 않는 이름만 적는다.
const GIVEN_EN = 'James|John|Robert|Michael|Mike|David|Richard|Joseph|Joe|Thomas|Christopher|Daniel|Matthew|Anthony|Steven|Steve|Andrew|Kenneth|Kevin|Brian|Timothy|Ronald|Jason|Jeffrey|Jeff|Ryan|Jacob|Nicholas|Eric|Jonathan|Stephen|Larry|Justin|Scott|Brandon|Benjamin|Samuel|Gregory|Alexander|Patrick|Raymond|Dennis|Peter|Paul|Mary|Patricia|Jennifer|Linda|Elizabeth|Barbara|Susan|Jessica|Sarah|Karen|Lisa|Nancy|Margaret|Sandra|Ashley|Kimberly|Emily|Donna|Michelle|Carol|Amanda|Melissa|Deborah|Stephanie|Rebecca|Laura|Cynthia|Kathleen|Amy|Angela|Anna|Emma|Olivia|Sophia|Hannah|Rachel|Julia|Priya|Rahul|Anil|Raj|Wei|Hiroshi|Kenji|Yuki';
const ENGLISH = [
  re(`\\b(?:Mr|Ms|Mrs|Dr|Prof)\\.?[ \\t]+(${EN}(?:[ \\t]+${EN})?)`),
  re(`\\b(?:[Dd]ear|[Hh]i|[Hh]ello|[Hh]ey|[Tt]hanks,?|[Tt]hank you,?)[ \\t]+(${EN}(?:[ \\t]+${EN}){0,2})(?=[ \\t]*(?:[,.!:\\n]|$|and\\b|will\\b|has\\b|is\\b|said\\b|from\\b))`),
  re(`(?:[Rr]egards|[Ss]incerely|[Tt]hanks|[Tt]hank you|[Bb]est|BR|[Cc]heers|[Yy]ours)[ \\t]*[,.!]?[ \\t]*\\n\\s*(${EN_FULL})(?=[ \\t]*(?:\\n|$|[|/,(]))`),
  re(`"?(${EN_FULL})"?(?=[ \\t]*[<(\\[][ \\t]*[\\w.+-]{1,64}@[\\w-])`),
  re(`\\b((?:${FAMILY_EN})[ \\t,]+${EN}(?:[ \\t-][A-Z]?[a-z]+)?)(?=[^A-Za-z]|$)`),
  re(`\\b(${EN}[ \\t]+(?:${FAMILY_EN}|${FAMILY_ABROAD}))\\b`),
  re(`(?:[Bb]est [Rr]egards|[Kk]ind [Rr]egards|[Ww]arm [Rr]egards|[Rr]egards|[Ss]incerely|[Bb]est wishes)[ \\t]*,[ \\t]+(${EN_FULL})(?=[ \\t]*(?:\\n|$|[|/,(.]))`),
  re(`\\b((?:${GIVEN_EN})(?:[ \\t]+[A-Z]\\.)?(?:[ \\t]+[A-Z][a-z]{2,})?)(?![A-Za-z])`)
];
const LABEL_EN = re(`(?:담당자?|문의자?|작성자|요청자|승인자|보고자|검토자|신청자|이름|성명)(?:은|는|이)?[ \\t:：]+(${EN}[ \\t]+${EN})(?=입니다|이에요|이고|이|가|은|는|님|에게|[\\s,.)]|$)`);
const MAIL_LIKE = /^(?:From|To|Subject|Dear|Hi|Hello|Good (?:morning|afternoon|evening))\b/m;
const SIGN_OFF = re(`\\n[ \\t]*(${EN}(?:[ \\t]+[A-Z]\\.)?[ \\t]+${EN}(?:[ \\t]+${EN})?)[ \\t]*(?:[,|/][^\\n]{0,80})?\\s*$`); // 메일 끝의 "Luc Moreau, 회사"
const CAPITAL = re('(?:성명|성함|영문\\s?이름|이름|[Nn]ame)[^:：\\n]{0,10}[:：][ \\t]*([A-Z]{2,}(?:[ \\t,]+[A-Z]{2,}(?:-[A-Z]{2,})?){1,2})(?![A-Za-z\\d])');
const NOT_EN = /^(?:Mrs?|Ms|Dr|Prof|Hong Kong|Team|All|Sir|Madam|Everyone|Everybody|Colleagues?|Customers?|Friends|Folks|There|You|Again|Both|Your|The|This|For|In|And|So|Very|Much|Best|Kind|Regards|Thanks|Thank|Lee Side)\b/;
const COMMON_EN = new Set('will mark grace hope faith bill rose jean dawn summer april august june chase grant pat sunny young best kind regards main case lane page ward line test long short high'.split(' '));

const LABEL = re(`(?:^|[\\s\\[(<{|*•·>,;/-])(?:보낸\\s?(?:사람|이)|받는\\s?(?:사람|이)|발신[인자]?|수신[인자]?|참조자?|작성자|담당자?|정담당|부담당|주담당|요청자|등록자|신청자|승인자|검토자|보고자|문의자|의뢰자|결재자|책임자|인수자|인계자|방문자|동행자?|참석자?|참가자|주관자|주최자|발표자|대상자|성명|성함|예금주|연락처|문의처?|보호자|관리자|근로자|가입자|피보험자|명의자?|${SIGNER}|(?<!(?:파일|모델|제품|폴더|서버|장비|설비|공정|변수|시트|탭|항목|부품|과제|도구|기능|회사|업체|고객사)\\s?)이름|[Ff]rom|FROM|[Tt]o|TO|[Cc]c|CC|[Bb]cc|BCC|[Ss]ender|[Aa]uthor|[Oo]wner|[Aa]ssignee|[Aa]ttendees?|[Pp]articipants?|[Cc]ontact|PIC|(?<!(?:[Ff]ile|[Pp]roduct|[Mm]odel|[Hh]ost|[Uu]ser)\\s?)[Nn]ame|[Rr]equester|[Rr]eviewer|[Aa]pprover|(?:[Pp]repared|[Rr]eviewed|[Aa]pproved|[Rr]equested) by)\\s*(?:칸|란|\\([^)\\n]{0,20}\\))?\\s*[:：][ \\t]*([^\\n]{1,1000})`, 'gmd');

// 이름표 뒤의 한 줄. 쉼표나 빗금으로 나눈 토막마다 이름만 고른다. 부서와 업체 이름은 남긴다.
function inLabel(line, base, out) {
  for (const m of line.matchAll(/[^,;、|/]+/g)) {
    const piece = m[0];
    const at = base + m.index;
    let korean = false;
    for (const t of piece.matchAll(re(`(?<![가-힣])(${NAME})(?=(?:${JOSA})?${END})`))) {
      const alone = piece.replace(/^[^:：]{0,20}[:：]/, '').trim() === t[1];
      if ((t[1].length >= 3 || alone) && isName(t[1], 1)) { out.push([at + t.indices[1][0], t[1]]); korean = true; }
    }
    if (korean) continue;
    const en = re(`^\\s*"?(${EN}(?:[ \\t]+(?:[A-Z]\\.?[ \\t]+)?${EN}){1,3})"?(?=[ \\t]*(?:[<(\\[]|$))`).exec(piece);
    if (en && !ORG_EN.test(en[1]) && !NOT_EN.test(en[1])) out.push([at + en.indices[1][0], en[1]]);
  }
  // "Kim, Chulsoo <…>"처럼 쉼표로 뒤집은 이름은 토막 내기 전의 줄에서 본다.
  for (const m of line.matchAll(ENGLISH[3])) if (!ORG_EN.test(m[1]) && !NOT_EN.test(m[1])) out.push([base + m.indices[1][0], m[1]]);
}

const escape = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 배운 이름을 다른 자리에서도 찾는다. 두 글자 이름은 업무 낱말과 겹치기 쉬워 넓히지 않는다.
function spread(text, names, out) {
  const korean = [...names].filter((n) => /^[가-힣]{3,5}$/.test(n) && !isWord(n, false));
  if (korean.length) for (const m of text.matchAll(re(`(?<![가-힣])(${korean.map(escape).join('|')})(?=(?:${JOSA})?${END}|[ \\t]?(?:${CLEAR}|${VAGUE}))`))) out.push([m.index, m[1]]);
  const english = new Set();
  for (const n of names) if (/^[A-Z]/.test(n)) for (const w of [n, ...n.split(/[\s,]+/)]) if (w.length >= 4 && !COMMON_EN.has(w.toLowerCase())) english.add(w);
  if (english.size) for (const m of text.matchAll(re(`\\b(${[...english].sort((a, b) => b.length - a.length).map(escape).join('|')})\\b`))) out.push([m.index, m[1]]);
}
// 메일 주소 앞부분이 "chulsoo.kim" 꼴이면 본문의 "Chulsoo Kim", "Kim Chulsoo"도 같은 사람이다.
function fromAddress(text, names) {
  for (const m of text.matchAll(/([a-z]{2,20})\d{0,3}[._-]([a-z]{2,20})\d{0,3}@/gi)) {
    const [a, b] = [m[1], m[2]].map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
    if (!ORG_EN.test(`${a} ${b}`)) { names.add(`${a} ${b}`); names.add(`${b} ${a}`); }
  }
}

// 대화록의 줄머리가 사람인가. "공정명:", "조치자:" 같은 이름표는 뺀다.
const WHOLE = new RegExp(`^${NAME}$`);
const SPACED = re(String.raw`(?<![가-힣])((?:(?:${TWO})|[${SURNAME}])[ \t]{1,3}[가-힣][ \t]{1,3}[가-힣])`);
const DIRECT = re(String.raw`^[ \t]?(?:(?:${CLEAR})${AFTER}|(?:에게서?|한테서?|께서|께)(?:[은는도])?${END})`, '');
const LOWER_NAME = /^[a-z][a-z'’-]{1,30}(?:[ \t]{1,3}[a-z][a-z'’-]{1,30}){1,3}$/;
function isSpeaker(v, sure) {
  if (isWord(v, true) || /^(?:원인|결론|결과|참고|비고|내용)/.test(v)) return false;
  if (GIVEN_USUAL.has(v)) return true;
  return WHOLE.test(v) && (v.length >= 3 || sure) && !/[명자점안값처팀건률율량비부]$/.test(v) && !STEMS.has(v);
}

// text에서 이름이 있는 자리를 [시작, 이름]으로 준다. label이면 글 전체가 "담당자:" 뒤에 온 값이다.
function findNames(text, { known = [], label = false, cells = [] } = {}) {
  const out = [];
  const add = (m) => out.push([m.indices[1][0], m[1]]);
  if (/[가-힣]/.test(text)) {
    const learned = new Set(known);
    for (const m of text.matchAll(SPACED)) {
      const joined = m[1].replace(/[ \t]/g, '');
      const after = text.slice(m.index + m[1].length, m.index + m[1].length + 30);
      if ((learned.has(joined) && !/^[가-힣]/.test(after)) || (DIRECT.test(after) && isName(joined, 1))) add(m);
    }
    for (const [pattern, level, min = level === 2 ? 3 : 2, strict = false] of KOREAN) for (const m of text.matchAll(pattern)) if (m[1].length >= min && isName(m[1], level) && !(strict && (isWord(m[1], true) || m[1].endsWith('들')))) add(m);
    for (const m of text.matchAll(ALONE)) if (isAlone(m[1], m[2])) add(m);
    for (const p of GIVEN_ONLY) for (const m of text.matchAll(p)) if (isGiven(m[1])) add(m);
    for (const m of text.matchAll(GIVEN_CALL)) if (m[1].length >= 3 && isName(m[1], 2)) add(m);
    for (const m of text.matchAll(GIVEN_COMMON)) add(m);
    for (const p of [FAMILY_ONLY, FAMILY_POLITE]) for (const m of text.matchAll(p)) add(m);
    for (const m of text.matchAll(JOINED)) {
      const pair = [1, 2].filter((i) => m[i].length >= 3 && isName(m[i], 1) && !isWord(m[i], true));
      if (pair.length === 2 && pair.some((i) => isName(m[i], 2))) for (const i of pair) out.push([m.indices[i][0], m[i]]);
    }
    const speakers = findSpeakers(text);
    const person = speakers.some(({ v, sure }) => isSpeaker(v, sure)); // 한 사람이 뚜렷하면 나머지 줄머리는 드문 성이라도 사람이다
    for (const { at, v, sure } of speakers) if (isSpeaker(v, sure) || (person && v.length === 3 && (GIVEN_USUAL.has(v.slice(1)) || (!isWord(v, true) && spelled(v, NARROW))))) out.push([at, v]);
    for (const m of text.matchAll(LIST)) {
      const all = [...m[0].matchAll(re(NAME))];
      const sure = all.filter((x) => x[0].length >= 3 && isName(x[0], 2));
      if (sure.length >= 2 && sure.length * 2 >= all.length) for (const x of all) if (isName(x[0], 1)) out.push([m.index + x.index, x[0]]);
    }
  }
  for (const m of text.matchAll(ASIAN)) add(m);
  if (/[A-Z][a-z]/.test(text)) {
    for (const p of [...ENGLISH, LABEL_EN, ...(MAIL_LIKE.test(text) ? [SIGN_OFF] : [])]) for (const m of text.matchAll(p)) {
      const v = ORG_EN.test(m[1]) ? m[1].split(',')[0].trim() : m[1]; // "Elena Ruiz, Sales"
      if (!NOT_EN.test(v) && !ORG_EN.test(v)) out.push([m.indices[1][0], v]);
    }
  }
  for (const m of text.matchAll(CAPITAL)) if (!ORG_EN.test(m[1])) add(m);
  for (const m of text.matchAll(LABEL)) inLabel(m[1], m.indices[1][0], out);
  if (label) for (const m of text.matchAll(/[^\n]+/g)) inLabel(m[0], m.index, out);
  for (const c of cells) if (c.type === '이름') {
    if ((c.sure && WHOLE.test(c.v) && !isWord(c.v, false)) || (LOWER_NAME.test(c.v) && !ORG_EN.test(c.v) && !NOT_EN.test(c.v))) out.push([c.at, c.v]);
    else inLabel(c.v, c.at, out);
  }
  const names = new Set([...known, ...out.map(([, v]) => v)]);
  fromAddress(text, names);
  spread(text, names, out);
  return out;
}

// 보낸 사람 칸에 적힌 것이 사람인지 부서·업체인지.
function looksLikePerson(v) {
  const s = String(v).trim();
  if (!s || ORG.test(s) || ORG_EN.test(s)) return false;
  return findNames(s, { label: true }).length > 0 || new RegExp(`^${EN}(?:[ .]+${EN}){1,3}$`).test(s);
}
module.exports = { findNames, looksLikePerson, ORG_EN };
