/* 동료 탭의 대화방: 묻는 말과 답이 말풍선으로 오간다. 아래 적는 칸은 묻기와 답하기를 함께 맡는다(peers-write.js).
   소식이 오면 말풍선만 다시 그리고 적던 글은 건드리지 않는다. 상대가 켜져 있는지, 읽었는지는 알 수도 보여 주지도 않는다 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const R = root.CEmongRooms;
  const P = root.CEmongPeers;
  const { S, help, told } = P;
  const PAGE = 40; // 한 번에 보이는 말의 수. 더 앞은 눌러서 편다

  const STATE = {
    queued: ['보내는 중', '우편함에 이어지면 바로 보내.'], sent: ['답 기다리는 중', 'PC가 꺼져 있거나 절전 중이면 켜질 때 답이 와.'],
    passed: ['본인에게 전했어', '본인이 보고 답하면 알려 줄게.'], full: ['자리 기다리는 중', '그 동료의 우편함이 가득 찼어. 자리가 나면 저절로 보낼게.'],
    limit: ['오늘은 여기까지', '그 CE몽이 하루에 받을 수 있는 질문 수를 넘었어. 내일 다시 물어봐 줘.'], late: ['못 전했어', '2주 동안 읽지 않아서 거뒀어.'],
    gone: ['못 보냈어', '동료 기능을 끈 것 같아.'], changed: ['멈췄어', '확인 번호가 바뀌어서 보내지 않았어.']
  };
  const BY = { person: '본인이 직접 답했어', auto: '허락해 둔 자료에서 찾았어', shelf: '꺼져 있을 때 보라고 맡겨 둔 자료에서 찾았어' };
  let now = null; // 지금 그려 둔 방 { id, body, head, pins, write, size, news, open }

  const two = (n) => String(n).padStart(2, '0');
  const clock = (iso) => { const d = new Date(iso); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
  const cut = (v, n = 60) => { const s = [...String(v).replace(/\s+/g, ' ')]; return s.length > n ? `${s.slice(0, n).join('')}…` : s.join(''); };

  // ── 말풍선 ──
  function itemBox(i, key, wide) { // wide: 처음부터 펴 둘지. 사람이 펴거나 접은 것은 그대로 둔다
    const node = el('details', { className: 'pr-item', open: now.open.get(key) ?? wide }, el('summary', null, icon('file', 14), el('span', null, L.masked(i.title)), el('span', { className: 'pr-day', text: i.day ? L.monthDay(i.day) : '' })), el('p', null, L.masked(i.text)));
    node.addEventListener('toggle', () => { now.open.set(key, node.open); });
    return node;
  }
  // mine: 오른쪽(내 말)   who: 왼쪽에서 말한 사람   foot: 말풍선 밑의 작은 글   act: 말풍선 옆 단추
  function bubble(e, { mine = false, who = null, soft = false, foot = [], act = null, under = null }, ...inside) {
    return el('div', { className: `pk-msg ${mine ? 'is-mine' : 'is-theirs'}${soft ? ' is-soft' : ''}${now.news.has(e.id) && !mine ? ' is-new' : ''}`, dataset: { id: e.id, kind: e.kind } },
      mine ? null : P.face(who), el('div', { className: 'pk-msg-main' }, mine || !who.name ? null : el('span', { className: 'pk-who', text: who.name }),
        el('div', { className: 'pk-bubble' }, e.quote ? el('p', { className: 'pk-quote', text: cut(e.rec ? e.rec.q : e.g.q) }) : null, inside.flat()),
        el('div', { className: 'pk-foot' }, act, ...foot.filter(Boolean).map((text) => el('span', { text })), el('span', { text: clock(e.at) })), under));
  }
  const said = (text) => (text ? el('p', { className: 'pr-said' }, L.masked(text)) : null);

  function askMsg(e, room, last) {
    const { rec, t } = e;
    const got = rec.to.filter(R.answered);
    const [name, why] = (t && !R.answered(t) && STATE[t.state]) || [];
    const again = t && !rec.direct && t.by !== 'person' && R.answered(t) && room.person && !room.person.changed;
    const more = L.button('', (ev, b) => L.menu(b, [
      again ? { label: '본인에게도 물어보기', run: () => P.write.ask(rec.q, true) } : null,
      got.length ? { label: 'AI로 정리해 줘', name: 'sparkles', run: () => digest(rec.id) } : null,
      { label: '한 번 더 물어보기', run: () => P.write.ask(rec.q, rec.direct) },
      { label: '지우기', name: 'trash', danger: true, run: async () => { told(await P.api().forget(rec.id), '지웠어.'); await P.reload(); } }]), { cls: 'btn btn-ghost btn-icon pk-more', name: 'more', title: '이 질문으로 할 일' });
    return [bubble(e, { mine: true, act: more, foot: [rec.direct ? '본인에게' : '', rec.wide ? `${rec.to.length}명에게 · 답 ${got.length}개` : name] }, said(rec.q)),
      last && why ? el('p', { className: 'pk-sys', text: why }) : null, last && rec.wide && !got.length ? el('p', { className: 'pk-sys', text: '아직 답한 사람이 없어. 알려 줘도 된다고 해 둔 자료가 있는 사람만 답해.' }) : null];
  }
  async function digest(id) { const r = await P.api().digest(id); if (!r.ok) L.toast(L.failed(r), 'error'); }
  const theirs = (e, room, id, alias) => { const p = P.personOf(id); return { id, alias: p?.alias || alias, look: p?.look, name: room.all ? (p ? P.nameOf(p) : alias) : '' }; };
  function answerMsg(e, room, last) {
    const { rec, t } = e;
    const items = t.items || [];
    const long = items.length > 0 || rec.to.filter(R.answered).length > 1; // 한마디뿐이면 정리할 것이 없다
    const tips = last ? el('div', { className: 'pk-tips' }, !rec.wide && !rec.direct && t.by !== 'person' && room.person && !room.person.changed ? L.button('본인에게도 물어보기', () => P.write.ask(rec.q, true), { cls: 'pk-tip' }) : null,
      long ? L.button('AI로 정리해 줘', () => digest(rec.id), { cls: 'pk-tip', name: 'sparkles' }) : null) : null;
    return [bubble(e, { who: theirs(e, room, t.peer, t.alias), foot: [BY[t.by] || ''], under: tips }, said(t.said), items.map((i, n) => itemBox(i, `${e.id}:${t.peer}:${n}`, items.length === 1))),
      last && t.state === 'passed' ? el('p', { className: 'pk-sys', text: '더 자세한 것은 본인에게도 전해 뒀어.' }) : null];
  }
  const noMsg = (e, room) => [bubble(e, { who: theirs(e, room, e.t.peer, e.t.alias), soft: true }, el('p', { className: 'pr-said', text: '지금은 알려 주기 어려워.' }))];
  function askedMsg(e, room) {
    const { g } = e;
    const wait = g.state === 'waiting';
    const acts = wait ? el('div', { className: 'pk-tips' }, L.button('답하기', () => P.write.reply(g), { cls: 'btn btn-primary btn-sm' }),
      L.button('알려 주기 어려워', async () => { if (told(await P.api().decline(g.id), '어렵다고 전해 둘게.')) P.write.done(g.id); await P.reload(); }, { cls: 'btn btn-sm' })) : null;
    return [bubble(e, { who: theirs(e, room, g.peer, g.alias), foot: [g.direct ? '직접 답해 달래' : g.wide ? '모두에게 물었어' : ''], under: acts }, said(g.q))];
  }
  function repliedMsg(e) {
    const { g } = e;
    const no = g.state === 'declined';
    const own = no || g.by === 'person';
    return [bubble(e, { mine: true, soft: !own, foot: [own ? '' : 'CE몽이 대신 답했어', g.sending ? '아직 못 전했어. 이어지면 전할게' : ''] },
      no ? el('p', { className: 'pr-said', text: '알려 주기 어렵다고 했어.' }) : said(g.said), no ? null : (g.gave || []).map((title) => el('p', { className: 'pk-gave' }, icon('file', 13), el('span', null, L.masked(title)))))];
  }
  const DRAW = { ask: askMsg, answer: answerMsg, no: noMsg, asked: askedMsg, replied: repliedMsg };

  // ── 방 ──
  function make(room) {
    const [head, pins, body] = [el('header', { className: 'pk-head' }), el('div', { className: 'pk-pins' }), el('div', { className: 'pk-talk', role: 'log', 'aria-label': '나눈 이야기', tabindex: '0' })];
    now = { id: room.id, head, pins, body, size: PAGE, news: new Set(), open: new Map(), pinned: true };
    now.write = P.write.make(room.id);
    if (root.ResizeObserver) { // 적는 칸이 커져 자리가 줄어도, 맨 아래를 보고 있었으면 계속 맨 아래를 보인다
      let low = true;
      body.addEventListener('scroll', () => { low = body.scrollHeight - body.scrollTop - body.clientHeight < 60; });
      new root.ResizeObserver(() => { if (low) body.scrollTop = body.scrollHeight; }).observe(body);
    }
    return el('div', { className: 'pk-room' }, head, pins, body, now.write);
  }
  // 열쇠가 바뀐 사람. 새 PC로 옮긴 것인지 본인에게 확인한 뒤에만 다시 잇는다.
  function changedBox(p) {
    return el('div', { className: 'pr-alert', role: 'alert' }, el('b', { text: `${p.alias}의 확인 번호가 바뀌었어` }),
      el('p', { text: `PC를 바꾸거나 CE몽을 새로 깔았을 때 그래. 다른 사람이 별명을 흉내 낸 것일 수도 있으니, 전화나 메신저로 "확인 번호가 ${p.newNumber} 맞아?" 하고 물어봐 줘.` }),
      L.button('본인이 맞대', async () => { if (told(await P.api().accept(p.id, p.newNumber), '다시 이어졌어!')) await P.reload(true); else await P.reload(); }, { cls: 'btn btn-sm' }));
  }
  const pinRow = (n) => el('p', null, el('b', { text: n.title }), n.day ? el('span', { className: 'pr-day', text: L.monthDay(n.day) }) : null, el('span', { className: 'pk-pin-text', text: n.text }));
  function pinBox(notes) { // 그 사람이 미리 알려 둔 것. 많으면 하나만 보이고 나머지는 편다
    const box = el('details', { className: 'pk-pin', open: now.pinned }, el('summary', null, icon('bell', 14), el('span', { text: `${notes[0].title}${notes.length > 1 ? ` 외 ${notes.length - 1}개` : ''}` }), icon('down', 14)), notes.map(pinRow));
    box.addEventListener('toggle', () => { now.pinned = box.open; });
    return box;
  }
  function header(room) {
    const p = room.person;
    const info = p && !room.all ? L.button('', (e, b) => L.menu(b, [
      { label: '확인 번호 보기', name: 'lock', run: () => { L.sheet({ title: `${p.alias}의 확인 번호`, body: el('div', { className: 'pr-form' }, el('p', { className: 'pk-number', text: p.number }), help('중요한 자료를 알려 주기 전에, 본인에게 전화나 메신저로 이 번호가 맞는지 한 번 물어봐 줘.')) }); } },
      { label: '이 동료에게 알려 줄 주제 열기', name: 'plus', run: () => P.me.openTopic(p.id) }]), { cls: 'btn btn-ghost btn-icon', name: 'more', title: '이 동료' }) : null;
    return [P.face({ ...(p || room), all: room.all }), el('div', { className: 'pk-head-main' }, el('h2', { text: p ? P.nameOf(p) : room.alias }),
      el('p', { text: room.all ? `동료 ${S.data.people.filter((x) => !x.changed).length}명 가운데 아는 CE몽만 답해` : p ? R.lineOf({ ...p, notes: [] }) || '허락해 둔 자료에 있으면 바로, 없으면 본인에게 전해서 답이 와' : '지금은 목록에 없는 동료야' })), info];
  }
  function talk(room) {
    const list = room.events.slice(-now.size);
    const out = [];
    if (room.events.length > list.length) out.push(L.button(`앞의 이야기 ${room.events.length - list.length}개 더 보기`, () => { now.size += PAGE; paint(null, P.roomOf(room.id)); }, { cls: 'btn btn-sm pk-older' }));
    let day = '';
    list.forEach((e, i) => {
      const d = L.keyOf(new Date(e.at));
      if (d !== day) { day = d; out.push(el('p', { className: 'pk-date' }, el('span', { text: L.dayLabel(d) }))); }
      out.push(...DRAW[e.kind](e, room, i === list.length - 1).filter(Boolean));
    });
    if (!list.length && (room.all || (room.person && !room.person.changed))) out.push(el('p', { className: 'pk-sys', text: room.all ? '누가 아는지 모를 때 여기서 물어봐. 알려 줘도 된다고 해 둔 사람의 CE몽만 답하고, 모르는 사람에게는 알림이 가지 않아.' : '아래에 물어볼 말을 적어 줘. 과제나 제품 이름을 함께 적으면 잘 찾아.' }));
    return out;
  }
  function paint(view, room) {
    const fresh = !now || now.id !== room.id;
    if (fresh && view) { const node = make(room); L.fill(view, node); } else if (view && !view.contains(now.body)) L.fill(view, now.body.parentNode);
    look(room);
    const low = now.body.scrollHeight - now.body.scrollTop - now.body.clientHeight < 60; // 맨 아래를 보고 있었으면 새 말을 따라 내려간다
    const top = now.body.scrollTop;
    now.head.replaceChildren(...header(room).filter(Boolean));
    now.pins.replaceChildren(...[room.person?.changed ? changedBox(room.person) : room.person?.notes?.length ? pinBox(room.person.notes) : null].filter(Boolean));
    now.body.replaceChildren(...talk(room));
    P.write.paint(room);
    const goal = S.goal;
    S.goal = null;
    if (goal) {
      if (!now.body.querySelector(`[data-id="${CSS.escape(goal.id)}"]`) && now.size < room.events.length) { now.size = room.events.length; now.body.replaceChildren(...talk(room)); }
      if (goal.reply) { const g = S.data.got.find((x) => x.id === goal.id); if (g?.state === 'waiting') P.write.reply(g); }
      const spots = [...now.body.querySelectorAll(`[data-id="${CSS.escape(goal.id)}"]`)];
      for (const s of spots) s.classList.add('is-here');
      if (spots.length) { spots.at(-1).scrollIntoView({ block: 'center' }); return; }
    }
    now.body.scrollTop = fresh || low ? now.body.scrollHeight : top;
  }
  // 이 방의 새 답을 본 것으로 적는다. 창을 보고 있을 때만
  function look(room = now && P.roomOf(now.id)) {
    if (!room || !document.hasFocus()) return;
    for (const id of new Set(room.events.filter((e) => e.rec?.fresh).map((e) => e.id))) { now.news.add(id); S.data.sent.find((x) => x.id === id).fresh = false; void P.api().seen(id); }
  }

  P.room = {
    paint, look, STATE,
    leave() { now = null; },
    draft: (at, text) => P.write.draft(at, text),
    focus: () => { if (now) P.write.focus(); }
  };
})(window);
