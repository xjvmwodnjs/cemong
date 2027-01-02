'use strict';
// 맡은 창 하나에서 여러 단계를 이어서 한다. 카드로 허락받으면 창 하나, 대화 한 번, 5분, 40단계까지만이다.
// 바로 하기(direct.js)면 말 한 번에 10분, 100단계까지고, 창을 바꿔 맡아도 그 합을 넘지 못한다.
// 단계마다 화면을 다시 읽어 찾고, guard.js에 묻고, 하고, 됐는지 확인한다. 하나라도 어긋나면 거기서 멈추고 지금 화면을 돌려준다.
const guard = require('./guard');
const { createTaskHelper } = require('./taskHelper');
const { note } = require('../trace');
const { names, norm } = require('./direct');
const { createOpener } = require('./opener');
const { match, many: listed, label, rowName, nameFor } = require('./pick');
const { needsEyes, merge, createEyes, settleEyes } = require('./eyes');

const { LIMIT, DO, SAY, DOING } = require('./words'); const { plan } = require('./fill');
const lines = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trimEnd();
const stop = (message, extra) => Object.assign(new Error(message), { friendly: true }, extra);
const SAW = '화면이 바뀐 것을 봄'; // 눌러서 무언가 바뀌었다는 뜻일 뿐, 일이 끝났다는 뜻은 아니다
const signature = (s) => JSON.stringify([s.title, s.site, s.windows, s.text, s.items.map((i) => [i.name, i.type, i.value, i.state, i.enabled]), s.cells?.map((c) => c.text)]);

