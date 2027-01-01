'use strict';
// 바로 하기. 채팅으로 시킨 말이 곧 허락이다. 그래서 "정말 사용자가 이 창에 시킨 일인가"를 AI가 아니라 여기서 코드로 본다.
// 남이 쓴 글(메일, 웹 화면)을 읽은 뒤에는, 사용자가 이번 말에서 직접 말했거나 읽기 전에 미리 정해 둔 창만 카드 없이 맡는다.
const { describe } = require('./screenText');
const { withoutPrivate } = require('../privacy/intake');
const site = require('../site');
const guard = require('./guard');
const request = require('./asks');

// 사람이 부르는 이름. 앞의 것이 답할 때 쓰는 이름이고, 왼쪽은 실행 파일 이름이다.
const NICK = { chrome: ['크롬', 'chrome', '브라우저', '인터넷'], msedge: ['엣지', 'edge', '브라우저', '인터넷'], whale: ['웨일', 'whale', '브라우저', '인터넷'], firefox: ['파이어폭스', '브라우저'], excel: ['엑셀', 'excel'], winword: ['워드', 'word'], powerpnt: ['파워포인트', '피피티', 'powerpoint', 'ppt'],
  outlook: ['아웃룩', 'outlook', '메일'], notepad: ['메모장', 'notepad'], explorer: ['탐색기'], hwp: ['한글', '아래한글', 'hwp'], mspaint: ['그림판'], acrobat: ['아크로뱃', 'pdf'], onenote: ['원노트', 'onenote'], teams: ['팀즈', 'teams'] };
