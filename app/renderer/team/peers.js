/* 동료 탭: 동료의 CE몽에게 묻고, 나에게 온 질문에 답한다. 알려 줘도 되는 것을 정하는 오른쪽은 peers-share.js가 그린다 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const api = () => root.cemong.peers;
  const S = { data: null, draft: '', to: null, direct: false, goal: null, open: new Set(), timer: 0 };
  const box = () => document.getElementById('peers');
  const P = { S, api, reload: (fresh) => load(fresh), nameOf };
  root.CEmongPeers = P;

  const two = (n) => String(n).padStart(2, '0');
  const when = (iso) => { const d = new Date(iso); return `${L.keyOf(d) === L.today() ? '오늘' : `${d.getMonth() + 1}/${d.getDate()}`} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  function nameOf(p) { return p.twin ? `${p.alias} · ${p.number}` : p.alias; } // 별명이 같은 사람은 확인 번호로 가린다
  const help = (text) => el('p', { className: 'pr-help', text });
  const told = (r, text) => { L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error'); return r.ok; };

  // ── 꺼져 있거나 못 쓰는 때 ──
  function intro(status) {
    const point = (name, title, text) => el('li', null, icon(name, 18), el('div', null, el('b', { text: title }), el('span', { text })));
    const turnOn = L.button('동료 기능 켜기', async () => {
      const r = await root.cemong.settings.set({ capabilities: { peers: true } });
      const now = await api().status();
      if (!r.ok || now.off) { L.toast(r.ok ? '회사 정책으로 꺼 둔 기능이야. 관리자에게 물어봐 줘.' : L.failed(r), 'error'); return; }
      L.act('success'); await load(true);
    }, { cls: 'btn btn-primary' });
    const setup = L.button('설정 열기', () => root.cemong.app.open('settings'), { cls: 'btn btn-primary' });
    return el('div', { className: 'pr-intro' }, trouble({ left: status.left, stranded: status.stranded }),
      L.empty(status.off ? 'greet' : 'sleep', status.off ? '동료의 CE몽이랑 이야기해 볼까?' : '아직 우편함이 없어', status.off ? '동료가 회의 중이거나 퇴근했어도, 그 CE몽에게 물어보면 허락해 둔 자료에서 찾아 줘.' : status.why || ''),
      status.off ? el('ul', { className: 'pr-points' },
        point('send', '자리에 없어도 물어볼 수 있어', '동료 PC만 켜져 있으면 그 PC의 CE몽이 바로 찾아서 답해.'),
        point('lock', '허락한 것만 나가', '처음에는 아무것도 안 열려 있어. 주제와 사람을 네가 정하고, 이름과 연락처는 늘 빼고 보내.'),
        point('bell', '없으면 본인에게 전해', '허락한 자료에 없는 질문은 주인에게 보여 주고, 주인이 답하면 알려 줘.')) : null,
      status.off ? turnOn : setup);
  }

  // ── 물어보기 ──
  function askBox(people, status) {
    const wrap = el('section', { className: 'card pr-ask' }, el('h2', { text: '물어보기' }));
    if (!people.length) { wrap.append(help('아직 동료 기능을 켠 사람이 없어. 동료도 같은 팀 보관함을 쓰면서 이 탭에서 켜면 여기에 별명이 보여.')); return wrap; }
    if (S.to && S.to !== 'all' && !people.some((p) => p.id === S.to)) S.to = null;
    const chips = el('div', { className: 'pr-chips', role: 'radiogroup', 'aria-label': '누구에게' });
    const note = el('div', { className: 'pr-note-slot' });
    const input = el('textarea', { className: 'input pr-q', rows: '2', maxlength: '800', placeholder: '예: 알파 과제 수율이 얼마까지 올랐어?', 'aria-label': '물어볼 말' });
    input.value = S.draft;
    const direct = el('input', { type: 'checkbox', checked: S.direct });
    const onlyOne = el('label', { className: 'check' }, direct, el('span', { text: '본인이 직접 답해 줘' }));
    const who = () => people.find((x) => x.id === S.to);
    async function send() {
      S.draft = input.value; S.direct = direct.checked;
      if (status.conflict) { L.toast('어느 PC에서 쓸지 먼저 골라 줘.', 'warn'); return; }
      if (!S.to) { L.toast('누구에게 물어볼지 골라 줘.', 'warn'); return; }
      if (who()?.changed) { L.toast('확인 번호가 바뀐 동료야. 본인에게 먼저 확인해 줘.', 'warn'); return; }
      if (!S.draft.trim()) { L.toast('무엇을 물어볼지 적어 줘.', 'warn'); input.focus(); return; }
      const asked = S.draft;
      const r = await api().ask({ place: S.data.status.place, to: S.to === 'all' ? 'all' : [S.to], text: asked, direct: S.direct && S.to !== 'all' });
      if (!r.ok) { L.toast(L.failed(r), 'error'); if ((r.changed || r.missing || r.moved) && S.draft === asked) await load(); return; } // 목록이 옛것이었다
      const hidden = (r.hits || []).reduce((n, h) => n + h.count, 0);
      S.open.add(r.item.id);
      const typing = S.draft !== asked; // 보내는 사이에 다음 질문을 적기 시작했다. 적던 글은 그대로 둔다
      if (!typing) { S.draft = ''; S.direct = false; input.value = ''; }
      const stuck = r.item.to.length === 1 && ['gone', 'full', 'changed'].includes(r.item.to[0].state) ? STATE[r.item.to[0].state] : null;
      L.act('working', 3000);
      L.toast(r.waiting ? '우편함이 끊겨 있어. 이어지면 바로 보낼게.' : stuck ? `${stuck[0]}. ${stuck[1]}` : hidden ? `물어봤어! 개인정보 ${hidden}곳은 빼고 보냈어.`  : r.item.to.some(hasAnswer) ? '맡겨 둔 자료에서 바로 찾았어!' : '물어봤어! 답이 오면 바로 보여 줄게.', r.waiting || stuck ? 'warn' : undefined);
      if (typing) changed(); else await load();
    }
    const go = L.button('물어보기', send, { cls: 'btn btn-primary', name: 'send' });
    function paint() {
      chips.replaceChildren(...[{ id: 'all', alias: '모두에게' }, ...people].map((p) => {
        const b = L.button(nameOf(p), () => { S.to = p.id; paint(); input.focus(); }, { cls: `chip pr-chip${S.to === p.id ? ' is-on' : ''}${p.changed ? ' is-changed' : ''}` });
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(S.to === p.id));
        return b;
      }));
      const p = who();
      onlyOne.classList.toggle('hidden', !p || p.changed);
      note.replaceChildren(...(S.to === 'all' ? [help('알려 줘도 된다고 해 둔 사람의 CE몽만 답해. 모르는 사람은 귀찮게 하지 않아.')] : !p ? [] : p.changed ? [changedBox(p)] : p.notes.map(noteCard)));
    }
    input.addEventListener('input', () => { S.draft = input.value; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go.click(); } });
    direct.addEventListener('change', () => { S.direct = direct.checked; });
    wrap.append(chips, note, input, el('div', { className: 'pr-send' }, onlyOne, el('span', { className: 'pv-space' }), go));
    paint();
    return wrap;
  }
  const noteCard = (n) => el('div', { className: 'pr-memo' }, el('b', { text: n.title }), el('span', { className: 'pr-day', text: n.day ? L.monthDay(n.day) : '' }), el('p', { text: n.text }));
  // 열쇠가 바뀐 사람. 새 PC로 옮긴 것인지 본인에게 확인한 뒤에만 다시 잇는다.
  function changedBox(p) {
    return el('div', { className: 'pr-alert', role: 'alert' }, el('b', { text: `${p.alias}의 확인 번호가 바뀌었어` }),
      el('p', { text: `PC를 바꾸거나 CE몽을 새로 깔았을 때 그래. 다른 사람이 별명을 흉내 낸 것일 수도 있으니, 전화나 메신저로 "확인 번호가 ${p.newNumber} 맞아?" 하고 물어봐 줘.` }),
      L.button('본인이 맞대', async () => { if (told(await api().accept(p.id, p.newNumber), '다시 이어졌어!')) await load(true); else await load(); }, { cls: 'btn btn-sm' }));
  }

  // ── 내가 물은 것 ──
  const STATE = {
    queued: ['보내는 중', '우편함에 이어지면 바로 보내.'], sent: ['답 기다리는 중', 'PC가 꺼져 있거나 절전 중이면 켜질 때 답이 와.'],
    passed: ['본인에게 전했어', '본인이 보고 답하면 알려 줄게.'], full: ['자리 기다리는 중', '그 동료의 우편함이 가득 찼어. 자리가 나면 저절로 보낼게.'], found: ['답이 왔어', ''], no: ['알려 주기 어렵대', '지금은 알려 주기 어렵다고 했어.'],
    limit: ['오늘은 여기까지', '그 CE몽이 하루에 받을 수 있는 질문 수를 넘었어. 내일 다시 물어봐 줘.'], late: ['못 전했어', '2주 동안 읽지 않아서 거뒀어.'],
    gone: ['못 보냈어', '동료 기능을 끈 것 같아.'], changed: ['멈췄어', '확인 번호가 바뀌어서 보내지 않았어.']
  };
  const BY = { person: '본인이 직접 답했어', auto: '허락해 둔 자료에서 찾았어', shelf: '꺼져 있을 때 보라고 맡겨 둔 자료에서 찾았어' };
  const tone = (cls, text) => el('span', { className: `tone ${cls}` }, el('i', { className: 'tone-dot', 'aria-hidden': 'true' }), text);
  const hasAnswer = (t) => Boolean(t.said || t.items?.length);
  function itemBox(i, open) {
    return el('details', { className: 'pr-item', open }, el('summary', null, el('span', null, L.masked(i.title)), el('span', { className: 'pr-day', text: i.day ? L.monthDay(i.day) : '' })), el('p', null, L.masked(i.text)));
  }
  function answerOf(t, wide) {
    const has = hasAnswer(t);
    if (wide && !has) return null;
    const [label, why] = STATE[t.state] || STATE.sent;
    return el('div', { className: `pr-answer${has ? ' has' : ''}` },
      el('div', { className: 'pr-answer-head' }, el('b', { text: t.alias }), has ? tone('tone-green', BY[t.by] || '답') : tone('', label), has && t.when ? el('span', { className: 'pr-day', text: when(t.when) }) : null),
      t.said ? el('p', { className: 'pr-said' }, L.masked(t.said)) : null,
      (t.items || []).map((i) => itemBox(i, t.items.length === 1)),
      has ? (t.state === 'passed' ? help('더 자세한 것은 본인에게도 전해 뒀어.') : null) : help(why));
  }
  function sentCard(rec) {
    const answers = rec.to.map((t) => answerOf(t, rec.wide)).filter(Boolean);
    const got = rec.to.filter(hasAnswer);
    const to = rec.wide ? `모두에게 ${rec.to.length}명` : rec.to.map((t) => t.alias).join(', ');
    const again = !rec.wide && !rec.direct && got.some((t) => t.by !== 'person');
    const card = el('details', { className: `pr-q-card${rec.fresh ? ' is-new' : ''}`, open: S.open.has(rec.id) || rec.fresh, dataset: { id: rec.id } },
      el('summary', null, el('span', { className: 'pr-q-text' }, L.masked(rec.q)), el('span', { className: 'pr-q-meta', text: `${to} · ${when(rec.at)}${got.length ? ` · 답 ${got.length}개` : ''}` })),
      el('div', { className: 'pr-q-body' }, answers.length ? answers : help('아직 답한 사람이 없어. 알려 줘도 된다고 해 둔 자료가 있는 사람만 답해.'),
        el('div', { className: 'pr-acts' },
          got.length ? L.button('AI로 정리해 줘', async () => { const r = await api().digest(rec.id); if (!r.ok) L.toast(L.failed(r), 'error'); }, { name: 'sparkles' }) : null,
          again ? L.button('본인에게도 물어보기', async () => { Object.assign(S, { to: rec.to[0].peer, draft: rec.q, direct: true }); draw(); box().querySelector('.pr-q')?.focus(); }) : null,
          el('span', { className: 'pv-space' }),
          L.button('', async () => { await api().forget(rec.id); await load(); }, { cls: 'btn btn-ghost btn-icon', name: 'trash', title: '목록에서 지우기' }))));
    const see = () => { if (!card.open || !rec.fresh) return; rec.fresh = false; S.open.add(rec.id); void api().seen(rec.id); };
    card.addEventListener('toggle', () => { if (card.open) S.open.add(rec.id); else S.open.delete(rec.id); see(); });
    see();
    return card;
  }

  // ── 나에게 온 것 ──
  function gotCard(g) {
    return el('div', { className: 'pr-got', dataset: { id: g.id } },
      el('div', { className: 'pr-answer-head' }, el('b', { text: g.alias }), el('span', { className: 'pr-day', text: when(g.at) }), g.direct ? el('span', { className: 'tone', text: '직접 답해 달래' }) : null),
      el('p', { className: 'pr-said' }, L.masked(g.q)),
      el('div', { className: 'pr-acts' }, L.button('답하기', () => reply(g), { cls: 'btn btn-primary btn-sm' }),
        L.button('알려 주기 어려워', async () => { told(await api().decline(g.id), '어렵다고 전해 둘게.'); await load(); }, { cls: 'btn btn-ghost btn-sm' })));
  }
  async function reply(g) {
    const r = await api().suggest(g.id);
    const text = el('textarea', { className: 'input', rows: '4', maxlength: '3000', placeholder: '한마디 적어 줘. 자료만 골라서 보내도 돼.', 'data-first': '' });
    const picks = (r.items || []).map((i) => ({ id: i.id, title: i.title, day: i.day, check: el('input', { type: 'checkbox', checked: (r.hints || []).includes(i.id) }) }));
    const peek = el('div', { className: 'pr-peek hidden', 'aria-live': 'polite' });
    const value = () => ({ id: g.id, said: text.value, feeds: picks.filter((p) => p.check.checked).map((p) => p.id).slice(0, 5) });
    let ready = '';
    const label = (t) => { go.lastChild.textContent = t; };
    // 실제로 나갈 글을 먼저 보여 주고, 보여 준 그대로일 때만 보낸다.
    const go = L.button('보낼 글 보기', async () => {
      const v = value();
      if (ready !== JSON.stringify(v)) {
        const p = await api().answer({ ...v, peek: true });
        if (!p.ok) { L.toast(L.failed(p), 'error'); return; }
        ready = JSON.stringify(v);
        peek.classList.remove('hidden');
        peek.replaceChildren(el('b', { text: `${g.alias}에게 이렇게 보여` }), ...(p.said ? [el('p', null, L.masked(p.said))] : []), ...p.items.map((i) => el('div', { className: 'pr-peek-item' }, el('b', null, L.masked(i.title)), el('p', null, L.masked(i.text)))));
        label('이대로 보내기');
        return;
      }
      lock(true); // 보내는 동안 고친 글은 나가지도 남지도 않는다
      const done = await api().answer(v);
      lock(false);
      if (!done.ok) { L.toast(L.failed(done), 'error'); return; }
      s.close(); L.act('success'); L.toast(done.waiting || '답을 보냈어!', done.waiting ? 'warn' : undefined);
      await load();
    }, { cls: 'btn btn-primary' });
    const lock = (on) => { text.readOnly = on; for (const p of picks) p.check.disabled = on; };
    const undo = () => { if (!ready) return; ready = ''; label('보낼 글 보기'); peek.classList.add('hidden'); };
    text.addEventListener('input', undo);
    for (const p of picks) p.check.addEventListener('change', undo);
    const list = picks.length ? el('div', { className: 'field' }, el('span', { className: 'field-label', text: '함께 보낼 자료 (이 사람에게 이번만)' }),
      picks.map((p) => el('label', { className: 'check pr-pick' }, p.check, el('span', { text: p.title }), el('span', { className: 'pr-day', text: p.day ? L.monthDay(p.day) : '' })))) : null;
    const s = L.sheet({ title: `${g.alias}의 질문에 답하기`, wide: true, foot: [L.button('나중에', () => s.close(), { cls: 'btn' }), go], body: el('div', { className: 'pr-form pr-reply' }, el('p', { className: 'pr-said' }, L.masked(g.q)), L.field('내 답', text), list, peek) });
  }

  // ── 그리기 ──
  const LEFT = '전에 쓰던 우편함에서 내 자료를 아직 거두지 못했어. 그 우편함에 이어지면 저절로 거둘게. 그때까지는 앱을 지우지 말아 줘.';
  function trouble(status) {
    if (status.left) return [el('div', { className: 'pr-alert', role: 'alert' }, el('b', { text: '두고 온 자료가 있어' }), el('p', { text: LEFT })), trouble({ ...status, left: 0 })];
    if (status.stranded) {
      return [el('div', { className: 'pr-alert' }, el('b', { text: '전에 쓰던 서버에 내 자료가 남아 있어' }), el('p', { text: '저장 서버가 바뀌어서 이제 내가 거둘 수 없어. 지우고 싶으면 전에 쓰던 서버를 맡은 사람에게 말해 줘.' }),
        L.button('알겠어', async () => { await api().letGo(); await load(); })), trouble({ ...status, stranded: 0 })];
    }
    if (status.conflict) {
      return el('div', { className: 'pr-alert', role: 'alert' }, el('b', { text: '다른 PC에서도 이 번호로 동료 기능을 쓰고 있어' }), el('p', { text: '한 번호는 한 PC에서만 답할 수 있어. 이 PC에서 쓰려면 눌러 줘. 다른 PC는 저절로 멈춰.' }),
        L.button('이 PC에서 쓰기', async () => { told(await api().takeOver(), '이제 이 PC가 답할게!'); await load(true); }));
    }
    return status.error ? el('div', { className: 'pr-alert', role: 'alert' }, el('b', { text: '지금은 주고받을 수 없어' }), el('p', { text: `${status.error} 이어지면 밀린 것부터 주고받을게.` })) : null;
  }
  function draw() {
    const node = box();
    const { status, people = [], sent = [], got = [] } = S.data;
    if (!status.on) { L.fill(node, intro(status)); return; }
    const waiting = got.filter((g) => g.state === 'waiting');
    const at = (name) => node.querySelector(name)?.scrollTop || 0;
    const [top, side] = [at('.pr-main'), at('.pr-side')];
    const main = el('div', { className: 'pr-main' }, trouble(status),
      waiting.length ? el('section', { className: 'card pr-waiting' }, el('h2', { text: `너를 기다리는 질문 ${waiting.length}개` }), waiting.map(gotCard)) : null,
      askBox(people, status),
      el('section', { className: 'pr-list' }, el('h2', { className: 'part', text: '내가 물은 것' }), sent.length ? sent.map(sentCard) : help('아직 물어본 것이 없어. 물은 것과 답은 내 PC에만 30일 동안 남아.')));
    const aside = P.share.aside(S.data);
    L.fill(node, el('div', { className: 'pr-cols' }, main, aside));
    main.scrollTop = top; aside.scrollTop = side;
    if (!S.goal) return;
    const card = S.goal.id ? node.querySelector(`[data-id="${CSS.escape(S.goal.id)}"]`) : null;
    S.goal = null;
    if (!card) return;
    if (card.tagName === 'DETAILS') card.open = true;
    card.scrollIntoView({ block: 'center' }); card.classList.add('is-here');
  }
  async function load(fresh = false) {
    const r = await api().all({ fresh });
    if (!r.ok) { L.fill(box(), L.empty('error', '동료 화면을 못 열었어', L.failed(r), L.button('다시 해 보기', () => load(true), { cls: 'btn' }))); return; }
    S.data = r;
    badge(r.status);
    draw();
  }
  function badge(status) { // 탭 이름 옆에 나를 기다리는 것의 수
    const n = (status?.waiting || 0) + (status?.fresh || 0);
    document.getElementById('tab-peers').replaceChildren('동료', ...(n ? [el('span', { className: 'tab-count', text: String(n), 'aria-label': `새 소식 ${n}개` })] : []));
  }
  // 다른 PC에서 온 소식 때문에 적던 글이나 열어 둔 창이 바뀌지 않게, 쓰는 중이면 조금 뒤에 다시 본다.
  const busy = () => { const a = document.activeElement; return Boolean(document.querySelector('.sheet-cover, .pop-menu') || (a?.tagName === 'TEXTAREA' && box().contains(a) && a.value)); };
  function changed() {
    clearTimeout(S.timer);
    S.timer = setTimeout(async () => {
      if (document.getElementById('view-peers').hidden) { badge(await api().status()); return; }
      if (busy()) { S.timer = setTimeout(changed, 1500); return; }
      await load();
    }, 120);
  }
  L.peers = {
    async show() { await load(); if (S.data?.status.on) await load(true); }, // 있는 것부터 보여 주고 새로 받아 온다. 방금 켠 동료도 바로 보인다
    go(at) { S.goal = at || null; }
  };
  root.cemong.on('data:changed', (p) => { if (p && ['peers', 'all'].includes(p.kind)) changed(); });
  void Promise.resolve(api().status()).then(badge).catch(() => {});
})(window);