// 허락은 task 하나에 묶는다. 옛 허락의 타이머나 신호가 새 허락을 건드리지 않는다.
// border: 맡은 창 둘레의 표시. overlay: "여기는 직접 눌러 줘" 고리(일이 끝나도 잠깐 남는다). onEscape(fn): Esc를 누르면 부르고, 푸는 함수를 돌려준다(다른 프로그램이 쓰고 있으면 null).
function createScreenTasks({ getConfig, createHelper = createTaskHelper, overlay, border, yieldFocus, onEscape = () => () => {}, launch = null, locked = () => false, selfPid = process.pid, now = Date.now, pause = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let helper = null;
  let idle = null;
  let task = null; // { handle, app, title, browser, site, screen, steps, until, off }

  const settings = () => getConfig()?.computer ?? {};
  function need() {
    if (getConfig()?.capabilities?.computer === false) throw stop('화면 대신 하기가 꺼져 있어.');
    if (settings().adapter === 'opendive') throw stop('이 연결로는 창을 맡을 수 없어. 설정에서 Windows를 골라 줘.');
    if (settings().mode !== 'drive') throw stop('지금은 대신 누르지 않는 설정이야. 어디를 누를지 ui_find와 screen_guide로 짚어 줄 것. 대신 누르려면 사용자가 설정의 "화면 대신 하기"를 켜야 한다.');
    if (settings().tasks === false) throw stop('팀 설정이 한 동작씩만 허락해. computer_action을 쓸 것.');
    if (locked()) throw stop('화면이 잠겨 있어서 아무것도 하지 않았어.', { final: true });
  }
  function tools() {
    clearTimeout(idle);
    if (!helper?.alive()) helper = createHelper();
    return helper;
  }
  // 쓰지 않으면 도우미도 끈다.
  function rest() { clearTimeout(idle); idle = setTimeout(() => { if (!task) { helper?.close(); helper = null; } }, 60000); idle.unref?.(); }

  // small: 작업 표시줄에 내려 둔 창까지
  async function windows({ small = false } = {}) { return ((await tools().ask({ op: 'list', selfPid, ...(small ? { small } : {}) })).windows ?? []).filter((w) => w.title); }
  async function pick(name, small = false) {
    const all = await windows({ small });
    if (name?.handle) { const w = all.find((x) => String(x.handle) === String(name.handle)); if (w) return w; if (!small) return pick(name, true); throw stop(SAY.gone); }
    if (!name) {
      const front = all.find((w) => !w.floating) ?? all[0];
      if (!front) throw stop('열려 있는 창이 없어.');
      return front;
    }
    const wanted = norm(name);
    const parts = guard.plain(name).toLowerCase().split(' ').filter((p) => p && !/^(?:창|화면|프로그램|브라우저|앱)$/.test(p));
    const called = (w) => `${guard.plain(w.title)} ${w.app} ${names(w.app).join(' ')}`.toLowerCase();
    for (const same of [(w) => w.title === name, (w) => norm(w.title) === wanted, (w) => norm(w.title).includes(wanted) || names(w.app).some((n) => norm(n) === wanted), (w) => parts.length > 0 && parts.every((p) => called(w).includes(p))]) {
      const found = all.filter(same);
      if (found.length === 1) return found[0];
      if (found.length > 1) throw stop(`그 이름에 맞는 창이 ${found.length}개야: ${found.slice(0, 5).map((w) => `${w.title.slice(0, 40)} (${w.app})`).join(' / ')}. 사용자가 말한 것이 분명하면 프로그램 이름까지 넣어 다시 부르고, 아니면 어느 창인지 물어볼 것.`);
    }
    if (!small) return pick(name, true);
    throw stop(`그런 창이 없어. 열린 창: ${all.slice(0, 6).map((w) => w.title.slice(0, 40)).join(' / ')}`);
  }

  async function look(w, { forPoint = false, signal, late } = {}) {
    const h = tools(); // 기다리는 사이 멈췄으면 이 도우미는 이미 꺼져 있다. 새로 켜서 이어 읽지 않는다
    let s = await h.ask({ op: 'look' }, late === undefined ? 15000 : Math.max(1, late - now()), signal);
    // 브라우저는 누가 읽으려 할 때 비로소 화면 정보를 만든다. 처음에는 비어 있을 수 있다.
    for (let n = 0; n < 6 && (!w || guard.isBrowser(w.app)) && !s.code && !s.items.length && !s.text.length; n += 1) { await pause(300); s = await h.ask({ op: 'look' }, 15000); }
    if (s.code) throw stop(SAY[s.code] ?? '창을 읽지 못했어.', { gone: s.code === 'gone' });
    signal?.throwIfAborted();
    if (w?.app && needsEyes(s, guard.isBrowser(w.app))) {
      const no = guard.refuseWindow({ ...w, title: s.title }, settings());
      if (no) throw stop(no); need();
      const ms = late === undefined ? 22000 : late - now(); if (ms <= 50) throw stop(SAY.helper_error);
      const shot = await h.ask({ op: 'ocr', title: s.title, selfPid, forPoint, ...(late === undefined ? {} : { waitMs: ms - 50 }) }, ms, signal);
      if (shot.code !== 'ok') throw stop(SAY[shot.code] ?? SAY.helper_error, { gone: ['gone', 'no_window'].includes(shot.code) });
      return merge(s, shot);
    }
    return s;
  }

  // 맡기 전에 어느 창인지, 맡아도 되는 창인지 본다. 읽은 것은 승인 카드의 사이트 이름에만 쓴다.
  async function prepare(name, { signal } = {}) {
    need();
    try {
      const w = await pick(name);
      if (task && task.handle !== String(w.handle)) end('', task.direct);
      const browser = guard.isBrowser(w.app);
      let site = '';
      if (browser) {
        const bound = await tools().ask({ op: 'bind', handle: w.handle, browser });
        if (bound.code !== 'ok') throw stop(SAY.gone);
        site = (await look()).site ?? '';
      }
      signal?.throwIfAborted();
      const no = guard.refuseWindow({ title: w.title, app: w.app, site }, settings());
      if (no) throw stop(no);
      return { handle: String(w.handle), title: w.title, app: w.app, site: guard.siteOf(site) };
    } finally { rest(); }
  }

  let framed = '';
  function frame() {
    const place = JSON.stringify(task?.screen?.rect ?? null);
    const text = `${task?.doing || 'CE몽이 돕는 중이야'} · ${task?.free ? 'Esc를 누르면 멈춰' : '멈추려면 대화창에서 멈추기'}`;
    if (!task || place === 'null' || `${place}${text}` === framed) return; // 그대로면 다시 그리지 않는다
    framed = `${place}${text}`;
    void border?.show({ rect: task.screen.rect, text, hold: true });
  }
  // direct: 카드 없이 맡음. quiet: 첫 단계를 할 때까지 테두리를 그리지 않는다(미리 읽기만 한 것일 수 있다)
  const spent = new WeakMap(); // 말 한 번(signal) → 바로 하기로 쓴 단계와 시작한 때
  async function begin(bound, { signal, session, direct = false, quiet = false, look: only = false, expectedTitle } = {}) {
    need();
    signal?.throwIfAborted();
    if (task) end('', task.direct && direct);
    const used = direct && signal ? spent.get(signal) ?? { steps: 0, at: now() } : { steps: 0, at: now() };
    if (direct && signal) spent.set(signal, used);
    const most = direct ? LIMIT.direct : LIMIT;
    const left = used.at + most.ms - now();
    if (left <= 0) throw stop('이번 일에 쓸 수 있는 시간을 다 썼어.');
    try {
      const browser = guard.isBrowser(bound.app);
      const w = (await windows({ small: true })).find((x) => String(x.handle) === bound.handle);
      if (!w || w.app !== bound.app) throw stop('승인한 창이 없어졌어. 다시 확인해 줘.');
      if (expectedTitle !== undefined && w.title !== expectedTitle) throw stop('처음 고른 창의 제목이 바뀌어서 멈췄어.');
      if ((await tools().ask({ op: 'bind', handle: w.handle, browser })).code !== 'ok') throw stop(SAY.gone);
      if (w.small && (await tools().ask({ op: 'show' }, 15000)).code !== 'ok') throw stop('작업 표시줄에 내려 둔 창을 올리지 못했어. 사용자에게 창을 띄워 달라고 할 것.');
      const screen = await look(w, { signal });
      if (browser && guard.siteOf(screen.site) !== bound.site) throw stop('승인한 뒤에 다른 사이트로 바뀌어서 멈췄어.');
      signal?.throwIfAborted();
      need(); // 창을 읽는 사이 설정이 꺼졌을 수 있다
      const mine = { ...bound, look: only, session, browser, from: screen.site, screen, shown: screen, used, most, direct, until: now() + left };
      const finish = (why) => { if (task === mine) end(why); };
      const onAbort = () => finish();
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => finish(`맡은 지 ${most.ms / 60000}분이 지나서 멈췄어.`), left); timer.unref?.();
      mine.hold = () => { mine.free = onEscape(() => finish('사용자가 Esc를 눌러 멈췄어.')); };
      mine.off = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); mine.free?.(); };
      task = mine;
      mine.hold();
      if (!quiet) frame();
      return screen;
    } finally { rest(); }
  }
  let ended = ''; // keep: 하던 명령이 없을 때 다른 창으로 옮겨 가는 것이라 도우미를 그대로 쓴다. 다시 켜면 1초쯤 걸린다
  function end(why = '', keep = false) {
    if (!task) return;
    ended = why;
    task.off(); task = null;
    border?.hide(); framed = '';
    if (!keep) { helper?.close(); helper = null; } // 하던 명령까지 바로 끊는다
  }

  function check() {
    if (!task) throw stop(ended || '맡은 창이 없어. screen_start로 먼저 맡을 것.', { over: true });
    if (locked()) { end('화면이 잠겨서 멈췄어.'); check(); }
    try { need(); } catch (e) { end(e.message); check(); } // 맡은 뒤에 설정을 끄면 바로 손을 뗀다
    if (now() > task.until) { end(`맡은 지 ${task.most.ms / 60000}분이 지나서 멈췄어.`); check(); }
  }
  async function ask(message, timeout) { check(); const r = await tools().ask(message, timeout); check(); return r; }
  async function see(options) {
    check();
    const s = await look(task, options);
    check();
    if (task.browser && guard.leftSite(task.from, s.site, settings().urlHosts)) { end('맡은 사이트가 아닌 곳으로 넘어가서 멈췄어.'); check(); }
    task.screen = s;
    if (s.seen) task.usedEyes = true;
    return s;
  }
  async function settle(screen, ms = 2500, read = false) {
    if (screen.seen) { const s = await settleEyes(screen, ms, { ask, see, now, pause, done, selfPid }); if (s) frame(); return read ? s : Boolean(s); }
    const before = signature(screen);
    const late = now() + ms;
    let changed = false;
    for (let last = before; now() < late;) {
      await pause(120);
      const s = signature(await see());
      if (s === last && changed) break;
      if (s !== before) changed = true;
      last = s;
    }
    if (changed) frame();
    return changed;
  }
  async function until(test, ms = 2000) {
    for (const late = now() + ms; ;) { if (await test()) return true; if (now() > late) return false; await pause(100); }
  }

  // 번호는 방금 본 화면의 것만 통한다. 이름은 똑같은 것, 그다음 품은 것 하나일 때만.
  async function find({ target, exact }, kinds) {
    if (target === undefined || target === '') throw stop('무엇에 할지 target에 번호나 이름이 필요해.');
    let many = [];
    const found = await until(async () => {
      many = match(task.screen ?? await see(), target, kinds, exact);
      if (many.length) return true;
      await see();
      return false;
    }, 2500);
    if (!found) throw stop(`화면에 "${String(target).slice(0, 40)}"이(가) 없어.`);
    if (many.length > 1) throw stop(`"${String(target).slice(0, 40)}"에 맞는 것이 ${many.length}개야. 번호로 고를 것: ${listed(task.screen, many)}`);
    task.named = nameFor(task.screen, many[0], kinds);
    const r = await ask({ op: 'item', id: many[0].id, around: true });
    if (r.code !== 'ok') { await see(); throw stop(SAY[r.code] ?? '그 자리를 읽지 못했어.'); }
    return { ...r.item, around: r.around, line: rowName(task.screen, many[0]) };
  }
  const allow = (no, item) => { if (no) throw stop(no, { refused: true, rect: item?.rect }); };
  const done = (code) => { if (code !== 'ok') throw stop(SAY[code] ?? '대신 하지 못했어.', { gone: code === 'gone' }); };

  // 마우스와 키보드는 접근성 명령이 안 통할 때만 쓴다. CE몽 창이 가리고 있으면 잠깐 비킨다.
  async function byHand(message) {
    let r = await ask(message, 15000);
    if (r.code === 'covered' && yieldFocus) {
      const back = await yieldFocus();
      try { r = await ask(message, 15000); } finally { back?.(); }
    }
    done(r.code);
  }
  const middle = (rect) => { if (!rect) throw stop(SAY.missing); return { x: (rect[0] + rect[2]) / 2, y: (rect[1] + rect[3]) / 2 }; };

  async function press(step) {
    const screen = await see(); if (screen.seen) return eyes(step, screen, task.app);
    const item = await find(step);
    const twice = step.do === 'double';
    const had = task.direct ? new Set((await windows({ small: true })).map((w) => String(w.handle))) : null;
    allow((step.hand && '이건 직접 눌러 줘.') || (twice && guard.refuseOpen(task.app)) || guard.refusePress(item, item.around), item);
    const r = await ask({ op: 'act', id: item.id, how: twice ? 'open' : 'click' });
    if (r.code === 'mouse') await byHand({ op: 'mouse', id: item.id, ...middle(item.rect), clicks: twice ? 2 : 1, wheel: 0 }); else done(r.code);
    if (!twice && ['Edit', 'Document'].includes(item.type)) return { ok: true, say: `"${label(item)}" 칸 고르기` };
    let changed = false;
    try { changed = await settle(screen); } catch (e) { if (!e.gone || !had) throw e; } // 누르면 닫히고 다른 창이 열리는 화면도 있다
    const opened = had ? await follow(had) : '';
    if (opened) return { ok: true, saw: SAW, opened: true, say: `"${label(item)}" ${twice ? '열기' : '누르기'}. 새 창 "${opened}"이(가) 열려서 이제 그 창에서 이어서 함` };
    if (!changed) { check(); await see(); }
    return { ok: changed, saw: SAW, say: `"${label(item)}" ${twice ? '열기' : '누르기'}${changed ? '' : ': 눌렀지만 화면은 그대로야. 새 창이 열렸을 수도 있어(그 창은 screen_start로 다시 맡아야 해)'}` };
  }
  // 바로 하기에서는 같은 프로그램이 방금 연 창 하나를 따라간다(새 메일, 상세 보기). 맡으면 안 되는 창이나 다른 사이트면 따라가지 않는다.
  async function follow(had) {
    const fresh = (await windows()).filter((w) => w.app === task?.app && !had.has(String(w.handle)));
    if (fresh.length !== 1) return '';
    const [w] = fresh; const from = task;
    const back = async () => { if ((await tools().ask({ op: 'bind', handle: Number(from.handle), browser: from.browser })).code !== 'ok') { end(SAY.gone); check(); } return ''; };
    if ((await tools().ask({ op: 'bind', handle: w.handle, browser: from.browser })).code !== 'ok') return back();
    let screen; try { screen = await look(w); } catch (e) { if (task === from) await back(); throw e; }
    if (task !== from) check();
    if (guard.refuseWindow({ title: w.title, app: w.app, site: screen.site ?? '' }, settings()) || (from.browser && guard.leftSite(from.from, screen.site, settings().urlHosts))) return back();
    Object.assign(task, { handle: String(w.handle), title: w.title, screen, shown: screen });
    frame();
    return w.title;
  }
  async function write(step) {
    const text = lines(step.text);
    const item = await find(step, new Set(['Edit', 'Document', 'ComboBox', 'Spinner']));
    allow(guard.refuseWrite(item, text), item);
    const read = async () => { const r = await ask({ op: 'text', id: item.id }); return r.code === 'ok' && r.text !== null ? lines(r.text) : null; };
    const old = await read() ?? '';
    if (step.do === 'type' && old.length > 200 && old !== text) throw stop(`"${label(item)}" 칸에 이미 긴 글(${old.length}자)이 있어서 덮어쓰지 않았어. 이어 적으려면 add를, 바꿔도 되는지는 사용자에게 먼저 물어볼 것.`);
    const want = step.do === 'add' && old ? lines(`${old}${/\n/.test(text) || old.includes('\n') ? '\n' : ' '}${text}`) : text;
    const flat = (v) => { const t = v.replace(/\s+/g, ' ').trim(); return item.type === 'DataItem' && /^[₩$]?-?[\d,.]+%?$/.test(t) ? t.replace(/[₩$,%]/g, '') : t; }; // 표의 칸은 1200을 1,200으로 보여 주기도 한다
    const same = (v) => v !== null && flat(v) === flat(want);
    const seen = () => until(async () => same(await read()), 3000);
    if (!same(old)) {
      // 서식이 있는 글(문서)은 통째로 바꾸면 서식이 사라져서 뒤에 이어 친다.
      const quiet = !(step.do === 'add' && old && item.type === 'Document') && (await ask({ op: 'set', id: item.id, text: want })).code === 'ok' && await seen();
      if (!quiet) {
        const got = await read() ?? '';
        // 표의 칸은 키보드로 고쳐 적지 않는다. 지우려고 누르는 Ctrl+A와 Delete가 엑셀에서는 표 전체를 지운다.
        if (item.type === 'DataItem' && got === old) throw stop(`"${label(item)}" 칸에는 대신 적을 수 없어. 잠긴 칸일 수 있어.`);
        if (got !== old) { await see(); return { ok: false, say: `"${label(item)}"에 적었더니 "${got.slice(0, 60)}"로 들어갔어` }; } // 날짜처럼 칸이 모양을 바꾸기도 한다
        const more = step.do === 'add' && old;
        try { await byHand({ op: 'type', id: item.id, text: more ? want.slice(old.length) : want, clear: !more, end: Boolean(more) }); } catch (e) { if (!task || !await seen()) throw e; } // 늦게 들어가는 화면도 있다
        if (!await seen()) { await see(); return { ok: false, say: `"${label(item)}"에 적었지만 제대로 들어갔는지 확인하지 못했어` }; }
      }
    }
    await see();
    return { ok: true, say: `"${label(item)}"에 ${want.length}자 적기${item.type === 'DataItem' && old && old !== want ? `(전에는 "${old.slice(0, 40)}")` : ''}` };
  }
  // 엑셀 같은 표에 여러 칸을 한 번에. 비어 있는 칸에만 적고, 끝에 한 번 다시 읽어 확인한다.
  async function fill(step) {
    const p = plan(await see(), step.target, step.text);
    if (p.problem) throw stop(p.problem, { refused: p.refused === true });
    for (const c of p.cells) if ((await ask({ op: 'set', id: c.item.id, text: c.text })).code !== 'ok') { await see(); throw stop(`"${c.item.name}" 칸에는 대신 적을 수 없어. 잠긴 칸일 수 있어. 그 앞 칸까지는 적었어.`); }
    const now = new Map((await see()).items.map((i) => [i.name, i.value])); const lost = p.cells.filter((c) => !now.get(c.item.name));
    return { ok: !lost.length, say: `${step.target}부터 ${p.cells.length}칸 적기${lost.length ? `: 확인하지 못한 칸 ${lost.slice(0, 5).map((c) => c.item.name).join(', ')}` : ''}${p.next ? `. 화면에 보이는 데까지만 적었어. 남은 ${p.left}줄은 scroll한 다음 ${p.next}부터 이어서 할 것` : ''}` };
  }
  async function choose(step) {
    const item = await find(step, new Set(['ComboBox']));
    if (item.type !== 'ComboBox') throw stop(`"${label(item)}"은(는) 목록에서 고르는 칸이 아니야. click이나 type을 쓸 것.`);
    const wanted = guard.plain(step.text);
    allow(guard.refuseChoose(item, wanted), item);
    let r = await ask({ op: 'choose', id: item.id, text: wanted }, 15000);
    if (r.code === 'none' && !r.options?.length) { // 창이 뒤에 있으면 목록을 펼치지 않는 프로그램이 있다
      r = await ask({ op: 'choose', id: item.id, text: wanted, front: true }, 15000);
    }
    if (r.code === 'none' && r.options?.length) throw stop(`"${label(item)}" 목록에 "${wanted.slice(0, 40)}"이(가) 없어. 있는 것: ${r.options.slice(0, 20).join(', ').slice(0, 400)}`);
    done(r.code);
    const ok = await until(async () => { const v = (await ask({ op: 'item', id: item.id })).item?.value; return Boolean(v) && norm(v) === norm(wanted); }, 2000);
    await see();
    return { ok, options: r.options, say: `"${label(item)}"에서 "${wanted}" 고르기${ok ? '' : ': 골랐지만 확인하지 못했어'}` };
  }
  async function tick(step) {
    const item = await find(step, new Set(['CheckBox', 'RadioButton']));
    allow(guard.refusePress(item, item.around), item);
    const on = step.do === 'check';
    const r = await ask({ op: 'act', id: item.id, how: on ? 'on' : 'off' });
    if (r.code === 'mouse') await byHand({ op: 'mouse', id: item.id, ...middle(item.rect), clicks: 1, wheel: 0 }); else done(r.code);
    const ok = await until(async () => { const now = (await ask({ op: 'item', id: item.id })).item; if (!now) return false; const v = now.state; return on ? v === 'on' || v === 'selected' : v !== 'on' && v !== 'selected'; }, 2000);
    await see();
    return { ok, say: `"${label(item)}" ${on ? '표시하기' : '표시 지우기'}${ok ? '' : ': 했지만 확인하지 못했어'}` };
  }
  async function key(step, screen) {
    const keys = String(step.text ?? '').toLowerCase().split('+').map((k) => k.trim()).filter(Boolean).map((k) => ({ esc: 'escape', return: 'enter', control: 'ctrl', del: 'delete', pgdn: 'pagedown', pgup: 'pageup' }[k] ?? k));
    screen ??= await see();
    const spot = screen.seen ? { item: null } : step.target === undefined ? await ask({ op: 'focused' }) : null;
    const item = spot ? spot.item : await find(step);
    if (guard.entersText(keys, item)) throw stop('글 칸에서 Enter는 보내질 수 있어서 누르지 않아. 줄을 바꾸려던 것이면 type이나 add의 text에 줄바꿈을 넣어 이어서 할 것. 보내려던 것이면 사용자에게 직접 눌러 달라고 할 것.');
    allow(guard.refuseKeys(keys, item, spot ? spot.around : item.around, task.app), item);
    if (screen.seen && step.target !== undefined) throw stop('글자 인식으로는 무엇이 골라졌는지 알 수 없어. 키를 누르려면 target을 빼 줘.');
    const message = { op: 'keys', keys, same: !guard.isMove(keys), ...(step.target === undefined ? {} : { id: item.id }) };
    if (keys.includes('escape')) { // 우리가 보내는 Esc에 스스로 멈추지 않게 잠깐만 푼다. 기다리는 일은 풀기 전에 끝낸다
      const mine = task;
      await byHand({ op: 'ready' });
      mine.free?.(); mine.free = null;
      try { await byHand(message); } finally { if (task === mine) mine.hold(); }
    } else await byHand(message);
    const changed = await settle(screen, 1500);
    return { ok: changed, saw: SAW, say: `${keys.join('+')} 키${changed ? '' : ': 눌렀지만 화면은 그대로야'}` };
  }
  async function scroll(step) {
    const pages = Math.max(-10, Math.min(10, Math.trunc(Number(step.text) || 1))) || 1;
    const screen = await see(); if (screen.seen) return eyes(step, screen, task.app);
    const item = step.target === undefined ? null : await find(step);
    const from = item ?? task.screen.items.find((i) => i.type !== 'Hyperlink') ?? task.screen.items[0];
    const r = await ask({ op: 'scroll', id: from?.id ?? 0, pages });
    if (r.code === 'end') return { ok: true, say: `${pages > 0 ? '아래' : '위'}로 더 갈 곳이 없어` };
    if (r.code === 'mouse') await byHand({ op: 'mouse', ...middle(item?.rect ?? task.screen.rect), clicks: 0, wheel: pages * 5 }); else done(r.code);
    const changed = await settle(screen, 1500);
    return { ok: changed, saw: SAW, say: `${pages > 0 ? '아래' : '위'}로 넘기기${changed ? '' : ': 화면은 그대로야'}` };
  }
  async function wait(step) {
    const text = norm(step.text ?? '');
    if (!text) { await settle(await see(), 5000); return { ok: true, say: '잠깐 기다리기' }; }
    const ok = await until(async () => { const s = await see(); return [...s.text, ...(s.cells ?? []).map((c) => c.text), ...s.items.flatMap((i) => [i.name, i.value])].some((v) => norm(v).includes(text)); }, 15000);
    if (!ok) throw stop(`15초를 기다렸지만 "${step.text.slice(0, 40)}"이(가) 나타나지 않았어.`);
    return { ok, say: `"${step.text}" 나타나길 기다리기` };
  }
  const how = { click: press, double: press, type: write, add: write, cells: fill, choose, check: tick, uncheck: tick, key, scroll, wait };
  const eyes = createEyes({ ask, see, settle, lines, key, done, saw: SAW });

  // 지금 화면과, AI에게 마지막으로 보여 준 화면. 그 사이 바뀐 것만 알려 주려고 짝으로 돌려준다.
  function view(whole) { const before = whole ? null : task?.shown ?? null; if (task) task.shown = task.screen; return { screen: task?.screen ?? null, before }; }
  // 여러 단계를 차례로 한다. { ok, verified, lines: [한 일], did: [단계마다 한 창과 찾은 이름], problem: 멈춘 까닭, refused, pointed: 화면에 짚었는가, over, screen, before }
  // stay: 새 창이 열리면 거기서 끊고 돌려준다. 남은 단계를 어느 창에서 할지는 부른 쪽이 다시 정한다.
  async function run(steps, { stay = false } = {}) {
    const said = []; const did = []; let at = null; // did는 learned.js가 순서를 외울 때 쓴다
    let doing = {}; let verified = true;
    try {
      check();
      if (steps.length > LIMIT.batch) throw stop(`한 번에 ${LIMIT.batch}단계까지만 할 수 있어. 나눠서 할 것.`);
      const spend = () => { if ((task.used.steps += 1) > task.most.steps) { end(`${task.most.steps}단계를 다 써서 멈췄어.`); check(); } };
      if (!steps.length) { spend(); await see(); } // 다시 읽기도 한 단계
      for (const step of steps) {
        spend();
        if (task.look && !['scroll', 'wait'].includes(step.do)) throw stop('이 창은 보기만 하기로 맡았어. 여기에 적거나 누르려면 screen_start를 다시 부를 것.');
        const t0 = now(); doing = { do: step.do, step: said.length + 1, app: String(task.app).toLowerCase() };
        task.doing = `${/^[^#]/.test(String(step.target ?? '')) ? `"${String(step.target).slice(0, 20)}" ` : ''}${DOING[step.do]}`; frame();
        at = { app: task.app, title: task.title, site: task.site, do: step.do, ...(step.text === undefined ? {} : { text: step.text }), aimed: step.target !== undefined }; task.named = '';
        task.usedEyes = Boolean(task.screen.seen);
        const r = task.usedEyes && step.do !== 'wait' ? await eyes(step, task.screen, task.app) : await how[step.do](step);
        did.push({ ...at, target: task?.named || (step.do === 'cells' ? step.target : ''), ok: r.ok, ...(task?.usedEyes ? { seen: true } : {}), ...(r.opened ? { opened: true } : {}), ...(r.options ? { options: r.options } : {}) });
        note('screen', { ...doing, ok: r.ok, ms: now() - t0 });
        said.push(`${r.say}${r.ok ? ` (${r.saw ?? '확인함'})` : ''}`);
        verified &&= r.ok; if (!r.ok && task?.usedEyes && ['type', 'add'].includes(step.do)) throw stop(r.say);
        if (stay && r.opened) break;
      }
      return { ok: true, verified, lines: said, did, ...view(steps.length === 0) };
    } catch (e) {
      note('screen', { ...doing, ok: false, code: Object.keys(SAY).find((k) => SAY[k] === e.message) ?? (e.refused ? 'guard' : e.over ? 'over' : e.friendly ? 'stop' : 'error') });
      if (!e.friendly && task) console.error('[screen]', e.message);
      const problem = !task ? ended || '사용자가 멈췄어.' : e.friendly ? e.message : '하다가 막혔어. 화면을 다시 확인할 것.';
      if (e.refused && at && at.text === undefined) did.push({ ...at, target: task?.named ?? '', ok: false, hand: true, ...(task?.usedEyes ? { seen: true } : {}) });
      if (e.gone) end(SAY.gone);
      const pointed = Boolean(task && e.refused && e.rect) && (await overlay?.show({ rect: e.rect, text: '여기는 직접 해 줘!', ms: 6000 }))?.ok === true;
      return { ok: false, verified, lines: said, did, problem, refused: Boolean(e.refused), pointed, over: !task, ...view() };
    }
  }

  const { openApp, show } = createOpener({ need, settings, windows, tools, launch, now, pause, rest, release: (handle) => { if (task && task.handle !== String(handle)) end(); } });

  // 이름을 말하지 않은 "적어 줘"의 자리. 글을 쓰는 곳이 하나뿐일 때만 정해진다.
  function body() {
    const items = task?.screen?.items ?? [];
    const spots = [items.filter((i) => i.type === 'Document' && i.enabled), items.filter((i) => i.type === 'Edit' && i.enabled)].find((l) => l.length);
    return spots?.length === 1 ? `#${spots[0].id}` : '';
  }

  return { windows, openApp, show, body, prepare, begin, run, stop: end, done: () => { end('', true); rest(); }, active: (session) => Boolean(task) && (session === undefined || task.session === session), state: () => (task ? { handle: task.handle, title: task.title, app: task.app, site: task.site, steps: task.used.steps, direct: task.direct } : null) };
}
module.exports = { createScreenTasks, DO, LIMIT };
