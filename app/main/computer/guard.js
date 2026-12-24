'use strict';
// 맡은 창에서 무엇을 해도 되는지 정한다. AI의 판단에 기대지 않고 코드로만 막는다.
// 원칙: 되돌리기 어려운 마지막 단추(보내기, 결재, 삭제 등)와 비밀번호는 언제나 사람이 한다.
const { isAlwaysBlocked, canOpen } = require('./modes');

const FINAL_KO = /보내기|전송|발송|송신|결재|승인|반려|기안|상신|제출|신청|등록|삭제|지우기|제거|비우기|폐기|파기|영구|결제|구매|주문|송금|이체|탈퇴|해지|초기화|포맷|게시|공유|배포|업로드|초대|서명|동의|설치|허용|로그아웃|시스템 종료|다시 시작/;
const FINAL_EN = /(?:^|[^a-z])(?:send|submit|approve|reject|delete|remove|erase|trash|discard|wipe|reset|format|pay|payment|purchase|buy|order|checkout|transfer|unsubscribe|publish|post|share|deploy|upload|invite|sign|agree|accept all|allow|grant|install|uninstall|log ?out|sign ?out|shut ?down|restart)(?:$|[^a-z])/;
// "결재 목록", "삭제 내역 보기"처럼 어디로 가는 이름. 단추는 더 좁게 본다("승인 완료"는 단추면 승인일 수 있다).
const VIEW = /(?:목록|내역|현황|조회|이력|열기|보기|닫기|검색|찾기|폴더|안내|방법|list|history|view|open|close|search|guide|preview)$/;
const PLACE = /(?:목록|내역|현황|조회|대기|완료|이력|보관|함|폴더|항목|설정|방법|안내|규정|메뉴|건|history|list|folder|items?|settings|guide)$/;
const CONFIRM = /^(?:확인|예|네|그래|계속|진행|적용|닫고 계속|ok|okay|yes|y|continue|proceed|apply|confirm|done)$/;
const SERIOUS = /정말|되돌릴 수|복구할 수|영구/;
const BUTTONS = new Set(['Button', 'SplitButton', 'MenuItem', 'CheckBox', 'RadioButton', 'Custom', 'Group', 'Image', 'Text', 'Pane']);
const FIELDS = new Set(['Edit', 'Document', 'ComboBox', 'Spinner', 'Slider']);
const SEARCH = /검색|찾기|조회|필터|search|find|filter|query/;
const BROWSERS = new Set(['chrome', 'msedge', 'whale', 'firefox', 'brave', 'opera', 'vivaldi', 'iexplore']);
const VAULT = /keypass|keepass|1password|bitwarden|lastpass|dashlane|password\s*manager|비밀번호\s*(?:관리|보관함|저장소)|자격\s*증명\s*(?:관리|저장소)/iu;
const SYSTEM = /^(?:taskmgr|mmc|systemsettings|control|securityhealth\w*|sechealthui|consent|credentialuibroker|logonui|lockapp|regedt32)$/i;

const plain = (v) => String(v ?? '').normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const words = (v) => plain(v).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase(); // btnSend, delete-item 같은 이름도 알아본다
const final = (v) => { const w = words(v); return FINAL_KO.test(w.replace(/ /g, '')) || FINAL_EN.test(w); };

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
function refusePress(item, around = '') {
  const name = plain(item.name);
  if (item.password) return '비밀번호 칸은 직접 해 줘.';
  if (FIELDS.has(item.type)) return '';
  const button = BUTTONS.has(item.type);
  if (button && !name && !plain(item.help)) return final(item.code) ? `"${plain(item.code)}" 단추는 직접 눌러 줘.` : '이름이 없는 단추라 무엇을 하는지 알 수 없어. 직접 눌러 줘.';
  const said = final(name) || final(item.help) || (button && final(item.code));
  // 메일 제목이나 메뉴처럼 "어디로 가는" 글에는 이런 말이 흔히 들어 있다. 짧게 그 말만 적힌 것만 막는다.
  const push = ['Button', 'SplitButton', 'CheckBox', 'RadioButton'].includes(item.type);
  const place = VIEW.test(words(name)) || (!push && (PLACE.test(words(name)) || (!button && name.length > 8)));
  if (said && !place) return `"${(name || plain(item.help) || plain(item.code)).slice(0, 30)}"은(는) 되돌리기 어려울 수 있어서 직접 눌러 줘.`;
  if (CONFIRM.test(words(name)) && (final(around) || SERIOUS.test(around))) return `"${plain(around).slice(0, 60)}"에 답하는 단추라 직접 눌러 줘.`;
  return '';
}
function refuseWrite(item) {
  if (item.password || /비밀번호|패스워드|암호|인증 ?번호|주민|카드 ?번호|password|passwd|\botp\b|\bpin\b/i.test(`${plain(item.name)} ${words(item.code)} ${plain(item.help)}`)) return '비밀번호나 인증번호 칸은 직접 적어 줘.';
  if (!FIELDS.has(item.type)) return '글을 적는 칸이 아니야.';
  return '';
}

const MOVES = new Set(['tab', 'shift+tab', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'escape', 'f2', 'f3', 'f5', 'ctrl+home', 'ctrl+end', 'ctrl+f', 'ctrl+s', 'ctrl+z', 'ctrl+y', 'alt+down', 'shift+up', 'shift+down']);
const EDITS = new Set(['backspace', 'delete', 'ctrl+a', 'shift+home', 'shift+end']);
// 키는 정해 둔 것만. Enter와 Space는 지금 골라진 것이 무엇인지 보고 정한다(메신저에서는 Enter가 보내기다).
function refuseKeys(keys, focused, around = '') {
  const combo = [...keys].join('+');
  if (MOVES.has(combo)) return '';
  if (EDITS.has(combo)) return focused && FIELDS.has(focused.type) && !focused.password ? '' : '글을 적는 칸에서만 쓸 수 있는 키야.';
  if (combo === 'enter' || combo === 'space') {
    if (!focused) return '무엇이 골라져 있는지 알 수 없어서 누르지 않았어.';
    if (focused.type === 'Edit' || focused.type === 'Document') return combo === 'enter' && SEARCH.test(`${words(focused.name)} ${words(focused.code)} ${words(focused.help)}`) ? '' : '여기서 Enter를 누르면 보내질 수 있어서 직접 눌러 줘.';
    return refusePress(focused, around);
  }
  return `${combo} 키는 쓰지 않기로 했어.`;
}

module.exports = { refuseWindow, refusePress, refuseWrite, refuseKeys, leftSite, siteOf, isBrowser, plain, VAULT };
