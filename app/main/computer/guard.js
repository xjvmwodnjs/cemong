'use strict';
// 맡은 창에서 무엇을 해도 되는지 정한다. AI의 판단에 기대지 않고 코드로만 막는다.
// 원칙: 되돌리기 어려운 마지막 단추(보내기, 결재, 삭제 등)와 비밀번호는 언제나 사람이 한다.
const { isAlwaysBlocked, canOpen } = require('./modes');
const site = require('../site');

const FINAL_KO = /보내기|전송|발송|송신|결재|승인|반려|기안|상신|제출|신청|등록|삭제|지우기|제거|비우기|폐기|파기|영구|결제|구매|주문|송금|이체|탈퇴|해지|초기화|포맷|게시|공유|배포|업로드|초대|서명|동의|설치|허용|로그아웃|시스템종료|다시시작|확정|발행|발주|마감|수락|거절|거부|회수|차단|덮어쓰|버리기|저장안|저장하지않|통화|전화(?!번호)|접수|가입|종결|전결|합의|예약하기|실행(?!취소|결과|계획)|送信|发送|發送|提交|削除|删除|刪除|承認|批准|購入|购买|支付/;
// "등록일", "승인자", "결재 상태"는 표의 제목이지 하는 일이 아니다.
const COLUMN = /(?:등록|신청|제출|승인|결재|마감|발행|배포|주문|전송|삭제|접수|가입|종결)(?:일시?|일자|날짜|자|번호|상태|순)(?![가-힣])/g;
const FINAL_EN = /(?:^|[^a-z])(?:send|submit|approve|reject|delete|remove|erase|trash|discard|wipe|reset|format|pay|payment|purchase|buy|order|checkout|transfer|unsubscribe|publish|post|share|deploy|upload|invite|sign|agree|accept all|allow|grant|install|uninstall|log ?out|sign ?out|shut ?down|restart|accept|decline|finalize|revoke|run|execute|overwrite|register|enrol|enroll|sign ?up|subscribe|reserve|commit|terminate|purge|destroy|don'?t save|clear all|call)(?:$|[^a-z])/;
// "결재 목록", "삭제 내역 보기"처럼 어디로 가는 이름. 단추는 더 좁게 본다("승인 완료"는 단추면 승인일 수 있다).
const VIEW = /(?:목록|내역|현황|조회|이력|열기|보기|검색|찾기|폴더|안내|방법|list|history|view|open|search|guide|preview)$/;
const JOIN = /하고|보내고|한 뒤|(?:^| )후 | 및 |[&+]|(?:^| )(?:and|then) /; // "승인하고 목록 보기"는 보기가 아니다
const PLACE = /(?:목록|내역|현황|조회|대기|완료|이력|보관|함|폴더|항목|설정|방법|안내|규정|메뉴|건|history|list|folder|items?|settings|guide)$/;
const ORDER = /^(?:send|submit|approve|reject|delete|remove|erase|discard|wipe|reset|pay|buy|unsubscribe|publish|deploy|upload|invite|agree|accept|allow|grant|install|uninstall|decline|revoke|clear|register|enroll?|purge|destroy) /; // "Delete this list"
const DONE = /(?:대기|완료|건)$/; // 메뉴와 링크에서는 "승인 완료"가 모아 보는 자리지만, 누르는 그림이나 글에서는 승인일 수 있다
const DOING = new RegExp(`(?:${FINAL_KO.source})(?:하기|합니다|하세요|할게요)$`); // 길어도 끝이 이러면 하는 일이다
const CONFIRM = /^(?:확인|예|네|그래|계속|진행|적용|닫고 계속|ok|okay|yes|y|continue|proceed|apply|confirm|done)$/;
const ASIDE = /^(?:취소|닫기|아니요|아니오|나중에|확인|cancel|close|no|ok|not now|dismiss)$/; // 브라우저가 스스로 띄운 창에서 누를 수 있는 것
const SERIOUS = /정말|되돌릴 수|복구할 수|영구|바꾸시겠|덮어|잃|사라|저장되지 않|저장하지 않|replace|overwrite|\blose\b|unsaved|undone|are you sure/i;
const BUTTONS = new Set(['Button', 'SplitButton', 'MenuItem', 'CheckBox', 'RadioButton', 'Custom', 'Group', 'Image', 'Text', 'Pane']);
const FIELDS = new Set(['Edit', 'Document', 'ComboBox', 'Spinner', 'Slider']);
const SEARCH = /검색|찾기|조회|필터|(?:^|[^a-z])(?:search|find|filter|query)(?:$|[^a-z])/;
const RUNS = /\.(?:exe|msi|msix|appx|bat|cmd|com|scr|ps1|vbs|vbe|js|jse|wsf|hta|lnk|url|reg|jar|iso|img|appref-ms|docm|xlsm|pptm)$/i; // 열면 무언가 실행되는 파일
const OUTWARD = /^\s*[=+@-].*(?:webservice|hyperlink|filterxml|importdata|importxml|importhtml|importrange|image\s*\(|rtd\s*\(|call\s*\(|register\.id|\|.*!)/im; // 표에 적으면 바깥으로 연결하는 수식
const BROWSERS = new Set(['chrome', 'msedge', 'whale', 'firefox', 'brave', 'opera', 'vivaldi', 'iexplore']);
const VAULT = /keypass|keepass|1password|bitwarden|lastpass|dashlane|password\s*manager|비밀번호\s*(?:관리|보관함|저장소)|자격\s*증명\s*(?:관리|저장소)/iu;
const SYSTEM = /^(?:taskmgr|mmc|systemsettings|control|securityhealth\w*|sechealthui|consent|credentialuibroker|logonui|lockapp|regedt32)$/i;

const plain = (v) => String(v ?? '').normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const words = (v) => plain(v).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase(); // btnSend, delete-item 같은 이름도 알아본다
const ours = (w) => site.words().final.some((x) => x.length > 1 && w.replace(/ /g, '').includes(words(x).replace(/ /g, ''))); // 사내 화면에서만 쓰는 마지막 단추의 말(site/words.json)
const final = (v) => { const w = words(v); return FINAL_KO.test(w.replace(COLUMN, '').replace(/ /g, '').replace(COLUMN, '')) || FINAL_EN.test(w) || ours(w); };
const goes = (v) => VIEW.test(words(v)) && !JOIN.test(words(v)) && !ORDER.test(words(v));

const isBrowser = (app) => BROWSERS.has(String(app).toLowerCase());
const siteOf = (url) => { try { const u = new URL(url); return u.host || u.protocol; } catch { return ''; } };

const onList = (url, hosts) => /^https?:/i.test(url || '') && canOpen(url, hosts);

// 맡겨도 되는 창인가. 안 되면 까닭을 돌려준다.
function refuseWindow({ title, app, site }, { urlHosts = [], apps = [] } = {}) {
  if (isAlwaysBlocked({ type: 'launch', target: String(app || '') }) || SYSTEM.test(app || '') || VAULT.test(`${title} ${app}`)) return '명령창, 시스템 설정, 비밀번호 관리 프로그램은 맡지 않아.';
  if (apps.length && !apps.some((a) => String(a).trim().toLowerCase().replace(/\.exe$/, '') === String(app).toLowerCase())) return '팀에서 허락한 프로그램이 아니라서 맡을 수 없어.';
  if (isBrowser(app) && urlHosts.length && !onList(site, urlHosts)) return '팀에서 허락한 사이트가 아니라서 맡을 수 없어.';
  return '';
}
// 맡은 뒤 다른 사이트로 넘어갔는가.
const leftSite = (from, to, urlHosts = []) => siteOf(to) !== siteOf(from) && !onList(to, urlHosts);

// 눌러도 되는 것인가. item은 누르기 직전에 다시 읽은 모습, around는 그 단추를 둘러싼 글.
// 이름으로 판단하므로, 아무렇지 않은 이름("다음")을 달고 실제로는 보내 버리는 단추까지 알아낼 수는 없다.
function refusePress(item, around = '') {
  const [name, help, code] = [plain(item.name), plain(item.help), plain(item.code)];
  if (item.password) return '비밀번호 칸은 직접 해 줘.';
  if (item.aside && !ASIDE.test(words(name))) return '브라우저가 따로 띄운 창(권한, 확장 프로그램, 파일 고르기 등)이라 직접 해 줘.';
  if (FIELDS.has(item.type)) return '';
  if (!name) return final(help) || final(code) ? `"${(help || code).slice(0, 30)}" 단추는 직접 눌러 줘.` : '이름이 없어서 무엇을 하는지 알 수 없어. 직접 눌러 줘.';
  if (RUNS.test(name)) return '열면 실행되는 파일이라 직접 해 줘.';
  // 메일 제목이나 메뉴처럼 "어디로 가는" 글에는 이런 말이 흔히 들어 있다. 짧게 그 말만 적힌 것만 막는다.
  const push = ['Button', 'SplitButton', 'CheckBox', 'RadioButton'].includes(item.type);
  const drawn = ['Custom', 'Group', 'Image', 'Text', 'Pane'].includes(item.type); // 단추처럼 꾸민 그림이나 글
  const w = words(name);
  const long = !push && !drawn && item.type !== 'MenuItem' && name.length > 8 && !DOING.test(w.replace(/ /g, '')) && !(item.type === 'Hyperlink' && FINAL_EN.test(w.split(' ').slice(0, 2).join(' ')));
  const place = goes(name) || long || (!push && !JOIN.test(w) && !ORDER.test(w) && PLACE.test(w) && !(drawn && DONE.test(w)));
  const said = (final(name) && !place) || (final(help.replace(name, '')) && !goes(help)) || ((BUTTONS.has(item.type) || item.type === 'Hyperlink') && final(code) && !goes(code) && !place);
  if (said) return `"${name.slice(0, 30)}"은(는) 되돌리기 어려울 수 있어서 직접 눌러 줘.`;
  if (CONFIRM.test(w)) {
    if (!plain(around)) return `"${name}"이(가) 무엇을 확인하는 단추인지 알 수 없어. 직접 눌러 줘.`;
    if (final(around) || SERIOUS.test(around)) return `"${plain(around).slice(0, 60)}"에 답하는 단추라 직접 눌러 줘.`;
  }
  return '';
}
// 두 번 눌러 여는 것. 탐색기에서는 확장자가 숨어 있어 무엇이 열릴지 알 수 없다.
const refuseOpen = (app) => (/^explorer$/i.test(app) ? '탐색기에서 파일을 여는 건 직접 해 줘.' : '');
// 고르자마자 실행되는 목록("작업: 삭제")
const refuseChoose = (item, option) => (/작업|동작|실행|처리|일괄|action|command|bulk/.test(`${words(item.name)} ${words(item.code)}`) && final(option) ? `"${plain(option).slice(0, 30)}"은(는) 고르는 순간 실행될 수 있어서 직접 골라 줘.` : '');
function refuseWrite(item, text = '') {
  if (item.password || /비밀번호|패스워드|암호|인증 ?(?:번호|코드)|일회용|보안 ?(?:번호|코드|카드)|주민|카드 ?번호|passw|passcode|passphrase|\botp\b|\bpin\b|\b[2m]fa\b|\bcv[cv]2?\b|one[- ]?time|(?:verification|security|auth\w*|confirmation|sms|access) ?code/i.test(`${plain(item.name)} ${words(item.code)} ${plain(item.help)}`)) return '비밀번호나 인증번호 칸은 직접 적어 줘.';
  if (!FIELDS.has(item.type) && !(item.type === 'DataItem' && item.writable)) return '글을 적는 칸이 아니야.'; // 엑셀처럼 적을 수 있는 표의 칸은 된다
  if (item.aside) return '브라우저가 따로 띄운 창에는 적지 않아. 직접 해 줘.';
  if (OUTWARD.test(text)) return '바깥으로 연결하는 수식은 직접 적어 줘.';
  return '';
}

const MOVES = new Set(['tab', 'shift+tab', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'escape', 'f2', 'f3', 'f5', 'ctrl+home', 'ctrl+end', 'ctrl+f', 'ctrl+s', 'ctrl+z', 'ctrl+y', 'alt+down', 'shift+up', 'shift+down']);
const EDITS = new Set(['backspace', 'delete', 'ctrl+a', 'shift+home', 'shift+end']);
// 키는 정해 둔 것만. Enter와 Space는 지금 골라진 것이 무엇인지 보고 정한다(메신저에서는 Enter가 보내기다).
// 글 칸에서의 Enter. 줄을 바꾸려던 것일 때가 많아 막기만 하지 않고 다른 길을 알려 준다.
const entersText = (keys, item) => [...keys].join('+') === 'enter' && ['Edit', 'Document'].includes(item?.type) && !item.password && refuseKeys(keys, item) !== '';
const isMove = (keys) => MOVES.has([...keys].join('+'));
function refuseKeys(keys, focused, around = '', app = '') {
  const combo = [...keys].join('+');
  if (isMove(keys)) return '';
  if (focused?.password) return '비밀번호 칸은 직접 해 줘.';
  if (EDITS.has(combo)) return focused && FIELDS.has(focused.type) ? '' : '글을 적는 칸에서만 쓸 수 있는 키야.';
  if (combo === 'enter' || combo === 'space') {
    if (!focused) return '무엇이 골라져 있는지 알 수 없어서 누르지 않았어.';
    if (FIELDS.has(focused.type) && (combo === 'enter' || ['Edit', 'Document'].includes(focused.type))) return combo === 'enter' && SEARCH.test(`${words(focused.name)} ${words(focused.code)} ${words(focused.help)}`) ? '' : '여기서 Enter를 누르면 보내질 수 있어서 직접 눌러 줘.';
    return (combo === 'enter' && refuseOpen(app)) || refusePress(focused, around);
  }
  return `${combo} 키는 쓰지 않기로 했어.`;
}

module.exports = { refuseWindow, refusePress, refuseOpen, refuseChoose, refuseWrite, refuseKeys, entersText, isMove, leftSite, siteOf, isBrowser, plain, VAULT };
