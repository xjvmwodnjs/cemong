'use strict';
// 열어 둔 페이지에서 한 걸음씩 한다. 걸음마다 규칙(rules.js)에 물어보고, 한 뒤에는 다시 읽어 됐는지 본다. 막히면 그 자리에서 멈춰 지금 화면을 돌려준다.
const rules = require('./rules');
const { blocked, PRIVATE } = require('./say');
const { spot, sign } = require('./route');
const { sleep } = require('./tab');

const MOST = { steps: 60, batch: 8 };
const PRESS = new Set(['click', 'double', 'check', 'uncheck']);
const oops = (message, more) => Object.assign(new Error(message), { friendly: true, ...more });
const flat = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, '');

// AI가 적은 대상("#12", "조회", "E-202 상세")이나 기억해 둔 자리를 지금 화면에서 찾는다
function pick(page, target) {
  if (target && typeof target === 'object') return spot(page.items, target);
  const t = String(target ?? '').trim(); const num = /^#?(\d+)$/.exec(t);
  if (num) return page.items.find((i) => i.id === Number(num[1])) || null;
  const want = flat(t.replace(/\s*(?:단추|버튼|링크|칸|탭|메뉴)$/, '')); if (!want) return null;
  const exact = page.items.filter((i) => flat(i.name) === want || flat(i.name) === flat(t)); if (exact.length === 1) return exact[0];
  const row = page.items.filter((i) => i.row && i.name && want.endsWith(flat(i.name)) && flat(i.row).includes(want.slice(0, -flat(i.name).length))); if (row.length === 1) return row[0];
  if (exact.length > 1) throw oops(`"${t}"이(가) 여러 개 있다: ${exact.slice(0, 6).map((i) => `#${i.id}${i.row ? ` (${i.row.slice(0, 40)})` : ''}`).join(', ')}. 번호로 고를 것.`);
  const part = page.items.filter((i) => flat(i.name).includes(want)); return part.length === 1 ? part[0] : null;
}

function createSteps({ current, tabOf, read, may, signIn, need, hide, busy, state, locked, broken, hosts }) {
  const okey = (j, i) => `${rules.hostOf(j.page.url)}|${i.type}|${flat(i.name)}`;
  const typing = (j) => `type|${rules.hostOf(j.page.url)}`;
  // 회사 밖으로 보이는 곳에, 사용자가 말하지 않은 글을 적으려는가
  const outward = (j, text) => Boolean(text) && !rules.inside(j.page.url, hosts()) && !flat(j.said).includes(flat(text)) && !j.yes.has(typing(j));
  const push = (j, s, target, moved = false) => j.trail.push({ do: s.do, ...(s.url ? { url: s.url } : {}), ...(target ? { target } : {}), ...(s.text !== undefined ? { text: String(s.text) } : {}), ...(s.asked ? { asked: true } : {}), at: j.page.url, title: j.page.title, moved });

  // 하기 전에 사용자에게 물어봐야 하는 걸음. 카드에 보여 줄 것을 돌려주고, 없으면 null
  function asks(list) {
    const j = current(); if (!j?.page || blocked(j.page)) return null;
    for (const s of list || []) {
      let i = null; try { i = s.target === undefined ? null : pick(j.page, s.target); } catch { /* 여러 개라 번호로 다시 부르게 된다 */ }
      if (!i) continue;
      if (PRESS.has(s.do) && j.confirm && flat(j.confirm.name) === flat(i.name)) return { kind: 'confirm', text: j.confirm.text, item: i };
      if (PRESS.has(s.do) && rules.pressOf(i, i.around || '이 페이지').tier === 'ask') return { kind: 'press', item: i };
      if (['type', 'add'].includes(s.do) && outward(j, s.text)) return { kind: 'type', item: i, text: String(s.text) };
    }
    return null;
  }
  // 카드에서 허락받았다. 그 단추 한 번, 그 사이트에 적기에만 통한다
  function approve(a) {
    const j = current(); if (!j || !a) return;
    if (a.kind === 'type') j.yes.add(typing(j)); else j.once = okey(j, a.item);
    if (a.kind === 'confirm' && j.confirm) j.confirm.ok = true;
  }
  // 이 페이지에 적어 둔 것. 카드에 보여 준다
  function written() {
    const j = current(); const from = (j?.trail || []).findLastIndex((s) => s.moved) + 1; const out = new Map();
    for (const s of (j?.trail || []).slice(from)) if (['type', 'choose', 'check', 'uncheck'].includes(s.do)) out.set(s.target?.name || '칸', s.do === 'check' ? '켜짐' : s.do === 'uncheck' ? '꺼짐' : s.text);
    return [...out].map(([k, v]) => `${k}: ${v}`);
  }

  /* list: [{ do, target, text }]. { ok, lines(한 일), problem, hand(사람이 해야 함), ask(확인이 필요함), page, before }
     replay: 기억한 길을 따라가는 중. 더 많이, 늦게 나오는 것을 더 기다린다 */
  async function run(list, { session, signal, replay = false } = {}) {
    const j = current(); if (!j || (session && j.session !== session) || !tabOf(j)?.alive()) throw oops('열어 둔 페이지가 없다. web_open으로 먼저 열 것.');
    const all = AbortSignal.any([signal, j.stop.signal].filter(Boolean));
    return busy(j, async () => {
      if (tabOf(j).shown()) { await hide(); await read(j); } // 사람이 보던 창이면 도로 뒤로 보내고 이어 한다
      j.need = null; j.replay = replay; const before = j.page; const lines = []; const said = []; let stale = false;
      const out = (more) => { j.page.said = said; return { lines, page: j.page, before, ...more }; };
      for (const s of list.slice(0, replay ? MOST.steps : MOST.batch)) {
        all.throwIfAborted();
        if (blocked(j.page) && !['open', 'back', 'read'].includes(s.do)) return out({ ok: false, problem: PRIVATE });
        if ((j.count += 1) > MOST.steps) return out({ ok: false, over: true, problem: '한 번에 할 수 있는 만큼 했어.' });
        let r; try { r = await step(j, s, { signal: all, replay }); } catch (e) { if (all.aborted || !e.friendly) throw e; r = { problem: e.message }; }
        if (blocked(j.page)) return out({ ok: false, problem: PRIVATE });
        said.push(...j.page.said); j.page.said = [];
        if (r.problem) return out({ ok: false, problem: r.problem, hand: r.hand === true, ask: r.ask === true });
        if (r.line) { lines.push(r.same ? `${r.line}(화면이 그대로임)` : r.line); stale = r.same === true; }
      }
      return out({ ok: true, stale }); // stale: 마지막 걸음 뒤에 화면이 안 바뀌었다. 앞의 결과가 남아 있는 것일 수 있다
    });
  }

  async function step(j, s, { signal, replay }) {
    const tab = tabOf(j);
    j.doing = { open: '페이지 여는 중', type: '적는 중', add: '적는 중', read: '읽는 중', wait: '기다리는 중' }[s.do] || '보는 중'; state();
    if (s.do === 'open') { const ok = await tab.go(s.url, signal); await read(j); if (!ok) throw oops(broken(j.page)); if (blocked(j.page)) return {}; if (locked(j.page)) await signIn(j, s.url, signal); if (blocked(j.page)) return {}; push(j, s, null, true); return { line: '페이지 열기' }; }
    if (s.do === 'read') { await read(j); return {}; }
    if (s.do === 'back') {
      if (j.tabs.length > 1) await j.tabs.pop().close(); else if (!(await tab.back())) return { problem: '돌아갈 앞 페이지가 없어.' };
      await tabOf(j).settle({ signal }); await read(j); if (!blocked(j.page)) push(j, s, null, true); return { line: '앞 페이지로' };
    }
    if (s.do === 'wait') {
      const want = flat(s.text);
      for (const end = Date.now() + 12000; Date.now() < end;) { await tab.settle({ most: 2500, signal }); const p = await read(j); if (!want || flat(p.lines.join(' ')).includes(want)) { push(j, s, null); return { line: want ? `"${s.text}" 나타남` : '기다림' }; } await sleep(300, signal); }
      return { problem: `기다려도 "${s.text}"이(가) 안 나와.` };
    }
    if (s.do === 'scroll') { const r = await tab.scroll(Number(s.text) || 1); await tab.settle({ most: 4000, signal }); await read(j); return { line: r.moved ? '넘기기' : '더 넘길 것이 없음' }; }
    if (s.do === 'key') {
      const keys = String(s.text || '').toLowerCase().replace(/\s/g, '').split('+'); const id = await tab.focused(); const item = id ? await tab.item(id) : null;
      const no = rules.keyOf(keys, item, item?.around); if (no) return { problem: no, hand: true };
      await tab.key(keys); return after(j, s, null, { signal, line: `${s.text} 키` });
    }

    const name = typeof s.target === 'object' ? s.target.name : String(s.target ?? '');
    let item = pick(j.page, s.target);
    for (const end = Date.now() + (replay ? 8000 : 1500); !item && Date.now() < end;) { await sleep(250, signal); await read(j); if (blocked(j.page)) return { problem: PRIVATE }; item = pick(j.page, s.target); } // 늦게 그려지는 화면
    if (!item) return { problem: `"${name}"을(를) 지금 화면에서 찾지 못했어.` };
    let live = await tab.item(item.id);
    if (!live || flat(live.name) !== flat(item.name)) { await read(j); item = pick(j.page, typeof s.target === 'object' ? s.target : item.name); live = item && await tab.item(item.id); if (!live) return { problem: `"${name}"이(가) 그사이 바뀌었어.` }; }
    const around = live.around || ''; item.around = around; const target = sign(j.page.items, item);

    if (s.do === 'type' || s.do === 'add') {
      const no = rules.writeOf(item, s.text); if (no) return { problem: no, hand: true };
      if (outward(j, s.text)) return { problem: '회사 밖으로 보이는 사이트에 이 글을 적으려면 사용자 확인이 필요하다. 이 걸음부터 web_do를 다시 부를 것(그때 사용자에게 묻는다).', ask: true };
      const code = await tab.type(item.id, String(s.text ?? ''), { add: s.do === 'add' }); if (code === 'gone') return { problem: '그 칸이 그사이 없어졌어.' };
      await tab.settle({ most: 2500, quiet: 200, signal }); await read(j); push(j, s, target); return { line: `${item.name}에 적기${code === 'unsure' ? '(페이지가 모양을 바꿨을 수 있음)' : ''}` };
    }
    if (s.do === 'choose') {
      const no = rules.chooseOf(item, s.text); if (no) return { problem: no, hand: true };
      const r = await tab.choose(item.id, String(s.text));
      if (r.code === 'custom') { // 목록처럼 꾸민 칸: 눌러 펼친 뒤 고른다
        await tab.click(item.id); await tab.settle({ most: 3000, signal }); await read(j);
        const o = j.page.items.filter((i) => ['ListItem', 'Custom', 'Hyperlink', 'MenuItem'].includes(i.type) && flat(i.name) === flat(s.text));
        if (o.length !== 1) return { problem: `펼친 목록에서 "${s.text}"을(를) 하나로 정하지 못했어. 화면을 보고 번호로 누를 것.` };
        await tab.click(o[0].id);
      } else if (r.code !== 'ok') return { problem: `"${s.text}"은(는) ${item.name}에서 고를 수 없어. 있는 것: ${(r.options || []).slice(0, 20).join(', ')}` };
      return after(j, s, target, { signal, line: `${item.name}에서 ${s.text} 고르기` });
    }
    if ((s.do === 'check' || s.do === 'uncheck') && (item.state === 'on') === (s.do === 'check')) { push(j, s, target); return { line: `${item.name} 그대로` }; }
    return press(j, s, item, target, { signal, around, tab });
  }

  async function press(j, s, item, target, { signal, around, tab }) {
    const p = rules.pressOf(item, around); const yes = j.once === okey(j, item);
    if (p.tier === 'no') return { problem: p.why };
    if (p.tier === 'hand') { need('press', `${p.why} 창을 볼래?`, { id: item.id }); return { problem: p.why, hand: true }; }
    if (p.tier === 'ask' && !yes) return { problem: `"${item.name}"은(는) 누르기 전에 사용자 확인이 필요하다. 이 걸음만 넣어 web_do를 다시 부를 것(그때 사용자에게 묻는다).`, ask: true };
    if (item.href && !rules.sameHome(item.href, j.page.url) && !may(item.href).ok) return { problem: `"${item.name}"은(는) 다른 사이트로 가는 링크다. 꼭 가야 하면 web_open에 이 주소를 넣을 것: ${item.href.slice(0, 300)}` };
    j.once = ''; if (!(yes && j.confirm?.ok)) j.confirm = null;
    if (yes) await tab.saying(true); // 허락받은 누르기에서만 페이지의 "저장하시겠습니까?"에 예라고 답한다
    const code = await tab.click(item.id, { twice: s.do === 'double' });
    if (code === 'gone' || code === 'covered') { if (yes) await tab.saying(false); return { problem: code === 'gone' ? '그 자리가 그사이 없어졌어.' : '다른 것에 가려져서 누르지 못했어.' }; }
    const r = await after(j, yes ? { ...s, asked: true } : s, target, { signal, line: `${item.name} 누르기` });
    if (yes) { j.confirm = null; await tab.saying(false).catch(() => {}); }
    if (blocked(j.page)) return { problem: PRIVATE };
    const asked = j.page.said.find((x) => x.kind === 'confirm_no');
    if (asked) { // 페이지가 되물었다. 허락받지 않은 누르기라 아니오로 닫혔다
      if (rules.confirmOf(asked.text) === 'hand') { need('press', `페이지가 "${asked.text.slice(0, 80)}"라고 물어. 직접 답해 줘. 창을 볼래?`, { id: item.id }); return { problem: `페이지가 "${asked.text}"라고 물어서 아니오로 닫았어. 이 답은 사람이 해야 해.`, hand: true }; }
      j.confirm = { text: asked.text, name: item.name, ok: false }; return { problem: `페이지가 "${asked.text}"라고 물어서 일단 아니오로 닫았다. 사용자가 부탁한 일이면 같은 걸음을 그대로 다시 부를 것(그때 사용자에게 묻는다).`, ask: true };
    }
    if (j.page.said.some((x) => x.kind === 'file')) { need('press', '파일을 고르는 일은 직접 해 줘. 창을 볼래?', { id: item.id }); return { problem: '파일 고르기는 사람이 직접 해야 해.', hand: true }; }
    return r;
  }
  // 한 뒤: 화면이 멈추기를 기다려 다시 읽고, 다른 사이트로 넘어갔거나 로그인 화면이면 그에 맞게
  async function after(j, s, target, { signal, line }) {
    const was = j.page; const count = j.tabs.length; const files = j.files.length;
    await sleep(80, signal); await tabOf(j).settle({ signal }); if (j.tabs.length !== count) await tabOf(j).settle({ signal });
    let page = await read(j); const away = (p) => p.url !== was.url && !rules.sameHome(p.url, was.url) && !may(p.url).ok;
    if (blocked(page)) return { problem: PRIVATE };
    if (away(page)) {
      await sleep(1500, signal); await tabOf(j).settle({ signal }); page = await read(j); // 로그인 서버를 거쳐 돌아오는 길일 수 있다
      if (blocked(page)) return { problem: PRIVATE };
      if (away(page) && !locked(page)) {
        const to = rules.hostOf(page.url); if (j.tabs.length > count) await j.tabs.pop().close(); else await tabOf(j).back().catch(() => {});
        await tabOf(j).settle({ signal }); await read(j); return { problem: `${line} 뒤에 다른 사이트(${to})로 넘어가서 돌아왔다. 꼭 가야 하면 web_open으로 그 주소를 열 것.` };
      }
    }
    if (locked(page) && !locked(was)) { await signIn(j, was.url, signal); page = j.page; }
    for (let n = 0; n < 60 && j.files.slice(files).some((f) => ['going', 'saving'].includes(f.state)); n += 1) await sleep(250, signal);
    const like = () => page.url === was.url && j.tabs.length === count && !page.said.length && page.lines.join('\n') === was.lines.join('\n');
    for (const end = Date.now() + (!['click', 'double', 'key'].includes(s.do) ? 0 : j.replay ? 3000 : 900); like() && j.files.length === files && Date.now() < end;) { await sleep(250, signal); page = await read(j); } // 누르고 한참 뒤에 바뀌는 화면
    if (blocked(page)) return { problem: PRIVATE };
    const moved = page.url !== was.url || j.tabs.length !== count; push(j, s, target, moved);
    const got = j.files.slice(files).map((f) => ({ done: `파일 받음(다운로드 폴더): ${f.name}`, private: '사적인 내용 같아 읽지 않았어. 파일은 다운로드 폴더에 있어.', refused: `"${f.name}"은(는) 실행되는 파일이라 받지 않음`, failed: `"${f.name}"을(를) 받지 못함`, going: '파일 받는 중', saving: '받은 파일 확인 중' })[f.state]);
    return { line: [line, ...got].join(', '), same: like() && !got.length };
  }
  return { run, asks, approve, written, push };
}
module.exports = { createSteps, pick, oops, MOST };
