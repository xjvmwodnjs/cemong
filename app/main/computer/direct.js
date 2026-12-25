'use strict';
// 바로 하기. 채팅으로 시킨 말이 곧 허락이다. 그래서 "정말 사용자가 이 창에 시킨 일인가"를 AI가 아니라 여기서 코드로 본다.
// 남이 쓴 글(메일, 웹 화면)을 읽은 뒤에는, 사용자가 이번 말에서 직접 말했거나 읽기 전에 미리 정해 둔 창만 카드 없이 맡는다.
const { describe } = require('./screenText');
const { withoutPrivate } = require('../privacy/intake');
const site = require('../site');
const guard = require('./guard');

// 사람이 부르는 이름. 앞의 것이 답할 때 쓰는 이름이고, 왼쪽은 실행 파일 이름이다.
const NICK = { chrome: ['크롬', 'chrome', '브라우저', '인터넷'], msedge: ['엣지', 'edge', '브라우저', '인터넷'], whale: ['웨일', 'whale', '브라우저', '인터넷'], firefox: ['파이어폭스', '브라우저'], excel: ['엑셀', 'excel'], winword: ['워드', 'word'], powerpnt: ['파워포인트', '피피티', 'powerpoint', 'ppt'],
  outlook: ['아웃룩', 'outlook', '메일'], notepad: ['메모장', 'notepad'], explorer: ['탐색기'], hwp: ['한글', '아래한글', 'hwp'], mspaint: ['그림판'], acrobat: ['아크로뱃', 'pdf'], onenote: ['원노트', 'onenote'], teams: ['팀즈', 'teams'] };
