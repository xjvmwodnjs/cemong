/* 동료 탭의 "내 프로필" 가운데 무엇까지 답해도 되는지: CE몽이 물어볼 자료, 자료 하나씩 열기, 말하지 않을 것, 그리고 누구에게까지인지 고르는 칸.
   실제로 지키는 곳은 메인의 peers/share.js와 allow.js다. 여기서는 고르게 하고, 나갈 모습을 먼저 보여 준다 */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;
  const P = root.CEmongPeers;
  const R = root.CEmongRooms;
  const { S, help } = P;
  const MANY = 12; // 고를 동료가 이보다 많으면 찾는 칸을 함께 보인다
  const day = (v) => el('span', { className: 'pr-day', text: v ? L.monthDay(v) : '' });
  const mark = (d) => (d.record ? el('span', { className: 'pk-tag', text: '과제 기록' }) : null);
  const done = async (r, text) => { L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error'); if (r.ok || r.part) await P.reload(); return r.ok; }; // part: 다는 못 했지만 바뀐 것이 있다
  const set = (id, state, more = {}) => P.api().paper({ place: S.data.status.place, id, state, ...more }); // 열 때(yes)는 본 글의 표시(seen)를 함께 보낸다
  const home = () => { const h = S.data.team?.home; return h && h.kind !== '팀' ? h : null; };
  const unitName = (id) => S.data.team?.units.find((u) => u.id === id)?.name || '지금은 없는 조직';
  // 누구에게 열려 있는지 한 줄로
  function whoText(a) {
    if (a.all) return '모두에게';
    return [a.unit ? `${unitName(a.unit)} 사람에게` : '', (a.to || []).map((id) => P.personOf(id)?.alias || '지금은 안 보이는 사람').join(', ')].filter(Boolean).join(', ');
  }

  const unitOnly = (a) => Boolean(a.unit) && !a.all && !a.to?.length;
  // 꺼져 있을 때도 답하는지. 실제로 그렇게 되는 것만 말한다
  function awayText(a) {
    if (!a.away || unitOnly(a)) return '';
    return S.data.status.reply === 'ask' ? ' · 먼저 묻기로 해 둬서 꺼져 있을 땐 안 답해' : a.unit ? ' · 고른 사람에게는 꺼져 있어도 답해' : ' · 꺼져 있어도 답해';
  }

  // ── 누구에게: 우리 조직 / 고른 사람 / 모두 ──
  // now: 지금 값 { all, to, unit }. 처음 여는 것이면 비워 두어 스스로 고르게 한다   only: 이 동료를 골라 둔 채로 연다   onWay: 고른 쪽이 바뀔 때 부른다
  function who(now, only = '', onWay = () => {}) {
    const people = S.data.people;
    const both = Boolean(now?.unit && now.to?.length); // 조직과 그 밖의 사람에게 함께 열려 있는 것. 고칠 때 어느 쪽도 잃지 않게 한다
    const units = (S.data.team?.units || []).filter((u) => u.id === now?.unit || (u.kind !== '팀' && !u.other));
    if (now?.unit && !units.some((u) => u.id === now.unit)) units.unshift({ id: now.unit, name: unitName(now.unit) }); // 이제 고를 수 없는 조직이어도 말없이 다른 조직으로 바꾸지 않는다
    const chosen = new Set(now?.to || (only ? [only] : []));
    let way = now ? (now.all ? 'all' : now.unit ? 'unit' : 'to') : only ? 'to' : '';
    const names = el('div', { className: 'pr-names' });
    const where = units.length ? L.pick(Object.fromEntries(units.map((u) => [u.id, `${u.name} 사람`])), now?.unit || units[0].id, { 'aria-label': '조직' }) : null;
    const unitBox = where ? el('div', { className: 'pr-names' }, where) : null;
    const slot = el('div', null, names);
    const paint = () => {
      const withUnit = both && way === 'unit';
      (withUnit ? unitBox : slot).append(names);
      slot.classList.toggle('hidden', way !== 'to');
      unitBox?.classList.toggle('hidden', way !== 'unit');
      onWay(way, both && chosen.size > 0);
    };
    const radio = (value, text) => { const c = el('input', { type: 'radio', name: 'pr-who', checked: way === value }); c.addEventListener('change', () => { way = value; paint(); }); return el('label', { className: 'check' }, c, el('span', { text })); };
    const list = el('div', { className: 'pr-name-list' });
    const find = people.length > MANY ? el('input', { type: 'search', className: 'input', placeholder: '별명이나 맡은 일로 찾기', 'aria-label': '알려 줄 동료 찾기' }) : null;
    const draw = () => { // 고른 사람이 늘 앞에 보인다
      const shown = [...people].sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id))).filter((p) => !find?.value.trim() || R.findPeople([p], find.value).length);
      list.replaceChildren(...(shown.length ? shown.map((p) => {
        const c = el('input', { type: 'checkbox', checked: chosen.has(p.id) });
        c.addEventListener('change', () => { if (c.checked) chosen.add(p.id); else chosen.delete(p.id); onWay(way, both && chosen.size > 0); });
        return el('label', { className: 'check' }, c, el('span', { text: P.nameOf(p) }));
      }) : [help(people.length ? '맞는 동료가 없어.' : '아직 동료 기능을 켠 사람이 없어.')]));
    };
    find?.addEventListener('input', draw);
    draw();
    names.append(...[find, list].filter(Boolean));
    paint();
    return {
      node: el('div', { className: 'field' }, el('span', { className: 'field-label', text: '누구에게' }),
        el('div', { className: 'pr-who' }, where ? radio('unit', both ? '조직 사람과, 따로 고른 사람에게' : '우리 조직 사람에게만') : null, unitBox, radio('to', '고른 사람에게만'), slot, radio('all', '동료 기능을 켠 모두에게'))),
      value: () => (way === 'all' ? { all: true, to: [], unit: '' } : way === 'unit' ? { all: false, to: both ? [...chosen] : [], unit: where.value } : way === 'to' && chosen.size ? { all: false, to: [...chosen], unit: '' } : null)
    };
  }
  function awayBox(on) {
    const asking = S.data.status.reply === 'ask';
    const input = el('input', { type: 'checkbox', checked: on === true });
    const why = el('small');
    const way = (now, both) => { // 누구에게인지에 따라 할 수 있는 것이 다르다
      input.disabled = now === 'unit' && !both;
      why.textContent = input.disabled ? '조직에게 연 것은 내 PC가 켜져 있을 때만 답해. 조직에서 빠진 사람이 맡겨 둔 것을 계속 읽지 못하게 하려는 거야.'
        : asking ? '지금은 "매번 나에게 먼저 묻기"로 해 둬서 쓰이지 않아. 답하는 방법을 바꾸면 그때부터 맡겨 둬.'
          : `이 자료를 잠가서 우편함에 맡겨 둬. ${now === 'unit' ? '따로 고른 사람의 CE몽만 열 수 있고, 조직 사람에게는 내 PC가 켜져 있을 때만 답해.' : now === 'all' ? '동료 기능을 켠 사람의 CE몽만 열 수 있어.' : '고른 사람의 CE몽만 열 수 있어.'} 꺼져 있는 동안 누가 읽었는지는 알 수 없어.`;
    };
    way('', false);
    return { way, on: () => input.checked && !input.disabled, node: el('label', { className: 'check pr-away' }, input, el('span', null, el('b', { text: '내 PC가 꺼져 있어도 답하기' }), why)) };
  }

  // ── 자료 하나 ──
  async function paperForm(d, back) { // d: { id, title, day, record } 또는 이미 연 것
    const place = S.data.status.place;
    const r = await P.api().peek({ place, id: d.id });
    if (!r.ok) { L.toast(L.failed(r), 'error'); return; }
    const away = awayBox(d.away);
    const to = who(d.state === 'yes' ? d : null, '', away.way);
    const save = L.button('보여도 돼', async () => {
      const a = to.value();
      if (!a) { L.toast('누구에게 알려 줄지 골라 줘.', 'warn'); return; }
      const r2 = await P.api().paper({ place, id: d.id, state: 'yes', ...a, away: away.on(), seen: r.item.mark });
      if (await done(r2, '알겠어! 동료가 물으면 이걸로 답할게.')) { s.close(); back?.close(); } else if (r2.changed) { s.close(); void paperForm({ ...d, state: 'yes', ...a, away: away.on() }, back); } // 바뀐 글을 보여 주고 다시 묻는다
    }, { cls: 'btn btn-primary' });
    const note = `이름과 연락처는 빼고, 길면 물어본 것에 맞는 부분만 나가.${r.item.more ? ' 아주 긴 자료라 여기에는 앞부분만 있어. 뒤쪽도 물어본 것에 맞으면 나가.' : ''}`;
    const s = L.sheet({ title: r.item.title, wide: true, foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, el('div', { className: 'pr-peek' }, el('b', { text: '동료에게는 이렇게 보여' }), el('p', null, L.masked(r.item.text))), help(note), r.item.state === 'no' ? el('p', { className: 'pr-alert is-soft', text: '지금은 말하지 않기로 한 자료야. 여기서 열면 그것도 풀려.' }) : null, to.node, away.node) });
  }
  function pickPaper() {
    const place = S.data.status.place;
    const input = el('input', { type: 'search', className: 'input', placeholder: '제목이나 내용으로 찾기', 'aria-label': '자료 찾기', maxlength: '60', 'data-first': '' });
    const list = el('div', { className: 'pr-found is-tall' });
    let [timer, turn] = [0, 0];
    async function look() {
      const mine = turn += 1;
      const r = await P.api().look({ place, query: input.value });
      if (mine !== turn) return;
      if (!r.ok) { L.toast(L.failed(r), 'error'); return; }
      list.replaceChildren(...(r.items.length ? r.items.map((d) => el('button', { type: 'button', className: 'pr-choose', onClick: () => void paperForm(S.data.papers.find((x) => x.id === d.id && x.state === 'yes') || d, s) },
        el('span', { text: d.title }), mark(d), { yes: el('span', { className: 'pk-tag is-me', text: '열려 있어' }), stop: el('span', { className: 'pk-tag', text: '멈춰 있어' }), no: el('span', { className: 'pk-tag', text: '말하지 않기로 함' }) }[d.state], day(d.day))) : [help(input.value.trim() ? '맞는 자료가 없어.' : '아직 먹인 자료가 없어.')]));
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 200); });
    const s = L.sheet({ title: '보여도 되는 자료 고르기', wide: true, body: el('div', { className: 'pr-form' }, help('내가 먹인 자료와 내가 적은 과제 기록이야. 하나를 누르면 동료에게 어떻게 보일지 먼저 보여 줄게.'), input, list) });
    void look();
  }
  function paperRow(d) {
    const stop = d.changed ? '그 뒤에 글이 바뀌어서 멈췄어' : d.word ? `말하지 않을 낱말 '${d.word}'이 들어 있어서 멈췄어` : '';
    return el('div', { className: `pr-row${stop ? ' is-off' : ''}` }, el('div', null, el('b', { text: d.title }), mark(d), el('p', { text: stop || `${whoText(d)}${awayText(d)}` })),
      d.changed ? L.button('다시 보기', () => paperForm(d)) : null,
      L.button('', (e, b) => L.menu(b, [{ label: '누구에게 보일지 바꾸기', run: () => paperForm(d) }, { label: '이제 보여 주지 않기', name: 'trash', danger: true, run: async () => done(await set(d.id, 'no'), '닫았어. 연 주제에 들어도 이 자료로는 답하지 않아. "말하지 않을 것"에서 풀 수 있어.') }]), { cls: 'btn btn-ghost btn-icon', name: 'settings', title: `${d.title} 바꾸기` }));
  }

  // ── CE몽이 물어볼 것 ──
  function askRow(d) {
    const h = home();
    const yes = async (a, text) => { const r = await set(d.id, 'yes', { ...a, seen: d.mark }); if (await done(r, text)) L.act('success'); else if (r.changed) void paperForm(d); };
    return el('div', { className: 'pr-ask' }, el('button', { type: 'button', className: 'pr-ask-title', title: '동료에게 어떻게 보일지 보기', onClick: () => void paperForm(d) }, el('b', { text: d.title }), mark(d), day(d.day)),
      el('div', { className: 'pr-acts' }, L.button('모두에게 보여도 돼', () => yes({ all: true }, '고마워! 동료가 물으면 이걸로 답할게.'), { cls: 'btn btn-sm btn-primary' }),
        h ? L.button(`우리 ${h.kind}만`, () => yes({ unit: h.id }, `알겠어! ${h.name} 사람이 물을 때만 답할게.`)) : null,
        L.button('안 돼', async () => done(await set(d.id, 'no'), '알겠어. 이건 동료가 물어도 말하지 않을게.'))));
  }
  function askCard() {
    const list = S.data.papers.filter((d) => d.state === 'ask');
    return list.length ? el('section', { className: 'card pr-asks' }, el('div', { className: 'pr-head' }, el('h2', { text: '이거 다른 담당자들한테 보여도 될까?' })),
      help('팀 모두가 알아도 될 것 같은 자료야. 답해 주기 전에는 아무에게도 안 보여.'), list.slice(0, 10).map(askRow), list.length > 10 ? help(`이 밖에 ${list.length - 10}개가 더 있어.`) : null) : null;
  }

  // ── 말하지 않을 것 ──
  function hushForm() {
    const place = S.data.status.place;
    const input = el('input', { className: 'input', maxlength: '200', placeholder: '예: 감마 (쉼표로 여러 개)', 'data-first': '' });
    const save = L.button('말하지 않기', async () => {
      const r = await P.api().hush({ place, words: input.value });
      if (!(await done(r, r.ok && r.notes.length ? `적어 뒀어. 그런데 미리 알려 둘 것 "${r.notes[0]}"에도 그 낱말이 있어. 지울지 봐 줘.` : '알겠어. 이 낱말이 든 자료는 말하지 않을게.'))) { input.focus(); return; }
      s.close();
    }, { cls: 'btn btn-primary' });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save.click(); } });
    const s = L.sheet({ title: '말하지 않을 낱말 적기', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, L.field('과제나 제품 이름', input, '이 낱말이 든 자료는, 열어 둔 주제에 들어도 동료에게 보이지 않아. 내가 직접 골라 보내는 답은 그대로 나가.')) });
  }
  function quietCard() {
    const no = S.data.papers.filter((d) => d.state === 'no');
    const row = (title, more, label, run) => el('div', { className: 'pr-row' }, el('div', null, el('b', { text: title }), more), L.button(label, run, { cls: 'btn btn-ghost btn-sm' }));
    const words = S.data.hushed.map((h) => row(h.word, el('p', { text: '이 낱말이 든 자료 모두' }), '풀기', async () => done(await P.api().hush({ place: S.data.status.place, id: h.id }), `이제 '${h.word}'은(는) 연 주제에 들면 답해.`)));
    const papers = no.slice(0, 20).map((d) => row(d.title, mark(d), '풀기', async () => done(await set(d.id, ''), '풀었어. 연 주제에 들면 답해.')));
    const { lost } = S.data; // 자리가 거의 찼을 때만 온다
    const gone = lost ? row(`지운 자료 ${lost}개`, el('p', { text: '자료는 없고 표시만 남았어. 치우면 자리가 나.' }), '치우기', async () => done(await set('', 'tidy'), '치웠어.')) : null;
    return el('section', { className: 'card' }, el('div', { className: 'pr-head' }, el('h2', { text: '말하지 않을 것' }), L.button('적기', hushForm, { name: 'plus' })),
      words.length || papers.length || gone ? [gone, ...words, ...papers, no.length > 20 ? help(`이 밖에 자료 ${no.length - 20}개`) : null] : help('주제를 열어 두었어도 빼고 싶은 과제나 제품이 있으면 적어 둬.'));
  }

  P.allow = { who, whoText, awayText, awayBox, pickPaper, paperRow, askCard, quietCard, asks: () => (S.data.papers || []).filter((d) => d.state === 'ask').length };
})(window);