const LOOSE = new Set(['브라우저', '인터넷', '메일', 'pdf', '한글', 'word']); // 다른 뜻으로도 쓰는 말. 혼자서는 프로그램을 뜻한다고 보지 않는다
const norm = (v) => guard.plain(v).toLowerCase().replace(/[\s:*…"'“”‘’]+/g, '');
const names = (app) => [...(NICK[String(app).toLowerCase()] || []), String(app).toLowerCase(), ...[...site.words().apps].filter(([, a]) => a.toLowerCase().replace(/\.exe$/, '') === String(app).toLowerCase()).map(([alias]) => alias)];

const usable = (config) => config?.capabilities?.computer !== false && config?.computer?.mode === 'drive' && config.computer.tasks !== false && config.computer.adapter !== 'opendive';
const isDirect = (config) => usable(config) && config.computer.direct === true;
// 아직 켜지 않았지만, 꼭 필요한 일이면 "내가 대신 해 볼까?" 하고 물어봐도 되는가. "안 해"를 고른 사람과 회사가 막은 곳에서는 묻지 않는다
const ALLOWED = { capabilities: { computer: true }, computer: { mode: 'drive', tasks: true, direct: false } };
const askable = (config, locked = {}) => config?.computer?.mode === 'off' && config.computer.offer !== false && config.computer.tasks !== false && config.computer.adapter !== 'opendive'
  && Object.entries(ALLOWED).every(([group, keys]) => Object.entries(keys).every(([k, v]) => k === 'direct' || (locked?.[group]?.[k] ?? v) === v));
// 브라우저로 하는 일은 뒤에서 한다(web/). 창을 맡는 것은 사용자가 그 창을 고르거나 거기서 해 달라고 했을 때, 또는 뒤에서 해 보고도 안 됐을 때다
const isBrowser = (app) => (NICK[String(app).toLowerCase()] || []).includes('브라우저');
const IN_VIEW = /(?:이|그|지금|보고\s*있는|보이는|열려\s*있는|열어\s*둔|띄워\s*둔)\s*(?:창|화면|탭)|(?:창|화면|탭)에(?:서|다|다가)|직접\s*(?:눌러|적어|해)/;
const picked = (ctx, bound) => Boolean(bound.handle && ctx.screen?.handle === bound.handle);
function toWeb(ctx, config, bound) {
  if (!isBrowser(bound.app) || config.capabilities?.web !== true || !ctx.web || picked(ctx, bound) || IN_VIEW.test(String(ctx.asked || ''))) return false;
  const told = ctx.toldWeb ?? 0;
  if (told >= 2 || (told && ctx.triedWeb)) return false;
  ctx.toldWeb = told + 1;
  return true;
}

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
const titleWords = (title) => guard.plain(title).split(/[\s\-–—|·()[\]{}<>/\\,:]+/).map((p) => p.replace(/\.[a-z]{2,5}$/i, '')).filter(Boolean);
// 제목을 부른 대로 말했는가. "신청 목록"처럼 이어진 두 낱말이거나, "신청 창"처럼 창이라고 말한 한 낱말.
function titled(text, { title, app }) {
  const said = norm(text); const words = titleWords(title);
  const own = (p) => p.length >= 2 && !TITLE_SKIP.test(p) && !names(app).includes(p.toLowerCase());
  return words.some((p, i) => (own(p) && (said.includes(`${norm(p)}창`) || said.includes(`${norm(p)}화면`)))
    || (i + 1 < words.length && (own(p) || own(words[i + 1])) && norm(p + words[i + 1]).length >= 4 && said.includes(norm(p + words[i + 1]))));
}
function mentions(text, { title, app }) {
  const said = norm(text);
  if (!said) return false;
  const called = names(app).some((n) => n.length >= 2 && (LOOSE.has(n) ? new RegExp(`${n}\\s*(?:창|화면|에서|에다|에|프로그램)(?!\\s*(?:온|받은|있는|나온))`, 'i').test(guard.plain(text)) : said.includes(norm(n))));
  if (called || titled(text, { title, app })) return true;
  const parts = titleWords(title).filter((p) => p.length >= 2 && !TITLE_SKIP.test(p) && !names(app).includes(p.toLowerCase()));
  return parts.some((p) => p.length >= 4 && said.includes(norm(p))) || parts.filter((p) => said.includes(norm(p))).length >= 2;
}
// 읽어 달라는 말이 아니라 그 창을 만져 달라는 말인가. 남의 글을 읽은 뒤에는 이름만 나온 창("참고로 엑셀에도 있어")을 허락으로 보지 않는다.
const asks = (text, fits) => request.asks(text, fits, Object.values(NICK).flat());
const HERE = /(?:이|지금|현재|보고\s*있는|열려\s*있는|앞에\s*있는|맨\s*앞)\s*(?:창|화면|페이지|문서|파일|표|시트|양식)|화면(?:에|에서|을|의)|여기(?:에|서|다)?(?:\s|$)/;

// 이 창을 카드 없이 맡아도 되는가. name은 AI가 부른 이름(없으면 맨 앞 창).
function mayStart(ctx, config, bound, name) {
  if (ctx.unattended || !ctx.asked || !usable(config)) return false; // 예약한 일, 남이 시킨 일은 언제나 안 된다
  if (picked(ctx, bound)) return true; // 사용자가 입력창에서 직접 고른 창
  if (config.computer.direct !== true) return false;
  if (!ctx.tainted || ctx.screens?.has(bound.handle)) return true;
  if ((ctx.plannedScreens || []).some((p) => p && (norm(bound.title).includes(p) || names(bound.app).some((n) => norm(n) === p)))) return true;
  return asks(ctx.asked, (t) => mentions(t, bound)) || (!name && asks(ctx.asked, (t) => HERE.test(t)));
}
// 고쳐 달라는 말은 없어도, 사용자가 이번 말에서 부른 창은 보기만 할 수 있다. 적고 누르는 것은 task.js가 막고, 그때는 카드로 묻는다.
const mayLook = (ctx, config, bound, name) => isDirect(config) && !ctx.unattended && Boolean(ctx.asked) && !ctx.looked?.has(bound.handle) && (mentions(ctx.asked, bound) || (!name && HERE.test(ctx.asked)));
// 카드의 "앞으로는 바로 하기"를 눌렀을 때. 팀 정책이 막아 두었으면 설정이 바뀌지 않으므로 묻지 않고 넘어가지 않는다.
const offerOf = ({ config, apply, folder }) => ({
  canOffer: (what) => (what === 'folder' ? folder?.canTrust() === true : what === 'direct' && usable(config.get()) && config.get().computer.direct !== true && (typeof config.policy === 'function' ? config.policy() : config.policy)?.locked?.computer?.direct === undefined),
  onOffer: (what, forWhat) => (what === 'folder' ? folder?.setTrust(true, forWhat) === true : what === 'direct' && apply({ computer: { direct: true } })?.computer?.direct === true)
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

// 말에 나온 창들을 나온 차례대로. 한 이름에 창이 둘 맞으면 어느 것인지 모르므로 빈 목록.
function inOrder(text, windows) {
  const words = guard.plain(text).split(' ');
  const found = windows.filter((w) => mentions(text, w)).map((w) => ({ w, at: words.findIndex((_, i) => mentions(words.slice(0, i + 1).join(' '), w)) })).sort((a, b) => a.at - b.at);
  return new Set(found.map((f) => f.at)).size === found.length ? found.map((f) => f.w) : [];
}

// 말만 보고도 어느 창의 일인지 알 때는 창을 먼저 읽어 첫 물음에 함께 싣는다. AI를 한 번 덜 기다린다.
async function seeScreen({ ctx, config, computer, text }, first) {
  if (!ctx || ctx.unattended || !ctx.asked || !computer?.tasks || !usable(config)) return '';
  const { tasks } = computer;
  let target = null; let others = [];
  if (ctx.screen) target = { handle: ctx.screen.handle };
  else {
    if (config.computer.direct !== true || (ctx.tainted && !first)) return '';
    const list = await tasks.windows();
    const known = first ? list.filter((w) => norm(w.title) === norm(first)) : [];
    if (known.length !== 1 && (ctx.tainted || !JOB.test(text)) && !list.some((w) => titled(text, w))) return ''; // "엑셀이 뭐야?"에 엑셀 창을 읽지 않는다
    [target, ...others] = known.length === 1 ? known : inOrder(text, list);
    if (!target || others.length > 3 || (known.length !== 1 && isBrowser(target.app) && config.capabilities?.web === true && !IN_VIEW.test(text))) return '';
  }
  try {
    const bound = await tasks.prepare(target, { signal: ctx.signal });
    if (!mayStart(ctx, config, bound, bound.title)) return '';
    const screen = await tasks.begin(bound, { signal: ctx.signal, session: ctx.session, direct: true, quiet: true });
    remember(ctx, bound);
    return `사용자가 화면에서 할 일을 시켰고, 아래 창은 이미 맡아 두었다. screen_start 없이 바로 screen_do로 할 것(#번호를 그대로 쓴다). 화면 일이 아니면 이 창은 무시할 것.${others.length ? ` 말에 나온 다른 창: ${others.map((w) => `"${guard.plain(w.title).slice(0, 60)}"`).join(', ')}. 그 창으로 옮길 때는 이 이름으로 screen_start를 부를 것.` : ''}\n${quote(bound.title, withoutPrivate(describe(screen)))}`;
  } catch (e) {
    if (ctx.signal?.aborted) throw e;
    if (ctx.screen) return `사용자가 고른 창을 맡지 못했다: ${e.friendly ? e.message : '창을 읽지 못함'}`;
    return '';
  }
}
// 외운 일의 이름이 나온 말이면 그 순서도 함께 알려 준다(learned.js).
async function openScreen(p) {
  const known = p.ctx?.asked && !p.ctx.unattended && usable(p.config) ? p.computer?.recall?.(p.text) : null;
  // 이름을 불러 시킨 것이면, 그 일의 창들은 사용자가 직접 정한 것이다.
  const said = known && asks(p.text, (t) => norm(t).includes(norm(known.name)));
  if (said) p.ctx.plannedScreens = known.windows.slice(0, 4).map(norm).filter((n) => n.length >= 2);
  return [known?.text, await seeScreen(p, said ? known.windows[0] : '')].filter(Boolean).join('\n\n');
}
module.exports = { NICK, ALLOWED, offerOf, frontWindow, names, norm, usable, isDirect, askable, toWeb, programOf, mentions, asks, mayStart, mayLook, remember, openScreen, JOB };