const LOOSE = new Set(['브라우저', '인터넷', '메일', 'pdf', '한글', 'word']); // 다른 뜻으로도 쓰는 말. 혼자서는 프로그램을 뜻한다고 보지 않는다
const norm = (v) => guard.plain(v).toLowerCase().replace(/[\s:*…"'“”‘’]+/g, '');
const names = (app) => [...(NICK[String(app).toLowerCase()] || []), String(app).toLowerCase(), ...[...site.words().apps].filter(([, a]) => a.toLowerCase().replace(/\.exe$/, '') === String(app).toLowerCase()).map(([alias]) => alias)];

const usable = (config) => config?.capabilities?.computer !== false && config?.computer?.mode === 'drive' && config.computer.tasks !== false && config.computer.adapter !== 'opendive';
const isDirect = (config) => usable(config) && config.computer.direct === true;

// 이름 → 실행 파일 이름. 아는 프로그램만 연다. 하나로 정해지지 않으면 ''.
function programOf(name) {
  const said = norm(String(name ?? '').replace(/\s좀$/, '')).replace(/(?:프로그램|앱|창)$/, '');
  if (!said) return '';
  const alias = [...site.words().apps].find(([k]) => norm(k) === said);
  if (alias) return alias[1].replace(/\.exe$/i, '');
  const hit = Object.entries(NICK).filter(([app, list]) => app === said || (list.some((n) => norm(n) === said) && !['브라우저', '인터넷', '메일', 'pdf'].includes(said))); // "메일 열어 줘"는 먹인 메일일 수도 있다
  return hit.length === 1 ? hit[0][0] : '';
}

// 사용자의 말에 이 창이 나오는가.
const TITLE_SKIP = /^(?:chrome|excel|word|google|microsoft|edge|새|탭|제목|없음|문서|파일|창|화면|읽기|전용|호환|모드|자동|저장|저장됨|목록|관리|시스템|페이지|메인|home|untitled|the)$/i;
function mentions(text, { title, app }) {
  const said = norm(text);
  if (!said) return false;
  const called = names(app).some((n) => n.length >= 2 && (LOOSE.has(n) ? new RegExp(`${n}\\s*(?:창|화면|에서|에다|에|프로그램)(?!\\s*(?:온|받은|있는|나온))`, 'i').test(guard.plain(text)) : said.includes(norm(n))));
  if (called) return true;
  const parts = guard.plain(title).split(/[\s\-–—|·()[\]{}<>/\\,:]+/).map((p) => p.replace(/\.[a-z]{2,5}$/i, '')).filter((p) => p.length >= 2 && !TITLE_SKIP.test(p) && !names(app).includes(p.toLowerCase()));
  return parts.some((p) => p.length >= 4 && said.includes(norm(p))) || parts.filter((p) => said.includes(norm(p))).length >= 2;
}
// 읽어 달라는 말이 아니라 그 창을 만져 달라는 말인가. 남의 글을 읽은 뒤에는 이름만 나온 창("참고로 엑셀에도 있어")을 허락으로 보지 않는다. 헷갈리면 카드로 묻는다.
const TOUCH = /(?:적어|입력해|써|넣어|채워|눌러|클릭해|골라|선택해|체크해|표시해|바꿔|고쳐|수정해|저장해|열어|켜|띄워|옮겨|붙여|복사해|작성해|만들어|추가해|지워|내려|올려|넘겨|이동해|(?:에서|에|좀|도|대로)\s*해)\s*(?:넣어\s*|놓고\s*)?(?:줘|주세요|줄래|주라|봐|놔|둬|$)|(?:적|입력하|쓰|써넣|넣|채우|누르|클릭하|고르|선택하|체크하|바꾸|고치|수정하|저장하|열|켜|옮기|붙이|복사하|작성하|만들|추가하)고(?:\s|$)/;
function asks(text, names) {
  return guard.plain(String(text ?? '').replace(/\r?\n/g, ' . ')).split(/[.!?]+(?=\s|$)/).some((part) => {
    if (!names(part)) return false;
    const parts = part.trim().split(' ');
    const at = parts.findIndex((_, i) => names(parts.slice(0, i + 1).join(' ')));
    return at >= 0 && TOUCH.test(parts.slice(at).join(' ').trim());
  });
}
const HERE = /(?:이|지금|현재|보고\s*있는|열려\s*있는|앞에\s*있는|맨\s*앞)\s*(?:창|화면|페이지|문서|파일|표|시트|양식)|화면(?:에|에서|을|의)|여기(?:에|서|다)?(?:\s|$)/;

// 이 창을 카드 없이 맡아도 되는가. name은 AI가 부른 이름(없으면 맨 앞 창).
function mayStart(ctx, config, bound, name) {
  if (ctx.unattended || !ctx.asked || !usable(config)) return false; // 예약한 일, 남이 시킨 일은 언제나 안 된다
  if (ctx.screen?.handle === bound.handle) return true; // 사용자가 입력창에서 직접 고른 창
  if (config.computer.direct !== true) return false;
  if (!ctx.tainted || ctx.screens?.has(bound.handle)) return true;
  if ((ctx.plannedScreens || []).some((p) => p && (norm(bound.title).includes(p) || names(bound.app).some((n) => norm(n) === p)))) return true;
  return asks(ctx.asked, (t) => mentions(t, bound)) || (!name && asks(ctx.asked, (t) => HERE.test(t)));
}
// 카드의 "앞으로는 바로 하기"를 눌렀을 때. 팀 정책이 막아 두었으면 설정이 바뀌지 않으므로 묻지 않고 넘어가지 않는다.
const offerOf = ({ config, apply }) => ({
  canOffer: (what) => what === 'direct' && usable(config.get()) && config.get().computer.direct !== true && config.policy?.locked?.computer?.direct === undefined,
  onOffer: (what) => what === 'direct' && apply({ computer: { direct: true } })?.computer?.direct === true
});
// 입력창의 "화면에서 하기"가 보여 줄 맨 앞 업무 창
async function frontWindow(tasks, config) {
  if (!usable(config)) return { ok: false, off: true };
  let list;
  try { list = await tasks.windows(); } catch (e) { return { ok: false, error: e.message }; } // 도우미가 켜지지 않는 PC
  const w = list.find((x) => !x.floating);
  if (!w) return { ok: false, error: '열려 있는 창이 없어.' };
  const no = guard.refuseWindow({ title: w.title, app: w.app, site: '' }, { apps: config.computer.apps });
  return no ? { ok: false, error: no } : { ok: true, item: { handle: String(w.handle), title: w.title.slice(0, 80), app: names(w.app)[0] } };
}
// 카드 없이 맡은 창을 적어 둔다. 같은 말 안에서 여러 창을 오갈 수 있다. 다음 창은 아직 남의 글을 읽기 전일 때 정한 것만 믿는다.
function remember(ctx, bound, next = []) {
  (ctx.screens ||= new Set()).add(bound.handle);
  if (!ctx.tainted) ctx.plannedScreens = next.slice(0, 4).map(norm).filter((n) => n.length >= 2);
}

const JOB = /적어|입력|써\s*(?:줘|주|넣)|눌러|클릭|골라|선택|체크|채워|스크롤|내려|올려|붙여|옮겨|저장|닫아|바꿔|고쳐|지워|정리해|만들어|찾아|복사|넘겨|읽어|봐\s*줘/;
const quote = (title, text) => `<자료 제목="${String(title).replace(/["<>]/g, ' ')}">\n${text.replace(/<\/?자료/g, '(자료')}\n</자료>`;

// 말만 보고도 어느 창의 일인지 알 때는 창을 먼저 읽어 첫 물음에 함께 싣는다. AI를 한 번 덜 기다린다.
async function openScreen({ ctx, config, computer, text }) {
  if (!ctx || ctx.unattended || !ctx.asked || !computer?.tasks || !usable(config)) return '';
  const { tasks } = computer;
  let target = null;
  if (ctx.screen) target = { handle: ctx.screen.handle };
  else {
    if (config.computer.direct !== true || !JOB.test(text) || ctx.tainted) return '';
    const fits = (await tasks.windows()).filter((w) => mentions(text, w));
    if (fits.length !== 1) return '';
    [target] = fits;
  }
  try {
    const bound = await tasks.prepare(target, { signal: ctx.signal });
    if (!mayStart(ctx, config, bound, bound.title)) return '';
    const screen = await tasks.begin(bound, { signal: ctx.signal, session: ctx.session, direct: true, quiet: true });
    remember(ctx, bound);
    return `사용자가 화면에서 할 일을 시켰고, 아래 창은 이미 맡아 두었다. screen_start 없이 바로 screen_do로 할 것(#번호를 그대로 쓴다). 화면 일이 아니면 이 창은 무시할 것.\n${quote(bound.title, withoutPrivate(describe(screen)))}`;
  } catch (e) {
    if (ctx.signal?.aborted) throw e;
    if (ctx.screen) return `사용자가 고른 창을 맡지 못했다: ${e.friendly ? e.message : '창을 읽지 못함'}`;
    return '';
  }
}
module.exports = { NICK, offerOf, frontWindow, names, norm, usable, isDirect, programOf, mentions, asks, mayStart, remember, openScreen, JOB };
