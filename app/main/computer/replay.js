'use strict';
// 외운 일을 다시 한다. AI를 부르지 않는다. 창을 하나라도 못 찾으면 시작하지 않고, 하다가 하나라도 어긋나면 거기서 멈춘다.
// 무엇을 누르면 안 되는지는 언제나처럼 guard.js가 단계마다 본다.
const { norm, names, usable, isDirect } = require('./direct');
const { forPerson, lineFor } = require('./command');
const { unstamp } = require('./dates');
const { josa } = require('../josa');

const stop = (message) => Object.assign(new Error(message), { friendly: true });
const Q = '["\'“”‘’「」]';
const literal = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const spaced = (v) => [...v.replace(/\s+/g, '')].map(literal).join('\\s*'); // 띄어쓰기는 달라도 같은 이름
const GO = /^(?:\s*(?:을|를))?(?:\s*(?:지금|바로|다시|한\s*번|좀|또|똑같이))*\s*(?:(?:해|돌려|실행해|시작해|진행해)\s*(?:줘요|주세요|줄래|주라|줘|봐)?|부탁해(?:요)?|실행|시작|고고|ㄱㄱ)(?=$|[\s.,!?~])[\s.,!?~]*/;
const DROP = /^\s*(?:은|는|을|를)?\s*(?:이제\s*)?(?:잊어|지워|삭제해)\s*(?:줘요|주세요|줄래|줘|버려)?[\s.!?~]*$/;
const SHOW = /^\s*(?:의|은|는)?\s*(?:순서|단계)(?:가|를|는)?\s*(?:보여\s*(?:줘|주세요)|알려\s*(?:줘|주세요)|뭐야|뭐였지|어떻게\s*돼)?[\s.!?~]*$/;
const LIST = /^외운\s*(?:일|거|것|순서)(?:들)?(?:을|은|이)?\s*(?:목록|다|전부|모두)?\s*(?:보여\s*(?:줘|주세요)|알려\s*(?:줘|주세요)|뭐\s*있(?:어|지|어요|나요)|뭐야)?[\s.!?~]*$/;
const JUST = '(?:(?:방금|지금|아까)\\s*(?:에\\s*)?(?:한|했던|시킨)?\\s*(?:거|것|일|순서)|(?:이|그)\\s*(?:순서|거|것|일)|방금\\s*순서)(?:를|을|는|은)?';
const KEEP = '(외워|저장해|기억해)\\s*(?:줘요|주세요|줄래|줘|둬|놔)?[\\s.!~]*$';
const NAMED = new RegExp(`^${JUST}\\s*(?:앞으로\\s*)?${Q}?([가-힣A-Za-z0-9][가-힣A-Za-z0-9 ._-]{0,19}?)${Q}?\\s*(?:(?:이라는|라는)\\s*이름으로|이라고|라고|으로|로)\\s*${KEEP}`);
const BARE = new RegExp(`^(?:${JUST}\\s*)?${KEEP}`);

// 이름 뒤에 붙은 값들. "수량은 7, 기한은 '내일'". 하나라도 모르겠으면 null(AI가 맡는다).
function readValues(rest, labels) {
  const values = new Map(); let left = rest.trim();
  if (!left) return values;
  if (!labels.length) return null;
  const which = labels.slice().sort((a, b) => b.length - a.length).map(spaced).join('|');
  const head = new RegExp(`^[\\s,.]*${Q}?(${which})${Q}?\\s*(?:은|는|:|=)\\s*`, 'i');
  while (left) {
    const m = head.exec(left); if (!m) return null;
    const label = labels.find((l) => norm(l) === norm(m[1])); left = left.slice(m[0].length);
    const quoted = /^(?:"([^"]*)"|'([^']*)'|“([^”]*)”|「([^」]*)」)\s*(?:이고|이야|으로|로|고)?(?=$|[\s,.])[\s,.]*/.exec(left);
    let value;
    if (quoted) { value = quoted[1] ?? quoted[2] ?? quoted[3] ?? quoted[4]; left = left.slice(quoted[0].length); } else {
      const next = new RegExp(`[\\s,]+${Q}?(?:${which})${Q}?\\s*(?:은|는|:|=)`, 'i').exec(left);
      const raw = (next ? left.slice(0, next.index) : left).trim().replace(/[.,!]+$/, '').replace(/(\d|[A-Za-z%])(?:으로|로|이고|이야)$/, '$1');
      if (!raw || raw.length > 40 || /[\n,]|(?:줘|주세요|하고|해서|말고|빼고|그리고|다음에|으로|로)(?:\s|$)/.test(raw)) return null;
      value = raw; left = next ? left.slice(next.index) : '';
    }
    if (!value.trim() || values.has(label)) return null;
    values.set(label, value);
  }
  return values;
}

