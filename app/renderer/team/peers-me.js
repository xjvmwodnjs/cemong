/* 동료 탭의 내 프로필: 별명과 맡은 일, 알려 줘도 되는 주제, 미리 알려 둘 것, 대신 알려 준 기록, 우편함 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const P = root.CEmongPeers;
  const { S, help } = P;
  const R = root.CEmongRooms;
  const MANY = 12; // 고를 동료가 이보다 많으면 찾는 칸을 함께 보인다
  const done = async (r, text) => { L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error'); if (r.ok) await P.reload(); return r.ok; };
  const day = (v) => el('span', { className: 'pr-day', text: v ? L.monthDay(v) : '' });

  let place = ''; // 이 화면이 보여 주는 우편함. 열어 둔 창은 연 때의 것을 쥐고 있어, 그 사이에 바뀌면 저장되지 않는다
  function noteForm(note) {
    const here = place;
    const title = el('input', { className: 'input', maxlength: '60', placeholder: '예: 이번 주 휴가', value: note?.title || '', 'data-first': '' });
    const text = el('textarea', { className: 'input', rows: '4', maxlength: '600', placeholder: '예: 금요일까지 자리에 없어. 알파 과제는 품질 담당에게 물어봐 줘.' });
    text.value = note?.text || '';
    const save = L.button('알려 두기', async () => { if (await done(await P.api().putNote({ place: here, id: note?.id, title: title.value, text: text.value }), '알려 뒀어!')) s.close(); }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: note ? '알려 둔 것 고치기' : '미리 알려 둘 것 적기', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, L.field('제목', title), L.field('내용', text, '동료 기능을 켠 사람은 모두 볼 수 있어. 내 PC가 꺼져 있어도 보여.')) });
  }

  // 주제: 낱말을 적으면 → 나갈 수 있는 자료를 보여 주고 → 누구에게 → 꺼져 있을 때도
  const ASK = '낱말을 적으면 어떤 자료가 나갈 수 있는지 보여 줄게.';
  const split = (v) => v.split(/[,\n]/).map((w) => w.trim()).filter(Boolean).slice(0, 5).join(',');
  function topicForm(topic, people, only = '') { // only: 이 동료를 골라 둔 채로 연다
    const here = place;
    const words = el('input', { className: 'input', maxlength: '200', placeholder: '예: 알파 (쉼표로 여러 개)', value: topic?.words.join(', ') || '', 'data-first': '' });
    const hidden = new Set(topic?.hidden || []);
    const list = el('div', { className: 'pr-found' });
    const count = el('p', { className: 'pr-help', 'aria-live': 'polite', text: ASK });
    let shown = null; // 자료 목록을 보여 준 낱말. 이것과 다르면 저장하지 않는다
    let since; // 그때 어디까지 보여 줬는지. 저장할 때 그대로 돌려준다
    async function look() {
      const asked = split(words.value);
      const r = await P.api().preview({ place: here, words: words.value, hidden: [...hidden] });
      if (r.moved) L.toast(L.failed(r), 'error');
      if (!r.ok || asked !== split(words.value)) return;
      shown = asked; since = r.since;
      const all = r.total + r.items.filter((i) => i.off).length;
      const paint = () => {
        const n = all - r.items.filter((i) => hidden.has(i.id)).length;
        count.textContent = !asked ? ASK : n ? `지금은 자료 ${n}개가 여기 들어가. 체크를 풀면 그 자료는 안 나가. ${r.more ? '너무 많아서 새것만 골랐어. 여기 없는 옛 자료는 안 나가. ' : ''}앞으로 먹이는 자료도 이 낱말이 들어 있으면 들어가.` : '지금은 맞는 자료가 없어. 앞으로 이 낱말이 든 자료를 먹이면 들어가.';
      };
      list.replaceChildren(...r.items.map((i) => {
        const c = el('input', { type: 'checkbox', checked: !hidden.has(i.id) });
        c.addEventListener('change', () => { if (c.checked) hidden.delete(i.id); else hidden.add(i.id); paint(); });
        return el('label', { className: 'check pr-pick' }, c, el('span', { text: i.title }), day(i.day));
      }));
      paint();
    }
    let timer = 0;
    words.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 250); });
    if (topic) void look();

    const chosen = new Set(topic?.to || (only ? [only] : []));
    let all = topic ? topic.all : only ? false : null; // 처음에는 비워 두어 스스로 고르게 한다
    const names = el('div', { className: 'pr-names' });
    const paintNames = () => names.classList.toggle('hidden', all !== false);
    const radio = (value, text) => { const c = el('input', { type: 'radio', name: 'pr-who', checked: all === value }); c.addEventListener('change', () => { all = value; paintNames(); }); return el('label', { className: 'check' }, c, el('span', { text })); };
    const nameList = el('div', { className: 'pr-name-list' });
    const find = people.length > MANY ? el('input', { type: 'search', className: 'input', placeholder: '별명이나 맡은 일로 찾기', 'aria-label': '알려 줄 동료 찾기' }) : null;
    const paintList = () => { // 고른 사람이 늘 앞에 보인다
      const shown = [...people].sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id))).filter((p) => !find?.value.trim() || R.findPeople([p], find.value).length);
      nameList.replaceChildren(...(shown.length ? shown.map((p) => {
        const c = el('input', { type: 'checkbox', checked: chosen.has(p.id) });
        c.addEventListener('change', () => { if (c.checked) chosen.add(p.id); else chosen.delete(p.id); });
        return el('label', { className: 'check' }, c, el('span', { text: P.nameOf(p) }));
      }) : [help(people.length ? '맞는 동료가 없어.' : '아직 동료 기능을 켠 사람이 없어.')]));
    };
    find?.addEventListener('input', paintList);
    paintList();
    names.append(...[find, nameList].filter(Boolean));
    paintNames();
    const away = el('input', { type: 'checkbox', checked: topic?.away === true });
    const save = L.button(topic ? '바꾸기' : '이 주제 열기', async () => {
      if (all === null) { L.toast('누구에게 알려 줄지 골라 줘.', 'warn'); return; }
      clearTimeout(timer);
      if (shown !== split(words.value)) { await look(); if (split(words.value)) { L.toast('이 낱말로 나갈 수 있는 자료를 먼저 확인해 줘.', 'warn'); return; } }
      if (await done(await P.api().putTopic({ place: here, since, id: topic?.id, words: words.value, all, to: [...chosen], away: away.checked, on: topic?.on !== false, hidden: [...hidden] }), asking ? '열었어! 답하기 전에 너에게 먼저 물어볼게.' : '이제 이 주제는 내가 대신 답할게!')) s.close();
    }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: topic ? '알려 줘도 되는 주제 고치기' : '알려 줘도 되는 주제 열기', wide: true, foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, el('div', null, L.field('과제나 제품 이름', words), count, list),
        el('div', { className: 'field' }, el('span', { className: 'field-label', text: '누구에게' }), el('div', { className: 'pr-who' }, radio(false, '고른 사람에게만'), names, radio(true, '동료 기능을 켠 모두에게'))),
        el('p', { className: 'pr-alert is-soft', text: '고객사 자료는 그 일을 함께 하는 사람에게만 열어 줘.' }),
        el('label', { className: 'check pr-away' }, away, el('span', null, el('b', { text: '내 PC가 꺼져 있어도 답하기' }),
          el('small', { text: asking ? '지금은 "매번 나에게 먼저 묻기"로 해 둬서 쓰이지 않아. 답하는 방법을 바꾸면 그때부터 맡겨 둬.' : '이 자료를 잠가서 우편함에 맡겨 둬. 고른 사람의 CE몽만 열 수 있어. 꺼져 있는 동안 누가 읽었는지는 알 수 없어.' })))) });
  }

  let asking = false; // 설정이 "매번 나에게 먼저 묻기"면 대신 답한다고 말하지 않는다
  const more = (title, items) => L.button('', (e, b) => L.menu(b, items), { cls: 'btn btn-ghost btn-icon', name: 'settings', title });
  function noteRow(n) {
    return el('div', { className: 'pr-row' }, el('div', null, el('b', { text: n.title }), el('p', { text: n.text })),
      more(`${n.title} 바꾸기`, [{ label: '고치기', run: () => noteForm(n) }, { label: '지우기', name: 'trash', danger: true, run: async () => done(await P.api().dropNote(n.id), '지웠어.') }]));
  }
  function topicRow(t, people) {
    const off = t.on === false;
    const names = t.all ? '모두에게' : t.to.map((id) => people.find((p) => p.id === id)?.alias || '지금은 안 보이는 사람').join(', ');
    return el('div', { className: `pr-row${off ? ' is-off' : ''}` }, el('div', null, el('b', { text: t.words.join(', ') }), el('p', { text: `${names}${t.away ? (asking ? ' · 먼저 묻기로 해 둬서 꺼져 있을 땐 안 답해' : ' · 꺼져 있어도 답해') : ''}${off ? ' · 잠시 멈춤' : ''}` })),
      more(`${t.words[0]} 바꾸기`, [{ label: '고치기', run: () => topicForm(t, people) },
        { label: off ? '다시 열기' : '잠시 멈추기', run: async () => done(await P.api().putTopic({ ...t, place, words: t.words.join(','), on: off }), off ? '다시 열었어!' : '멈췄어. 이제 이 주제로는 답하지 않아.') },
        { label: '지우기', name: 'trash', danger: true, run: async () => done(await P.api().dropTopic(t.id), '지웠어. 이제 이 주제로는 답하지 않아.') }]));
  }
  function gaveRow(g) {
    const no = g.state === 'declined';
    const what = no ? '알려 주기 어렵다고 했어' : [g.said ? '한마디' : '', ...(g.gave || [])].filter(Boolean).join(', ');
    return el('details', { className: 'pr-gave' }, el('summary', null, el('b', { text: g.alias }), el('span', { text: g.q })), el('p', { text: `${no || g.by === 'person' ? '내가 직접' : 'CE몽이 대신'} · ${what}${g.sending ? ' · 아직 못 전했어. 이어지면 전할게' : ''}` }));
  }

  // ── 별명과 맡은 일 ──
  async function profileForm() {
    const got = await root.cemong.settings.get();
    if (!got.ok) { L.toast(L.failed(got), 'error'); return; }
    const [was, role] = [got.item.team?.alias || '', S.data.role || ''];
    const alias = el('input', { className: 'input', maxlength: '20', placeholder: '예: 공정 담당', value: was, 'data-first': '' });
    const job = el('input', { className: 'input', maxlength: '60', placeholder: '예: 알파·베타 수율, 장비 조건', value: role });
    const save = L.button('저장', async () => {
      const [name, text] = [alias.value.trim(), job.value.trim()];
      if (name !== was) {
        const r = await root.cemong.settings.set({ team: { alias: name } });
        if (!r.ok) { L.toast(L.failed(r), 'error'); alias.focus(); return; }
        if ((r.item?.team?.alias ?? name) !== name) { L.toast('회사 정책으로 정해 둔 별명이라 바꿀 수 없어.', 'warn'); return; }
      }
      if (text === role || await done(await P.api().setRole({ place, text }), '적어 뒀어! 이제 동료가 맡은 일로도 너를 찾을 수 있어.')) { s.close(); if (text === role) await P.reload(); }
    }, { cls: 'btn btn-primary' });
    const enter = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save.click(); } };
    alias.addEventListener('keydown', enter); job.addEventListener('keydown', enter);
    const s = L.sheet({ title: '내 프로필 고치기', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, L.field('별명', alias, '실명 대신 역할로 적어 줘. 비워 두면 번호로 보여.'), L.field('맡은 일 한 줄', job, '별명 밑에 보이고, 동료가 이 말로 너를 찾아. 사람 이름과 연락처는 빼 줘.')) });
  }

  function paint(view) {
    const { status, people, notes, topics, got, role } = S.data;
    sync();
    const gave = got.filter((g) => g.state !== 'waiting').slice(0, 30);
    const card = (title, add, rows) => el('section', { className: 'card' }, el('div', { className: 'pr-head' }, el('h2', { text: title }), add), rows);
    const trial = async () => { const r = await P.api().trial(); L.toast(r.ok ? `잘 돼! 나에게 보낸 쪽지가 ${(r.ms / 1000).toFixed(1)}초 만에 돌아왔어.` : L.failed(r), r.ok ? undefined : 'error'); };
    const top = view.querySelector('.pk-me')?.scrollTop || 0;
    const page = el('div', { className: 'pk-me' },
      el('header', { className: 'pk-me-head' }, P.face({ id: 'me', alias: status.alias, look: status.look }, ' is-big'), el('div', { className: 'pk-head-main' }, el('h2', { text: status.alias || '나' }), el('p', { text: role || '맡은 일을 적어 두면 동료가 너를 찾기 쉬워.' })),
        L.button('프로필 고치기', profileForm, { cls: `btn btn-sm${role ? '' : ' btn-primary'}`, name: 'pencil' })),
      el('div', { className: 'pk-cards' },
        card('알려 줘도 되는 주제', L.button('열기', () => topicForm(null, people), { name: 'plus' }), topics.length ? topics.map((t) => topicRow(t, people)) : help('아직 없어. 그래서 동료가 물으면 모두 너에게 먼저 물어봐. 과제 하나를 열어 두면 네가 없을 때 내가 대신 답할게.')),
        card('미리 알려 둘 것', L.button('적기', () => noteForm(null), { name: 'plus' }), notes.length ? notes.map(noteRow) : help('휴가나 담당 바뀜처럼 모두가 알아도 되는 것을 적어 둬. 내 PC가 꺼져 있어도 보여.')),
        card('알려 준 것', null, gave.length ? gave.map(gaveRow) : help('누구에게 무엇을 알려 줬는지 여기에 남아. 내 PC에서만 보여.')),
        card('우편함', L.button('시험해 보기', trial), el('div', { className: 'pr-foot' }, el('p', null, icon('lock', 14), `내 확인 번호 ${status.number || '-'}`),
          help(asking ? '지금은 답하기 전에 늘 너에게 먼저 물어봐.' : status.awake ? '전원이 꽂혀 있으면 자리를 비워도 잠들지 않고 답해.' : 'PC가 절전에 들어가면 답하지 못하고, 깨어나면 바로 답해.'),
          status.autostart ? null : help('PC를 켤 때 CE몽도 함께 켜지게 해 두면 동료 질문을 놓치지 않아. 설정에서 켤 수 있어.'),
          el('div', { className: 'pr-acts' }, L.button('답하는 방법 바꾸기', () => root.cemong.app.openSettings('team', '동료가 물었을 때')))))));
    L.fill(view, page);
    page.scrollTop = top;
  }
  function sync() { asking = S.data.status.reply === 'ask'; place = S.data.status.place; }
  P.me = { paint, openTopic(id) { sync(); topicForm(null, S.data.people, id); } };
})(window);
