/* 대화방 아래의 적는 칸. 평소에는 묻고, "답하기"를 누르면 그 질문에 답한다.
   답할 때는 실제로 나갈 글을 먼저 보여 주고, 보여 준 그대로일 때만 보낸다. 적던 글은 방마다 따로 기억한다(이 창을 닫을 때까지만) */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const R = root.CEmongRooms;
  const P = root.CEmongPeers;
  const { S } = P;
  const drafts = new Map(); // 방 → 적던 질문, 're:질문' → 적던 답
  const directs = new Set(); // "본인이 직접 답해 줘"를 켜 둔 방
  const aside = new Map(); // 방 → 치워 둔 질문들 { text, direct }. 새 글을 적는 사이에 못 보냈다고 돌아왔거나, 지난 질문을 다시 올리느라 비켜 준 것
  let W = null; // 지금 방의 적는 칸 { room, node, input, go, g, picks, ready, … }

  const keyOf = () => (W.g ? `re:${W.g.id}` : W.room);
  const word = (text) => { W.go.lastChild.textContent = text; };
  function grow() { W.input.style.height = 'auto'; W.input.style.height = `${Math.min(160, W.input.scrollHeight + 2)}px`; }
  function setText(text) { W.input.value = text; grow(); }

  function make(room) {
    const input = el('textarea', { className: 'input pk-input', rows: '1' });
    const go = L.button('물어보기', () => (W.g ? sendReply() : sendAsk()), { cls: 'btn btn-primary pk-send', name: 'send' });
    const direct = el('input', { type: 'checkbox', checked: directs.has(room) });
    const only = el('label', { className: 'check pk-only' }, direct, el('span', { text: '본인이 직접 답해 줘' }));
    const [top, tools, stop] = [el('div', { className: 'pk-write-top' }), el('div', { className: 'pk-write-tools' }, only), el('p', { className: 'pk-stop hidden' })];
    const line = el('div', { className: 'pk-write-line' }, input, go);
    const node = el('footer', { className: 'pk-write' }, top, line, tools, stop);
    W = { room, node, top, tools, line, stop, input, go, direct, only, g: null, picks: [], ready: '' };
    direct.addEventListener('change', () => { if (direct.checked) directs.add(room); else directs.delete(room); });
    input.addEventListener('input', () => { drafts.set(keyOf(), input.value); undo(); grow(); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) go.click(); }
      if (e.key === 'Escape' && W.g) { e.stopPropagation(); toAsk(); }
    });
    toAsk();
    return node;
  }
  function paint(room) { // 상태만 맞춘다. 적던 글은 그대로 둔다
    const p = room.person;
    if (W.g && !S.data.got.some((g) => g.id === W.g.id && g.state === 'waiting')) toAsk(); // 다른 곳에서 이미 답했다
    const why = S.data.status.conflict ? '어느 PC에서 쓸지 위에서 먼저 골라 줘.' : room.all ? '' : !p ? '지금은 물어볼 수 없어. 동료 기능을 껐거나 다른 팀으로 옮겼을 수 있어.' : p.changed ? '확인 번호를 본인에게 확인하면 다시 물어볼 수 있어.' : '';
    W.stop.textContent = why;
    W.stop.classList.toggle('hidden', !why || Boolean(W.g));
    W.line.classList.toggle('hidden', Boolean(why) && !W.g);
    W.tools.classList.toggle('hidden', Boolean(why || W.g || room.all));
    W.top.classList.toggle('hidden', Boolean(why) && !W.g);
    if (!W.g) W.input.placeholder = room.all ? '모두에게 물어볼 말. 예: 알파 과제 수율 아는 사람?' : `${room.alias}에게 물어볼 말`;
  }
  function toAsk() {
    Object.assign(W, { g: null, picks: [], ready: '', turn: (W.turn || 0) + 1 }); // turn: 늦게 온 답하기 준비가 지금 적는 칸을 바꾸지 않게
    W.input.readOnly = false; // 답을 보내는 중에 그만두었어도 다음 질문은 바로 적을 수 있다
    leftover();
    W.node.classList.remove('is-reply');
    W.input.maxLength = 800;
    W.input.setAttribute('aria-label', '물어볼 말');
    word('물어보기');
    setText(drafts.get(keyOf()) || '');
    paint(P.roomOf(W.room));
  }

  const keep = (room, item, first) => aside.set(room, first ? [item, ...(aside.get(room) || [])] : [...(aside.get(room) || []), item]);
  // 치워 둔 질문은 적는 칸 위에 하나씩 보인다. 누르면 지금 적던 글과 자리를 바꾼다.
  function leftover() {
    const list = aside.get(W.room) || [];
    const last = list.at(-1);
    const drop = () => { list.pop(); if (!list.length) aside.delete(W.room); };
    W.top.replaceChildren(...(last ? [el('div', { className: 'pk-re' }, icon('pencil', 14), el('span', { text: `${last.failed ? '못 보낸' : '적던'} 질문${list.length > 1 ? ` 외 ${list.length - 1}개` : ''}: ${last.text}` }),
      L.button('다시 적기', () => { drop(); P.write.ask(last.text, last.direct); }, { cls: 'btn btn-sm' }), L.button('', () => { drop(); leftover(); W.input.focus(); }, { cls: 'btn btn-ghost btn-icon', name: 'close', title: '이 질문 지우기' }))] : []));
  }

  async function sendAsk() {
    const room = W.room;
    const text = W.input.value;
    if (!text.trim()) { L.toast('무엇을 물어볼지 적어 줘.', 'warn'); W.input.focus(); return; }
    const direct = room !== R.ALL && W.direct.checked;
    drafts.delete(room); directs.delete(room);
    setText(''); W.direct.checked = false; W.input.focus(); // 바로 비워서 다음 질문을 이어 적을 수 있게 한다
    const r = await P.api().ask({ place: S.data.status.place, to: room === R.ALL ? 'all' : [room], text, direct });
    if (!r.ok) {
      L.toast(L.failed(r), 'error');
      if (!(drafts.get(room) || '').trim()) { // 못 보냈으면 적은 글을 돌려준다
        drafts.set(room, text); if (direct) directs.add(room);
        if (W.room === room && !W.g) { setText(text); W.direct.checked = direct; }
      } else { // 그 사이에 새로 적었으면 새 글은 두고 위에 따로 남긴다
        keep(room, { text, direct, failed: true });
        if (W.room === room && !W.g) leftover();
      }
      if (r.changed || r.missing || r.moved) await P.reload(); // 목록이 옛것이었다
      return;
    }
    const hidden = (r.hits || []).reduce((n, h) => n + h.count, 0);
    const stuck = r.item.to.length === 1 && ['gone', 'full', 'changed'].includes(r.item.to[0].state) ? P.room.STATE[r.item.to[0].state] : null;
    L.act('working', 3000);
    const say = r.waiting ? '우편함이 끊겨 있어. 이어지면 바로 보낼게.' : stuck ? `${stuck[0]}. ${stuck[1]}` : hidden ? `개인정보 ${hidden}곳은 빼고 보냈어.` : '';
    if (say) L.toast(say, r.waiting || stuck ? 'warn' : undefined); // 잘 갔으면 말풍선이 보이므로 따로 말하지 않는다
    await P.reload();
  }

  // ── 답하기 ──
  async function reply(g) {
    if (W.g?.id === g.id) { W.input.focus(); return; }
    const at = W;
    const turn = W.turn += 1;
    const r = await P.api().suggest(g.id);
    if (W !== at || W.turn !== turn) return; // 그 사이에 다른 방으로 갔거나 다른 질문에 답하기를 눌렀다
    if (!r.ok) { L.toast(L.failed(r), 'error'); await P.reload(); return; }
    if (!S.data.got.some((x) => x.id === g.id && x.state === 'waiting')) return; // 이미 답한 질문
    W.g = g;
    W.input.readOnly = false; // 앞 질문의 답을 보내는 중이었어도 이 답은 바로 적을 수 있다
    W.ready = '';
    W.picks = r.items.map((i) => ({ id: i.id, title: i.title, day: i.day, check: el('input', { type: 'checkbox', checked: (r.hints || []).includes(i.id), onChange: undo }) }));
    W.peek = el('div', { className: 'pr-peek hidden', 'aria-live': 'polite' });
    W.keep = el('input', { type: 'checkbox' });
    W.top.replaceChildren(el('div', { className: 'pk-re' }, icon('back', 14), el('span', { text: g.q }), L.button('', toAsk, { cls: 'btn btn-ghost btn-icon', name: 'close', title: '답하기 그만두기' })),
      ...(W.picks.length ? [el('div', { className: 'pk-picks' }, el('span', { className: 'field-label', text: '함께 보낼 자료' }),
        W.picks.map((p) => el('label', { className: 'check pr-pick' }, p.check, el('span', { text: p.title }), el('span', { className: 'pr-day', text: p.day ? L.monthDay(p.day) : '' }))),
        el('label', { className: 'check pk-keep' }, W.keep, el('span', { text: '다음에도 이 사람이 물으면 고른 자료로 바로 답해 줘' })))] : []), W.peek);
    W.node.classList.add('is-reply');
    W.input.maxLength = 3000;
    W.input.placeholder = W.picks.length ? '한마디 적어 줘. 자료만 골라서 보내도 돼' : '한마디 적어 줘';
    W.input.setAttribute('aria-label', '내 답');
    word('보낼 글 보기');
    setText(drafts.get(keyOf()) || '');
    paint(P.roomOf(W.room));
    W.input.focus();
  }
  function look(p, v) { // 실제로 나갈 글을 보여 준다. 이 글의 표시(mark)를 함께 보내, 그 사이에 자료가 바뀌었으면 메인이 보내지 않는다
    W.ready = JSON.stringify(v);
    W.mark = p.mark;
    W.peek.classList.remove('hidden');
    W.peek.replaceChildren(el('b', { text: `${W.g.alias}에게 이렇게 보여` }), ...(p.said ? [el('p', null, L.masked(p.said))] : []), ...p.items.map((i) => el('div', { className: 'pr-peek-item' }, el('b', null, L.masked(i.title)), el('p', null, L.masked(i.text)))));
    word('이대로 보내기');
  }
  function undo() { if (!W.g || !W.ready) return; W.ready = ''; word('보낼 글 보기'); W.peek.classList.add('hidden'); }
  const lock = (at, on) => { at.input.readOnly = on; for (const p of at.picks) p.check.disabled = on; };
  async function sendReply() {
    const { g, picks } = W;
    const v = { id: g.id, said: W.input.value, feeds: picks.filter((p) => p.check.checked).map((p) => p.id).slice(0, 5) };
    if (W.ready !== JSON.stringify(v)) {
      const p = await P.api().answer({ ...v, peek: true });
      if (W?.g !== g) return;
      if (!p.ok) { L.toast(L.failed(p), 'error'); return; }
      look(p, v);
      return;
    }
    const at = W;
    lock(at, true); // 보내는 동안 고친 글은 나가지도 남지도 않는다
    const r = await P.api().answer({ ...v, seen: at.mark, keep: at.keep.checked }).finally(() => { if (at.g === g) lock(at, false); });
    if (!r.ok) { L.toast(L.failed(r), 'error'); if (W?.g === g) { if (r.changed) look(r, v); else undo(); } return; }
    done(g.id);
    L.act('success');
    if (r.waiting || r.shut) L.toast(r.waiting || `답은 보냈어. 그런데 다음에도 바로 답하게는 못 했어. ${r.shut}`, 'warn');
    await P.reload();
  }
  function done(id) { drafts.delete(`re:${id}`); if (W?.g?.id === id) { toAsk(); W.input.focus(); } }

  P.write = {
    make, paint, reply, done,
    ask(text, direct) { // 지난 질문을 적는 칸에 다시 올린다. 보내는 것은 사람이 누른다
      if (W.g) toAsk();
      if (W.input.value.trim() && W.input.value !== text) keep(W.room, { text: W.input.value, direct: W.direct.checked }, true); // 적던 질문을 덮지 않는다
      drafts.set(W.room, text); setText(text); leftover();
      W.direct.checked = direct && W.room !== R.ALL;
      if (W.direct.checked) directs.add(W.room); else directs.delete(W.room);
      W.input.focus();
    },
    draft(room, text) { drafts.set(room, text); if (W?.room === room && !W.g && W.node.parentNode) setText(text); },
    focus: () => { if (!W.line.classList.contains('hidden')) W.input.focus(); }
  };
})(window);