// "(3) 받은 편지함", "*제목 없음"처럼 앞에 붙었다 떨어지는 표시는 빼고 본다.
const bare = (title) => norm(String(title).replace(/^\s*(?:\(\d+\+?\)|[*●•])\s*/, ''));

const key = (s) => `${s.app}|${s.title}`;

function createReplay({ tasks, learned, getConfig, mask = (t) => t, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => new Date() }) {
  const same = (w, ref) => String(w.app).toLowerCase() === ref.app && bare(mask(w.title)) === bare(ref.title);
  const alike = (w, ref) => String(w.app).toLowerCase() === ref.app && bare(mask(w.title)).replace(/\d+/g, '#') === bare(ref.title).replace(/\d+/g, '#');

  function match(text) {
    const said = String(text ?? '').trim();
    if (!said || said.length > 4000) return null;
    const config = getConfig();
    if (config.capabilities?.computer === false && config.computer?.mode !== 'off') return null;
    if (said.length <= 80 && !said.includes('\n')) {
      const named = NAMED.exec(said); const plain = named ? null : BARE.exec(said);
      if (named || plain) {
        const any = learned.draft().ok; const sure = (named?.[2] ?? plain[1]) === '외워';
        if (any || sure) return { kind: 'learned', act: 'save', name: named?.[1] ?? '' };
        return null; // "기억해 줘"는 화면에서 한 일이 없으면 기억해 달라는 말이다
      }
      if (LIST.test(said)) return { kind: 'learned', act: 'list' };
    }
    for (const r of learned.list().slice().sort((a, b) => b.name.length - a.name.length)) {
      const m = new RegExp(`^${Q}?${spaced(r.name)}${Q}?`, 'i').exec(said); if (!m) continue;
      const rest = said.slice(m[0].length);
      if (/^[\s.!?~]*$/.test(rest)) return { kind: 'learned', act: 'offer', name: r.name };
      if (DROP.test(rest)) return { kind: 'learned', act: 'forget', name: r.name };
      if (SHOW.test(rest)) return { kind: 'learned', act: 'show', name: r.name };
      const go = GO.exec(rest); if (!go) continue;
      const values = readValues(rest.slice(go[0].length), r.steps.filter((s) => s.ask).map((s) => s.ask));
      if (!values) return null;
      return { kind: 'learned', act: usable(config) ? 'run' : 'off', name: r.name, values };
    }
    return null;
  }

  // 시작하기 전에 창부터 본다. { missing: 없는 창, changed: [{ from, to }] 숫자만 달라진 창 }
  async function survey(r) {
    const all = await tasks.windows({ small: true }); const changed = []; const missing = []; const picked = new Map();
    for (const ref of new Map(r.steps.filter((s) => s.title && !s.born).map((s) => [key(s), s])).values()) {
      const exact = all.filter((w) => same(w, ref)); const near = exact.length ? [] : all.filter((w) => alike(w, ref));
      if (exact.length > 1 || near.length > 1) throw stop(`"${ref.title}"처럼 생긴 창이 여러 개라 어느 것인지 모르겠어. 하나만 남기고 다시 시켜 줘.`);
      const w = exact[0] ?? near[0];
      if (w) picked.set(key(ref), { handle: String(w.handle), title: w.title, app: w.app });
      else missing.push(ref);
      if (near.length) changed.push({ from: ref.title, to: w.title });
    }
    return { missing, changed, picked };
  }
  // 제목은 시작할 때만 맞춰 본다. 적기 시작하면 제목이 바뀌는 프로그램이 많아서(메모장의 *, 메일 창의 제목) 그 뒤로는 창 번호로 같은 창인지 본다.
  async function pinnedWindow(pinned, started) {
    const all = await tasks.windows({ small: true });
    const w = all.find((x) => String(x.handle) === pinned.handle && x.app === pinned.app);
    if (!w) throw stop(`처음 고른 "${pinned.title}" 창이 안 보여. 다시 열고 시켜 줘.`);
    if (!started && w.title !== pinned.title) throw stop(`처음 고른 "${pinned.title}" 창의 제목이 바뀌어서 멈췄어.`);
    return w;
  }
  async function locate(ref, opened, signal) {
    for (let n = 0; ; n += 1) {
      const all = await tasks.windows({ small: true }); const exact = all.filter((w) => same(w, ref));
      if (exact.length === 1) return exact[0];
      if (exact.length > 1) throw stop(`"${ref.title}" 창이 여러 개라 어느 것인지 모르겠어.`);
      if (opened && String(opened.app).toLowerCase() === ref.app) return opened;
      const near = all.filter((w) => alike(w, ref));
      if (near.length === 1) return near[0];
      if (!ref.born || n >= 20) throw stop(`"${ref.title}" 창이 안 보여.`);
      signal?.throwIfAborted(); await wait(400);
    }
  }

  // { ok, lines, problem, hand: 사람이 누를 것, pointed }
  async function play(r, values, { signal, session, picked, restore = (t) => t }) {
    const lines = []; const begun = new Set(); let opened = null; let ref = null; let held = ''; const today = now(); // held: 외운 단계에 맞춰 맡은 창
    try {
      for (let i = 0; i < r.steps.length;) {
        const s = r.steps[i];
        if (s.open) {
          const next = r.steps[i + 1];
          const pinned = next?.title && !next.born && picked?.get(key(next));
          const all = pinned ? [] : (await tasks.windows({ small: true })).filter((w) => names(w.app).includes(names(s.open)[0]));
          const had = pinned ? await pinnedWindow(pinned, begun.has(pinned.handle)) : (next?.title && all.find((w) => same(w, next))) || (s.had ? all[0] : null);
          opened = had ?? await tasks.openApp(s.open, { signal });
          if (had) await tasks.show(had.handle);
          lines.push(`${names(s.open)[0]} ${had ? '앞으로 가져오기' : '열기'}`); ref = null; i += 1; continue;
        }
        const batch = [s];
        while (batch.length < 8) {
          const next = r.steps[i + batch.length];
          if (!next?.title || key(next) !== key(s) || Boolean(next.born) !== Boolean(s.born)) break;
          batch.push(next);
        }
        // 방금 누른 단추가 연 창은 task.js가 이미 따라가 있다. 외울 때도 새로 열린 창이었던 단계(born)만 그 창에서 잇고, 아니면 원래 창을 다시 찾는다.
        const state = tasks.active(session) ? tasks.state() : null;
        const pinned = !s.born && picked?.get(key(s));
        const target = pinned ? await pinnedWindow(pinned, begun.has(pinned.handle)) : null;
        const staying = pinned ? state?.handle === pinned.handle && state.app === pinned.app : state && (state.handle === held ? ref === key(s) || same(state, s) : s.born && same(state, s));
        if (!staying) {
          const bound = await tasks.prepare(target ?? await locate(s, opened, signal), { signal });
          if (pinned && bound.app !== pinned.app) throw stop('처음 고른 창이 안 보여. 다시 열고 시켜 줘.');
          if (s.site && bound.site !== s.site) throw stop('전에 하던 사이트가 아니라서 멈췄어.');
          await tasks.begin(bound, { signal, session, direct: true, expectedTitle: target?.title });
          if (pinned) begun.add(pinned.handle);
        }
        ref = key(s); opened = null; held = tasks.state()?.handle ?? '';
        const done = await tasks.run(batch.map((b) => ({ do: b.do, ...(b.target ? { target: b.target, exact: true } : {}), ...(b.hand ? { hand: true } : {}), ...(b.ask ? { text: restore(values.get(b.ask)) } : b.text !== undefined ? { text: unstamp(b.text, today) } : {}) })), { stay: true });
        lines.push(...done.lines); i += done.ok ? done.lines.length : batch.length;
        if (!done.ok) {
          const last = i >= r.steps.length && batch.at(-1).hand && done.refused && done.lines.length === batch.length - 1;
          return last ? { ok: true, lines, hand: batch.at(-1).target, pointed: done.pointed } : { ok: false, lines, problem: forPerson(done.problem) };
        }
        if (!done.verified) return { ok: false, lines, problem: '마지막 것은 됐는지 확인하지 못했어. 화면을 한번 봐 줘.' };
      }
      return { ok: true, lines };
    } catch (e) {
      if (signal?.aborted) throw e;
      if (!e.friendly) console.error('[learned]', e);
      return { ok: false, lines, problem: e.friendly ? forPerson(e.message) : '' };
    } finally { tasks.done(); }
  }

  // 말에 대한 답. { ok, content, more: 화면에 함께 보낼 것(ask, keep, offer) }. approve(card): 승인 카드를 띄우고 답을 준다.
  async function answer(intent, { signal, session, restore, say, approve }) {
    const { act, name } = intent; const r = name ? learned.find(name) : null;
    const list = (v) => v.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
    if (act === 'list') {
      const all = learned.list();
      return { ok: true, content: all.length ? `${say('외운 일이야. 이름 뒤에 "해 줘"를 붙이면 바로 할게.', '외운 일이에요. 이름 뒤에 "해 줘"를 붙이면 바로 할게요.')}\n${all.map((x) => `- ${x.name} · ${x.steps.length}단계${x.team ? ' · 팀' : ''}`).join('\n')}` : say('아직 외운 일이 없어. 화면에서 할 일을 한 번 시킨 다음 "방금 한 거 외워 줘"라고 해 줘.', '아직 외운 일이 없어요. 화면에서 할 일을 한 번 시킨 다음 "방금 한 거 외워 줘"라고 해 주세요.') };
    }
    if (act === 'save') {
      const d = learned.draft(); if (!d.ok) return { ok: false, content: d.error };
      const saved = name ? learned.save({ id: d.id, name }) : null;
      if (!saved?.ok) return { ok: false, content: saved ? `${saved.error} ${say('아래에서 이름을 다시 정해 줘.', '아래에서 이름을 다시 정해 주세요.')}` : say('뭐라고 부를까? 이름만 정하면 다음부터 바로 할게.', '뭐라고 부를까요? 이름만 정하면 다음부터 바로 할게요.'), more: { keep: d.id, open: true } };
      const asks = saved.item.fields.map((f) => `"${f.label}"`).join(', ');
      return { ok: true, content: `${say(`외웠어! 다음부터 "${saved.item.name} 해 줘"라고 하면 AI 없이 바로 할게.`, `외웠어요! 다음부터 "${saved.item.name} 해 줘"라고 하면 AI 없이 바로 할게요.`)}\n${list(saved.item)}${asks ? `\n\n${asks}${josa(saved.item.fields.at(-1).label, '은', '는')} ${say('할 때마다 물어볼게.', '할 때마다 여쭤볼게요.')}` : ''}` };
    }
    if (!r) return { ok: false, content: say('그 이름은 외운 적이 없어.', '그 이름은 외운 적이 없어요.') };
    const v = learned.view(r);
    if (act === 'forget') { const gone = learned.remove(name); return { ok: gone.ok, content: gone.ok ? `"${r.name}"${josa(r.name, '은', '는')} ${say('잊었어.', '잊었어요.')}` : gone.error }; }
    if (act === 'show') return { ok: true, content: `"${r.name}"\n${list(v)}`, more: { ask: { name: r.name, fields: v.fields } } };
    if (act === 'off') return { ok: false, content: say('화면을 대신 만지는 기능이 꺼져 있어. 켜 줄까? 보내기, 결재, 삭제 단추와 비밀번호는 켜 둬도 내가 누르지 않아.', '화면을 대신 만지는 기능이 꺼져 있어요. 켜 드릴까요? 보내기, 결재, 삭제 단추와 비밀번호는 켜 두셔도 제가 누르지 않아요.'), more: { offer: 'screen' } };
    const values = intent.values ?? new Map();
    const missing = v.fields.filter((f) => !values.has(f.label));
    if (act === 'offer' || missing.length) {
      return { ok: true, content: act === 'offer' && !v.fields.length ? `${say(`"${r.name}" 지금 할까?`, `"${r.name}" 지금 할까요?`)}\n${list(v)}`
        : `${say('이번에 적을 값을 알려 줘.', '이번에 적을 값을 알려 주세요.')} ${missing.map((f) => `"${f.label}"`).join(', ')}`, more: { ask: { name: r.name, fields: v.fields.map((f) => ({ ...f, value: values.get(f.label) ?? '' })) } } };
    }
    let picked;
    try {
      const { missing: gone, changed, picked: windows } = await survey(r);
      picked = windows;
      if (gone.length) return { ok: false, content: `${gone.map((g) => `"${g.title}"`).join(', ')} ${say('창이 안 보여서 시작하지 않았어. 그 창을 열어 두고 다시 시켜 줘.', '창이 안 보여서 시작하지 않았어요. 그 창을 열어 두고 다시 시켜 주세요.')}` };
      if (changed.length || !isDirect(getConfig())) {
        const body = [...changed.map((c) => `전에는 "${c.from}" 창에서 했는데, 지금은 "${c.to}" 창이 열려 있어. 이 창에서 할게.`), ...(changed.length ? [''] : []), ...v.steps.map((x, i) => `${i + 1}. ${x}`), ...[...values].map(([k, x]) => `${k}: ${restore(x)}`), '', '보내기, 결재, 삭제 같은 마지막 단추와 비밀번호 칸은 건드리지 않아. 멈추려면 Esc를 눌러 줘.'].join('\n');
        if (!await approve({ title: `"${r.name}", 이대로 할까?`, body, confirmLabel: '이대로 해 줘', ...(changed.length ? {} : { offer: 'direct' }) })) return { ok: false, content: say('하지 않았어.', '하지 않았어요.') };
      }
    } catch (e) {
      if (signal?.aborted || !e.friendly) throw e;
      return { ok: false, content: forPerson(e.message) };
    }
    const done = await play(r, values, { signal, session, picked, restore });
    const did = done.lines.map(lineFor).join(', ');
    if (!done.ok) return { ok: false, content: [did && `${say('여기까지 했어.', '여기까지 했어요.')} ${did}`, done.problem || say('여기서 막혔어.', '여기서 막혔어요.')].filter(Boolean).join('\n') };
    const hand = done.hand ? `\n마지막 "${done.hand}"${josa(done.hand, '은', '는')} ${say(`직접 눌러 줘.${done.pointed ? ' 자리를 짚어 뒀어.' : ''}`, `직접 눌러 주세요.${done.pointed ? ' 자리를 짚어 뒀어요.' : ''}`)}` : '';
    return { ok: true, content: `${say(`"${r.name}" 다 했어!`, `"${r.name}" 다 했어요!`)} ${did}${hand}` };
  }
  return { match, answer, play, survey };
}
module.exports = { createReplay, readValues };
