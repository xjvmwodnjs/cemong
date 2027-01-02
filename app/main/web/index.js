'use strict';
/* 뒤에서 하는 웹. 어떤 주소든 엣지나 크롬으로 화면 밖에서 열어 읽고, 누르고, 적는다. 막히거나 꼭 사람이 봐야 하면 "창 볼래?" 하고, 누르면 하던 페이지가 그대로 나온다.
   어디를 열고 무엇을 누를지는 rules.js, 한 걸음씩 하는 일은 steps.js, 로그인은 signin.js, 기억한 길은 route.js, 페이지를 만지는 손은 tab.js가 맡는다. 한 번에 한 가지 일만 한다. 설명은 docs/WEB.md */
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { locate, openBrowser, openInner, NAMES } = require('./browser');
const { createTab, sleep } = require('./tab');
const { createRoutes, TITLE } = require('./route');
const { blocked, PRIVATE } = require('./say');
const { createFiles } = require('./files');
const { createSteps, oops } = require('./steps');
const { createSignIn, locked, cover } = require('./signin');
const rules = require('./rules');

const IDLE = 10 * 60000;   // 이만큼 안 쓰면 브라우저를 닫는다
const flat = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, '');
// "이어서 해 줘"는 앞의 부탁을 이어 하는 말이고, "거기서", "지금 보는 페이지"는 그때마다 다른 곳을 가리키는 말이다. 둘 다 그대로 외우지 않는다
const GOES_ON = /^(?:응|어|네|예|그래|좋아|맞아|ㅇㅇ|ok)?[\s,.!]*(?:(?:창에서\s*)?(?:내가\s*)?(?:할\s*일은\s*)?(?:다\s*)?(?:했어|됐어|로그인했어|끝났어|눌렀어)[\s,.!]*)?(?:(?:이어서|계속|마저|다시)\s*(?:해|진행|시도)?\s*(?:해|봐)?\s*(?:줘|주세요|줄래)?)?[\s,.!]*$/i;
const POINTS = /(?:^|\s)(?:거기|여기|이거|그거|이것|그것|방금|아까|(?:이|그|저|지금|현재)\s*(?:보(?:는|고|던)|페이지|사이트|화면|창|주소|글|목록|표|건|거|항목|링크|메일)|다음\s*(?:페이지|쪽|거|것))/;
function broken(page) {
  const e = page.failed || '';
  if (/NAME_NOT_RESOLVED|ADDRESS/.test(e)) return '그런 주소를 찾지 못했어. 주소를 다시 확인해 줘(회사 안에서만 열리는 곳이면 회사 네트워크인지도).';
  if (/TIMED_OUT|TIMEOUT|CONNECTION/.test(e)) return '그 사이트가 답하지 않아. 잠깐 뒤에 다시 해 볼게.';
  if (/CERT|SSL/.test(e)) return '그 사이트의 인증서를 믿을 수 없다고 나와서 열지 않았어.';
  return /BLOCKED/.test(e) ? '이 PC의 규칙이 그 사이트를 막고 있어.' : `페이지를 열지 못했어(${e.replace(/^net::/, '') || page.status || '알 수 없음'}).`;
}

/* dir: 브라우저 프로필을 둘 곳, tuck: 작업표시줄에서 감추는 도우미, electron: 엣지도 크롬도 없을 때 쓸 { BrowserWindow, session }
   saidBefore(host): 사용자가 전에 이 대화에서 말한 주소인가, onState: 화면의 상태 줄, onNeed: 사람이 봐야 할 때 */
