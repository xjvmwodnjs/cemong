'use strict';
/* 뒤에서 하는 웹의 규칙. 어느 주소를 열어도 되는지, 무엇을 바로 누르고 무엇을 물어보고 무엇을 사람에게 넘기는지를 AI의 판단에 기대지 않고 여기서 정한다.
   누르기의 세 갈래: go 바로 / ask 무엇을 적었는지 카드로 보여 주고 물어본 뒤 / hand 하던 페이지를 꺼내 사람이 직접 */
const guard = require('../computer/guard');
const { canOpen } = require('../computer/modes');
const site = require('../site');

// 적은 것을 넘기는 단추. 잘못 눌러도 고칠 수 있는 편이라 확인을 받고 누른다. 보내기, 결재, 삭제, 결제 등은 여기에 없으므로 사람에게 넘어간다
const SOFT = /저장|등록|신청|제출|접수|예약(?:하기)?|업로드|반영|적용|(?<![a-z])(?:save|submit|register|upload|reserve|apply)(?![a-z])/gi;
const SAVES = /저장(?!소|됨|된|목록)|반영|적용|(?:^|[^a-z])(?:save|apply)(?:$|[^a-z])/i;
const PRESSED = new Set(['Button', 'Custom', 'MenuItem', 'Hyperlink']);
const strip = (v) => guard.plain(v).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(SOFT, ' ').trim();

