(function (root) {
  'use strict';
  const L = root.CEmongLedger;
  const { el } = root.CEmongUI;
  const { card, help } = L.orgKit;
  const api = root.cemong.entry;
  if (!api) return;

  const title = 'CE몽을 쓸 수 있는 사람';
  const pageSize = 15;
  const panel = el('div');
  let boss = false;
  let turn = 0;
  let busy = false;
  let changed = false;
  let query = '';
  let limit = pageSize;
  let ranks = false;
  let drawRanks = null;
  const addButton = L.button('사람 더하기', add, { name: 'plus' });
  const label = (p) => p.name || p.id;
  const fail = (r) => L.toast(L.failed(r), 'error');

  function badge(n) {
    const count = document.getElementById('manage-count');
    if (!count) return;
    count.textContent = n ? String(n) : '';
    count.setAttribute('aria-label', n ? `기다리는 요청 ${n}건` : '');
    count.classList.toggle('hidden', !n);
  }

  async function update(open) {
    changed = false;
    const next = ++turn;
    let view;
    try { view = await api.view(); } catch { view = null; }
    if (next !== turn) return;
    boss = Boolean(view?.ok && view.on && view.boss);
    L.manage?.entrySeen(boss);
    badge(boss ? view.waiting : 0);
    if (!boss) { hideRanks(); drawRanks = null; panel.replaceChildren(); return; }
    if (!open) return;
    let list;
    try { list = await api.list(); } catch { list = { ok: false }; }
    if (next !== turn) return;
    if (!list.ok) {
      panel.replaceChildren(card(title, null, help(L.failed(list)), L.button('다시 해 보기', () => update(true))));
      return;
    }
    draw(list.items);
  }

  async function work(action) {
    if (busy) return;
    busy = true;
    try { await action(); } catch { fail(); } finally {
      busy = false;
      if (changed) await update(L.manage?.isOpen());
    }
  }
  async function answer(people, yes) {
    await work(async () => {
      if (people.length > 1 && !(await L.ask({ title: '기다리는 사람을 모두 허용할까?', text: `${people.length}명이 CE몽을 쓸 수 있게 돼.`, yes: '모두 허용' }))) return;
      let done = 0;
      let error;
      for (const { id } of people) {
        try {
          const r = await api.answer(id, yes);
          if (r.ok) done += 1;
          else error = r;
        } catch { error = { ok: false }; }
      }
      if (done) L.toast(`${done}명의 요청을 ${yes ? '허용했어' : '거절했어'}.`);
      if (error) fail(error);
      await update(true);
    });
  }
  async function drop(p) {
    await work(async () => {
      if (!(await L.ask({ title: `${label(p)}을(를) 명단에서 뺄까?`, text: '명단에서 빼면 CE몽을 쓸 수 없어.', yes: '빼기', danger: true }))) return;
      const r = await api.drop(p.id);
      if (!r.ok) { fail(r); return; }
      L.toast('명단에서 뺐어.');
      await update(true);
    });
  }
  function add() {
    const text = el('textarea', { className: 'input', rows: '7', maxlength: '60000', 'aria-label': '메일 주소나 아이디' });
    const result = el('div', { role: 'status', 'aria-live': 'polite' });
    const save = L.button('더하기', () => work(async () => {
      if (!text.value.trim()) { result.textContent = '메일 주소나 아이디를 적어 줘.'; text.focus(); return; }
      let r;
      try { r = await api.add(text.value.trim()); } catch { r = { ok: false }; }
      if (!r.ok) { result.textContent = L.failed(r); return; }
      result.replaceChildren(help(`${r.added.length}명을 더했어.`),
        ...[r.already ? help(`이미 명단에 있는 사람은 ${r.already}명이야.`) : null,
          r.strange.length ? help(`다시 봐 줘. 메일 주소나 아이디를 알아보지 못했어. ${r.strange.join(', ')}`) : null].filter(Boolean));
      text.value = r.strange.join('\n');
      await update(true);
    }), { cls: 'btn btn-primary' });
    const s = L.sheet({ title: '사람 더하기', foot: [L.button('닫기', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, help('메일 주소나 아이디를 붙여 넣어 줘. 여러 명이면 줄을 바꾸거나 쉼표로.'), text, result) });
    text.focus();
  }
  const info = (p, showId) => el('div', { className: 'mg-entry-info' },
    el('b', { text: label(p) }),
    el('span', { text: [showId && p.name && p.id, ranks && p.rank, p.dept].filter(Boolean).join(' · ') }),
    p.site ? el('small', { text: '기존 사이트의 명단' }) : null);

  function requestRow(p) {
    const details = el('div', { className: 'mg-entry-info' }, info(p, false), p.word ? el('p', { text: p.word }) : null);
    const actions = el('div', { className: 'og-acts' },
      L.button('허용', () => answer([p], true), { cls: 'btn btn-sm btn-primary' }),
      L.button('거절', () => answer([p], false)));
    return el('div', { className: 'og-person mg-entry-row' }, details, actions);
  }

  function draw(items) {
    const focus = document.activeElement;
    const focused = panel.contains(focus);
    const finding = focus?.getAttribute('type') === 'search';
    const waiting = items.filter((p) => p.state === 'wait');
    const inside = items.filter((p) => p.state === 'in');
    badge(waiting.length);
    const requests = waiting.length ? el('section', { className: 'mg-entry-wait' },
      el('div', { className: 'pr-head' }, el('h3', { text: `기다리는 요청 ${waiting.length}건` }),
        waiting.length > 1 ? L.button('모두 허용', () => answer(waiting, true)) : null),
      help('회사 정보 기준'), el('div', { className: 'og-people' }, waiting.map(requestRow))) : null;
    const find = el('input', { className: 'input', type: 'search', placeholder: '이름이나 아이디로 찾기', 'aria-label': '명단에서 찾기' });
    find.value = query;
    const rows = el('div', { className: 'og-people' });
    const more = L.button('더 보기', (e, button) => {
      const at = limit;
      limit += pageSize;
      show();
      (rows.children[at]?.querySelector('button') || rows.children[at] || button).focus();
    });
    const found = el('p', { className: 'sr-only', 'aria-live': 'polite' });
    function show() {
      const hit = inside.filter((p) => !query || [p.name, p.id, ranks ? p.rank : '', p.dept].some((s) => s?.toLowerCase().includes(query)));
      rows.replaceChildren(...hit.slice(0, limit).map((p) => el('div', { className: 'og-person mg-entry-row', tabindex: '-1' }, info(p, true),
        p.me || p.boss ? help(p.me ? '내 이름은 뺄 수 없어.' : '관리자는 뺄 수 없어.') : L.button('빼기', () => drop(p)))));
      if (!hit.length) rows.appendChild(help(query ? '찾는 사람이 없어.' : '아직 명단에 사람이 없어.'));
      more.classList.toggle('hidden', hit.length <= limit);
      found.textContent = `${hit.length}명 중 ${Math.min(hit.length, limit)}명 표시`;
    }
    if (inside.length <= pageSize) query = '';
    find.addEventListener('input', () => { query = find.value.trim().toLowerCase(); limit = pageSize; show(); });
    show();
    const heading = el('h3', { tabindex: '-1', text: `명단 ${inside.length}명` });
    const rankButton = L.button(ranks ? '직급 숨기기' : '직급 보기', () => {
      if (ranks) hideRanks();
      else if (L.manage?.isOpen() && !document.hidden) { ranks = true; draw(items); }
      panel.querySelector('[data-entry-rank]')?.focus();
    });
    rankButton.setAttribute('data-entry-rank', '');
    rankButton.setAttribute('aria-pressed', String(ranks));
    drawRanks = () => draw(items);
    panel.replaceChildren(card(title, null, requests, el('div', { className: 'pr-head' }, heading, rankButton, addButton),
      inside.length > pageSize ? find : null, rows, more, found));
    if (focused) (finding && inside.length > pageSize ? find : focus === addButton ? addButton : heading).focus();
  }

  function hideRanks() {
    if (!ranks) return;
    ranks = false;
    query = '';
    limit = pageSize;
    drawRanks?.();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) hideRanks(); });
  L.manageEntry = { panel, update, hideRanks };
  root.cemong.on('data:changed', (e) => {
    if (e?.kind !== 'entry') return;
    if (busy) changed = true;
    else void update(L.manage?.isOpen());
  });
})(window);