const NO_LOGINS = { locked: () => false, at: () => null, offer: () => null, open: () => null, often: () => false, went() {}, wrong() {}, join: () => null, leave() {}, canKeep: () => false };
function createWeb({ dir, kv, getConfig, mask = (v) => v, screen = null, electron = null, tuck, addFile = null, downloads, here = async () => '', saidBefore = () => false, logins = NO_LOGINS, asking = () => false, onHand, onPrivate, onState = () => {}, onNeed = () => {}, log = () => {}, find = locate, launch = openBrowser, inner = openInner, now = () => new Date(), idleMs = IDLE }) {
  const routes = createRoutes({ kv, mask, now });
  let host = null; let opening = null; let shutting = null; let job = null; let idle = null; let closed = false; let wiping = false; let chain = Promise.resolve();
  const cfg = () => getConfig().web || {};
  const only = () => getConfig().computer?.urlHosts || [];
  const mine = () => kv.get('web:places', []);
  const places = () => { const team = rules.teamPlaces().places; return [...team, ...mine().filter((p) => !team.some((t) => flat(t.name) === flat(p.name)))]; };
  const files = createFiles({ dir, downloads, addFile, onPrivate, cancel: (guid) => host?.send('Browser.cancelDownload', { guid }).catch(() => {}) });

  // ── 브라우저 ──
  async function browser() {
    if (shutting) await shutting;
    if (closed || wiping) throw oops('브라우저가 닫혔어.');
    if (host?.alive()) return host;
    opening ||= (async () => {
      const found = cfg().browser === 'inner' ? null : find(cfg().browser || 'auto'); let made = null; let why = '';
      if (found) { try { made = await launch({ ...found, dir: path.join(dir, found.kind), tuck }); } catch (e) { why = e.message; console.error('[web]', e.message); } }
      if (!made) { if (!electron) throw oops(why || '이 PC에서 엣지나 크롬을 찾지 못했어.'); made = await inner(electron); }
      made.onLost(() => { if (host === made) { lost(); void shut(); } });
      made.on((method, p) => {
        if (method === 'Target.targetCreated' && p.targetInfo.type === 'page' && job?.tabs.some((t) => t.targetId === p.targetInfo.openerId)) void follow(p.targetInfo.targetId);
        else if (method === 'Target.targetDestroyed' && job?.tabs.some((t) => t.targetId === p.targetId)) { job.tabs = job.tabs.filter((t) => t.targetId !== p.targetId); if (!job.tabs.length) lost(); } else if (method === 'Browser.downloadWillBegin') { if (job) files.begin(job.files, p); } else if (method === 'Browser.downloadProgress') void files.progress(job?.files || [], p, job?.stop.signal);
      });
      try { await made.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: files.box(), eventsEnabled: true }); } catch { /* 받는 폴더나 기능이 막혀도 페이지는 열 수 있다 */ }
      host = made;
      if (!made.alive()) { void shut(); throw oops('브라우저가 닫혔어.'); }
      return made;
    })().finally(() => { opening = null; });
    return opening;
  }
  const rest = () => { clearTimeout(idle); if (closed || wiping || shutting || !host) return; idle = setTimeout(() => { if (tabOf()?.shown() || job?.running) rest(); else void shut(); }, idleMs); idle.unref?.(); };
  function shut() {
    return (shutting ||= Promise.resolve().then(async () => {
      clearTimeout(idle);
      await opening?.catch(() => {});
      const h = host; host = null; lost();
      try { await h?.close(); } finally { files.clear(); }
    }).finally(() => { shutting = null; }));
  }
  const lost = () => { if (job) { job.stop.abort(oops('브라우저 창이 닫혀서 여기서 멈췄어.')); drop(); } };
  const drop = () => { if (job) { job = null; state(); } };

  // ── 지금 하는 일 ──
  const tabOf = (j = job) => j?.tabs.at(-1);
  async function makeTab(targetId) {
    const sessionId = await host.attach(targetId);
    const tab = createTab({ host, targetId, sessionId, binding: `w${randomUUID().replace(/-/g, '').slice(0, 12)}` });
    await tab.start(); return tab;
  }
  async function begun(session, said) {
    const h = await browser();
    if (closed || wiping || shutting) throw oops('브라우저가 닫혔어.');
    if (job && tabOf()?.alive()) { job.session = session; if (said !== undefined) job.said = said; return job; }
    const tab = await makeTab(await h.newTab());
    job = { session, said: said || '', tabs: [tab], page: null, trail: [], count: 0, files: [], yes: new Set(), once: '', confirm: null, need: null, doing: '', going: '', running: false, resumed: false, stop: new AbortController(), route: null, wait: true, mute: new Set() };
    return job;
  }
  // 새 창이나 새 탭. 따라가되, 닫히면 원래 페이지로 돌아온다
  async function follow(targetId) {
    const j = job; if (!j) return;
    try {
      const shown = tabOf(j)?.shown(); const tab = await makeTab(targetId);
      if (job !== j) { void tab.close(); return; }
      j.tabs.push(tab); if (shown) void tab.show(box()); else void host?.hide(targetId).catch(() => {});
    } catch { /* 바로 닫힌 창 */ }
  }
  function box() {
    const a = screen?.getPrimaryDisplay?.().workArea || { x: 0, y: 0, width: 1366, height: 728 };
    const width = Math.min(1280, a.width - 60); const height = Math.min(880, a.height - 60);
    return { left: Math.round(a.x + (a.width - width) / 2), top: Math.round(a.y + (a.height - height) / 2), width, height };
  }
  const view = () => (!job ? { on: false } : { on: true, title: blocked(job.page) ? PRIVATE : mask(job.page?.title || '').slice(0, 60), host: rules.hostOf(job.page?.url || job.going), doing: job.doing, running: job.running, shown: tabOf()?.shown() === true, need: job.need && { why: job.need.why, text: job.need.text, can: job.need.can === true, old: job.need.old === true, pin: job.need.pin === true, offer: job.need.offer?.name || '' }, browser: host?.name || '' });
  const state = () => onState(view());
  function need(why, text, more = {}) { if (!job) return; job.need = { why, text: blocked(job.page) ? PRIVATE : text, ...more }; state(); onNeed(job.need, view()); }
  async function read(j = job) {
    const tab = tabOf(j); if (!tab?.alive()) throw oops('페이지가 닫혔어. 주소부터 다시 열어 줘.');
    return (j.page = cover(await door.gated(tab, await tab.read()), j.mute));
  }
  // 차례대로 하나씩. 하는 동안에는 닫지 않는다
  function busy(j, work) {
    const now2 = chain.then(async () => { clearTimeout(idle); j.running = true; j.used = true; state(); try { return await work(); } finally { j.running = false; if (job === j) state(); rest(); } });
    chain = now2.catch(() => {}); return now2;
  }

  const door = createSignIn({ tabOf, read, need, hide, state, logins, asking, onHand, log, oops }); const signIn = (j, url, signal) => door.signIn(j, url, signal, { wait: j.wait });

  // ── 열기 ──
  function resolve(to, { said = '' } = {}) {
    const want = String(to || '').trim();
    const [direct] = /\.|^https?:/i.test(want) && !/\s/.test(want) ? rules.addresses(want) : [];
    if (direct || /^https?:\/\//i.test(want)) return { url: direct || want };
    const list = places(); const key = flat(want).replace(/(?:페이지|사이트|화면|포털|홈)$/, ''); const names = (p) => [p.name, ...(p.words || [])].map(flat);
    const hit = list.find((p) => names(p).includes(flat(want))) || (key.length > 1 && list.find((p) => names(p).some((w) => w.includes(key) || key.includes(w))));
    if (hit) return { url: hit.url, name: hit.name, about: hit.about || '' };
    const [mentioned] = rules.addresses(said); if (mentioned) return { url: mentioned };
    throw oops(`'${want || '주소'}'의 주소를 모른다.${list.length ? ` 아는 곳: ${list.slice(0, 20).map((p) => p.name).join(', ')}.` : ''} 지어내지 말고 사용자에게 주소를 물을 것.`);
  }
  const may = (url, said = job?.said || '') => rules.mayOpen(url, { said, only: only(), off: getConfig().capabilities.web !== true, page: job?.page, known: [...places().map((p) => p.url), ...routes.all().map((r) => r.steps[0].url), ...(saidBefore(rules.hostOf(url)) ? [url] : [])] });
  // wait가 거짓이면(혼자 하는 일) 로그인이 필요할 때 기다리지 않고 알린다
  async function open(url, { session = 'main', said, signal, wait = true } = {}) {
    const j = await begun(session, said); const all = AbortSignal.any([signal, j.stop.signal].filter(Boolean));
    return busy(j, async () => {
      j.wait = wait; j.going = url; j.need = null; await hide();
      let ok = await tabOf(j).go(url, all); let page = await read(j);
      // "portal.example.internal"처럼 앞을 안 적은 사내 주소는 https가 없을 수 있다
      if (!ok && url.startsWith('https:') && !j.said.toLowerCase().includes(['https:', rules.hostOf(url)].join('//')) && rules.inside(url, only())) { url = `http:${url.slice(6)}`; ok = await tabOf(j).go(url, all); page = await read(j); }
      if (blocked(page)) { state(); return page; }
      if (!ok || (!page.lines.length && page.status >= 500)) throw oops(broken(page));
      if (locked(page)) await signIn(j, url, all);
      if (blocked(j.page)) { state(); return j.page; }
      steps.push(j, { do: 'open', url }, null, true); visited(j.page, url); state(); return j.page;
    });
  }
  // 가 본 곳. 다음에 이름으로 부를 수 있게 첫 주소와 제목만 적는다. 값이 실린 주소는 적지 않는다
  function visited(page, url) {
    const u = rules.parse(url); const name = page.title.replace(/\s*[-|·:].*$/, '').trim().slice(0, 30);
    if (!u || page.status >= 400 || u.search || u.hash || !name || mask(name) !== name) return;
    kv.set('web:places', [{ name, url: u.href }, ...mine().filter((p) => p.url !== u.href && flat(p.name) !== flat(name))].slice(0, 60));
  }

  const steps = createSteps({ current: () => job, tabOf, read, may, signIn, need, hide, busy, state, locked, broken, hosts: () => [...only(), ...rules.teamPlaces().places.map((p) => new URL(p.url).hostname)] });

  // ── 보기와 숨기기 ──
  async function show() {
    const tab = tabOf(); if (!tab?.alive()) { drop(); return { ok: false, error: '보여 줄 페이지가 이미 닫혔어.' }; }
    if (job.need?.id) await tab.point(job.need.id).catch(() => {});
    await tab.show(box()); state(); return { ok: true };
  }
  async function hide() { const tab = tabOf(); if (tab?.shown()) { await tab.hide(); state(); } return { ok: true }; }
  // 사람이 "다 했어"를 눌렀다. 로그인을 기다리던 일이면 저절로 이어지고, 아니면 창만 뒤로 보낸다(going이 거짓이면 대화로 이어 달라고 한다)
  async function resume() {
    if (!job) return { ok: false, error: '하던 페이지가 닫혔어. 다시 시켜 줘.' };
    if (job.need?.why === 'login' && job.running) { job.resumed = true; return { ok: true, going: true }; }
    job.need = null; await hide(); state(); return { ok: true, going: false };
  }
  /* 작은 창(logins/desk.js)이나 "그걸로 들어가기"에서 온 것을 기다리던 로그인에 넘긴다. 들어가 본 결과가 나와야 돌아온다 */
  function give(values, origin) {
    const j = job; if (!j?.need || j.need.why !== 'login' || !j.running) return Promise.resolve({ ok: false, error: '기다리던 로그인이 없어졌어. 다시 시켜 줘.' });
    if (j.gave) return Promise.resolve({ ok: false, error: '벌써 들어가 보는 중이야.' });
    return new Promise((done) => { j.gave = { ...values, origin: origin || j.need.origin, done }; j.stop.signal.addEventListener('abort', () => done({ ok: false, error: '멈췄어.' }), { once: true }); });
  }
  async function stop() { const j = job; if (!j) return { ok: true }; j.stop.abort(oops('멈췄어.')); drop(); for (const t of j.tabs) await t.close().catch(() => {}); rest(); return { ok: true }; }

  // ── 기억한 길 따라가기 ──
  // 물어보고 누르는 걸음(저장, 신청) 앞에서 멈추고 나머지(left)를 돌려준다. 그것은 AI가 web_do로 이어 부르고, 그때 사용자에게 묻는다
  async function again(id, { values = {}, session = 'main', said = '', signal, alone = false } = {}) {
    const r = routes.find(id); if (!r) throw oops('기억해 둔 그 길이 없다. web_open으로 처음부터 할 것.');
    const no = may(r.steps[0].url, said); if (no.no) throw oops(no.no);
    const given = Object.fromEntries(r.slots.map((x) => [x.n, values[x.label] ?? values[x.n]]).filter(([, v]) => v !== undefined && v !== ''));
    const empty = [...r.slots.filter((x) => given[x.n] === undefined).map((x) => x.label), ...r.steps.filter((s) => s.ask && !values[s.ask]).map((s) => s.ask)];
    if (empty.length) throw oops(`이 길에는 값이 필요하다: ${[...new Set(empty)].join(', ')}. values에 { "${empty[0]}": "…" }처럼 넣을 것. 모르면 사용자에게 물을 것.`);
    const all = r.steps.map((s) => (s.ask ? { ...s, text: String(values[s.ask]) } : routes.fill(s, given)));
    let from = 0; const how = { session, said, signal, wait: !alone };
    if (r.jump) {
      try { const page = await open(r.jump.url, how); if (TITLE(page.title) === r.jump.title && page.status < 400) from = r.jump.to; } catch (e) { if (e.login || signal?.aborted) throw e; }
      if (!from) routes.noJump(id);
    }
    if (!from) { await open(r.steps[0].url, how); from = 1; }
    const j = job; if (!j) throw oops('브라우저가 닫혔어.');
    if (blocked(j.page)) return { ok: false, page: j.page, lines: [], left: [], route: r };
    j.route = id; j.trail = r.steps.slice(0, from).map((s, i) => ({ ...s, at: i === from - 1 ? j.page.url : '', title: j.page.title, moved: true }));
    const todo = all.slice(from); const stopAt = todo.findIndex((s) => s.asked); const go = stopAt < 0 ? todo : todo.slice(0, stopAt);
    const out = go.length ? await steps.run(go, { session, signal, replay: true }) : { ok: true, lines: [], page: j.page };
    routes.used(id, out.ok);
    return { ...out, route: r, left: out.ok ? (stopAt < 0 ? [] : todo.slice(stopAt)) : todo.slice(out.lines.length) };
  }
  // 말 한마디가 끝났다. 제대로 됐으면 길을 기억한다
  function settled({ said, ok }) {
    const j = job; if (!j?.used) return null; // 이번 말에서는 웹을 쓰지 않았다
    const on = j.past && GOES_ON.test(String(said).trim()); const words = on ? j.past.said : said;
    const trail = on ? [...j.past.trail, ...j.trail.slice(1)] : j.trail; const id = on ? j.past.id : j.route;
    if (blocked(j.page)) { j.used = false; return null; }
    Object.assign(j, { used: false, past: { said: words, trail, id }, trail: j.page ? [{ do: 'open', url: j.page.url, at: j.page.url, title: j.page.title, moved: true }] : [], route: null, count: 0, once: '', confirm: null }); j.yes.clear();
    if (!ok || cfg().remember === false || !trail.length || (POINTS.test(words) && !rules.addresses(words).length)) return null;
    const made = routes.learn({ said: words, trail, title: j.page?.title, id }); if (made) j.past.id = made.route.id;
    return made;
  }
  // AI를 부르기 전에: 같은 부탁이면 벌써 다 가서 읽어 온다. 비슷하면 그런 길이 있다고만 알려 준다
  async function ahead({ text, session, signal, alone = false }) {
    if (getConfig().capabilities.web !== true) return null;
    const m = routes.match(text);
    if (m?.ready) {
      try { return { done: true, ...(await again(m.route.id, { values: m.values, session, said: text, signal, alone })) }; } catch (e) { if (signal?.aborted || !e.friendly) throw e; return { done: false, problem: e.message, like: [m.route] }; }
    }
    const like = [...(m ? [m.route] : []), ...routes.like(text, rules.addresses(text).map(rules.hostOf))].filter((r, i, a) => a.findIndex((x) => x.id === r.id) === i);
    const said = flat(text); const named = places().filter((p) => [p.name, ...(p.words || [])].some((w) => flat(w).length > 1 && said.includes(flat(w)))).slice(0, 5);
    return like.length || named.length ? { done: false, like, named } : null;
  }

  return {
    open, run: steps.run, asks: steps.asks, approve: steps.approve, written: steps.written, resolve, may, here, places, view, show, hide, resume, stop, give, again, ahead, settled,
    page: () => job?.page || null, needs: () => (job?.need ? { ...job.need } : null), files: () => job?.files || [], need,
    forTurn: (session) => job?.session === session && tabOf()?.alive() === true,
    routes: { remove: routes.remove, list: () => routes.all().map((r) => ({ id: r.id, say: routes.words(r), host: r.host, title: r.title, count: r.count, usedAt: r.usedAt, missed: r.missed || 0, steps: r.steps.length })) },
    words: routes.words, teamPlaces: () => rules.teamPlaces().places, forgetPlace: (url) => kv.set('web:places', mine().filter((p) => p.url !== url)),
    // 점검(scripts/web-check.js, 설정의 "해 보기"). 주소를 주면 로그인 없이 열리는지까지 본다
    async test(url) {
      const h = await browser(); const out = { ok: true, browser: NAMES[h.kind], kind: h.kind };
      if (url) { const p = await open(url, { session: 'test', said: url, wait: false }).catch((e) => ({ error: e.message, login: e.login === true })); Object.assign(out, p.error ? { ok: p.login, login: p.login, error: p.login ? '' : p.error } : { login: false, title: blocked(p) ? PRIVATE : p.title, lines: blocked(p) ? 0 : p.lines.length }); await stop(); }
      return out;
    },
    async wipe() { wiping = true; try { await shut(); await chain; kv.set('web:places', []); routes.wipe(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 }); } finally { wiping = false; } },
    async close() { if (closed) return; closed = true; await shut(); }
  };
}
module.exports = { createWeb };