// 사이트를 가르는 단위. mail.example.internal과 sso.example.internal은 같은 곳으로 본다
const SECOND = new Set(['co', 'or', 'go', 'ac', 'ne', 're', 'pe', 'com', 'net', 'org', 'gov', 'edu']);
function homeOf(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':')) return h;
  const p = h.split('.');
  return p.slice(p.length > 2 && p.at(-1).length === 2 && SECOND.has(p.at(-2)) ? -3 : -2).join('.');
}
const parse = (raw) => { try { const u = new URL(raw); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u : null; } catch { return null; } };
const hostOf = (url) => parse(url)?.host || '';
const sameHome = (a, b) => { const [x, y] = [parse(a), parse(b)]; return Boolean(x && y) && (x.host === y.host || (x.hostname !== y.hostname && homeOf(x.hostname) === homeOf(y.hostname))); };
// 회사 안의 주소처럼 생겼는가. 밖의 사이트에 AI가 지은 글을 적을 때만 물어보려고 본다
const INNER = /^(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.|\.(?:internal|local|corp|lan|intra|intranet)$/;
const inside = (url, hosts = []) => { const u = parse(url); return Boolean(u) && (!u.hostname.includes('.') || INNER.test(u.hostname) || canOpen(url, hosts)); };

// 사용자가 친 말 속의 주소. "portal.example.internal/mail 열어서"처럼 https를 빼고 적은 것도 안다
const SAID = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+(?::\d{2,5})?(?:\/[^\s"'<>가-힣]*)?|https?:\/\/[^\s"'<>가-힣]+|(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])(?::\d{2,5})?(?:\/[^\s"'<>가-힣]*)?/gi;
const clean = (v) => v.replace(/[),.;!?\]]+$/, '');
function addresses(text) { return [...String(text || '').matchAll(SAID)].map((m) => clean(m[0])).map((v) => parse(/^https?:/i.test(v) ? v : [/^[\d.:]+(?:\/|$)/.test(v) ? 'http:' : 'https:', v].join('//'))).filter(Boolean).map((u) => u.href); }
const same = (a, b) => { const [x, y] = [parse(a), parse(b)]; return Boolean(x && y) && x.host === y.host && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') && x.search === y.search; };

/* 열어도 되는가. no면 까닭, ok면 바로, 아니면 물어본다.
   said: 사용자가 친 말, known: 전에 가 본 곳의 주소, page: 지금 보고 있는 페이지 */
function mayOpen(raw, { said = '', known = [], page = null, only = [], off = false } = {}) {
  if (off) return { no: '회사에서 웹 대신 하기를 꺼 두었어.' };
  const u = parse(raw);
  if (!u) return { no: 'http나 https로 시작하는 주소만 열 수 있어.' };
  if (only.length && !canOpen(u.href, only)) return { no: `팀에서 허락한 사이트가 아니라서 열 수 없어(${u.hostname}).` };
  const loop = /^(?:127\.|localhost$|\[?::1)/.test(u.hostname);
  const mine = addresses(said);
  if (mine.some((v) => same(v, u.href) || (hostOf(v) === u.host && !loop))) return { ok: true };
  if (loop && !mine.some((v) => hostOf(v) === u.host) && hostOf(page?.url) !== u.host) return { no: '이 PC 안의 주소는 직접 말해 준 것만 열 수 있어.' };
  if (page && (sameHome(page.url, u.href) || page.items.some((i) => i.href === u.href && sameHome(page.url, i.href)))) return { ok: true };
  // 가 본 곳이라도, 주소에 글을 실어 보내는 것은 사용자가 말한 주소일 때만 묻지 않는다
  if (known.some((k) => same(k, u.href) || (hostOf(k) === u.host && (inside(u.href, only) || (!u.search && u.pathname.length < 120))))) return { ok: true };
  return { ask: true };
}

// 누르기의 갈래
function pressOf(item, around = '') {
  if (!item.enabled) return { tier: 'no', why: `"${item.name}"은(는) 지금 누를 수 없는 상태야.` };
  if (item.kind === 'file') return { tier: 'hand', why: '파일 고르기는 직접 해 줘.' };
  const why = guard.refusePress(item, around);
  if (why) {
    if (item.password || !PRESSED.has(item.type)) return { tier: 'hand', why };
    const rest = { ...item, name: strip(item.name) || '다음', help: strip(item.help), code: strip(item.code) };
    return guard.refusePress(rest, strip(around) || (around ? '내용' : '')) ? { tier: 'hand', why } : { tier: 'ask' }; // "휴가를 신청하시겠습니까?"의 확인은 물어보고 누른다
  }
  return { tier: PRESSED.has(item.type) && item.type !== 'Hyperlink' && SAVES.test(guard.plain(item.name)) ? 'ask' : 'go' };
}
// 페이지가 띄운 확인 상자("저장하시겠습니까?")에 예라고 해도 되는가
const confirmOf = (text) => (guard.refusePress({ type: 'Button', name: strip(text).slice(0, 200) || '확인', enabled: true }) ? 'hand' : 'ask');
const writeOf = (item, text) => (item.fixed && !/날짜|일자|기한|\bdate\b|\bday\b/i.test(`${item.name} ${item.code || ''}`) ? '고칠 수 없게 되어 있는 칸이야.' : guard.refuseWrite({ ...item, name: item.name || '', writable: true }, text));
const keyOf = (keys, item, around) => guard.refuseKeys(keys, item && { ...item, name: item.name || '' }, around);
const chooseOf = (item, option) => guard.refuseChoose(item, option);

/* site/web.json: 팀이 함께 쓰는 곳과 규칙. { "places": [{ "name": "메일", "url": "https 주소", "words": ["웹메일"], "about": "…" }] }
   없어도 된다. 누구나 주소를 말하면 되고, 한 번 가 본 곳은 그 사람의 PC가 기억한다 */
function teamPlaces(file = site.sitePath('web.json')) {
  let raw; try { raw = JSON.parse(require('node:fs').readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (e) { return { places: [], problems: e.code === 'ENOENT' ? [] : ['site/web.json을 읽지 못했어. 쉼표와 따옴표를 확인해 줘.'] }; }
  const problems = []; const places = [];
  for (const [n, p] of (Array.isArray(raw?.places) ? raw.places : []).entries()) {
    if (typeof p?.name !== 'string' || !p.name.trim() || !parse(p.url)) { problems.push(`site/web.json의 ${n + 1}번째 곳에는 name과 https로 시작하는 url이 있어야 해.`); continue; }
    places.push({ name: p.name.trim().slice(0, 40), url: parse(p.url).href, words: (Array.isArray(p.words) ? p.words : []).filter((w) => typeof w === 'string').slice(0, 10), about: typeof p.about === 'string' ? p.about.slice(0, 300) : '', team: true });
  }
  return { places, problems };
}
module.exports = { mayOpen, pressOf, confirmOf, writeOf, keyOf, chooseOf, homeOf, hostOf, sameHome, inside, addresses, teamPlaces, parse };
