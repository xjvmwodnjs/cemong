/* 과제 한 장: 지금 상태, 마일스톤 길, 한 칸 기록, 쌓인 기록과 바뀐 내역 */
(function (root) {
  'use strict';
  const { el, icon, formatTime } = root.CEmongUI;
  const L = root.CEmongLedger;

  // hooks: { projects(), changed(), select(id) }
  L.createView = function createView(box, hooks) {
    let id = '';
    let view = null;
    let tab = 'records';
    let kinds = new Set();
    let query = '';
    let limit = 200;
    let turn = 0;
    const head = el('div', { className: 'pv-head' });
    const way = el('div', { className: 'pv-road' });
    const list = el('div', { className: 'pv-list' });
    const tabs = el('div', { className: 'pv-tabs' });
    const reload = () => { hooks.changed(); return open(id); };
    const form = L.createForm({ project: () => id, onSaved: reload, onSplit: (text) => L.openSplit(hooks.projects(), id, reload, text) });
    const page = el('div', { className: 'pv' }, head, way, form.node, tabs, list);

    function paintHead() {
      const p = view.project;
      const stage = L.pick(L.STAGES, p.stage, { 'aria-label': '단계', className: 'select stage' });
      stage.addEventListener('change', async () => {
        const to = stage.value;
        const r = await L.api.setProject(p.id, { stage: to });
        if (!r.ok) { stage.value = p.stage; L.toast(L.failed(r), 'error'); return; }
        if (to === 'done') L.act('cheer', 3200);
        L.toast(to === 'done' ? '과제 하나를 끝냈어! 정말 고생했어.' : `단계를 '${L.STAGES[to]}'(으)로 바꿨어.`);
        reload();
      });
      const star = L.button('', async () => { await L.api.follow(p.id, !p.follow); L.toast(p.follow ? '관심 과제에서 뺐어.' : '관심 과제에 넣었어. 새 소식이 오면 표시해 줄게.'); reload(); }, { cls: `btn btn-ghost btn-icon star${p.follow ? ' is-on' : ''}`, title: p.follow ? '관심 과제에서 빼기' : '관심 과제에 넣기', pressed: Boolean(p.follow) });
      star.textContent = p.follow ? '★' : '☆';
      const brief = L.button('한 장 요약', async () => { const r = await L.api.brief(p.id); const x = r.ok ? await root.cemong.app.copy(r.markdown) : r; L.toast(x.ok ? '한 장 요약을 복사했어. 메일이나 보고에 붙여넣으면 돼.' : L.failed(x), x.ok ? undefined : 'error'); }, { name: 'copy', title: '한 장 요약을 복사하기' });
      const up = el('span', { className: 'pv-up' }); void L.crm?.button('project', p.id).then((b) => b && up.appendChild(b)); // 업무 시스템이 이어진 회사에서만 붙는다
      const facts = [p.customer && [L.termText('고객'), p.customer], p.due && ['기한', `${L.monthDay(p.due)} (${L.dday(p.due)})`], ['기록', `${view.total}건`]].filter(Boolean);
      L.fill(head,
        el('div', { className: 'pv-title-row' }, el('h2', { className: 'pv-title', text: p.name }), star, el('span', { className: 'pv-space' }), stage, up, brief, L.button('⋯', (_e, b) => L.projectMenu(b, p, hooks.projects(), (next) => { hooks.changed(); if (next === '') hooks.select(''); else hooks.select(next || id); }), { cls: 'btn btn-sm', title: '더 보기' })),
        el('div', { className: 'pv-sub' }, L.toneBadge(view.signal.tone), view.signal.tone === 'green' ? null : view.signal.reasons.map((r) => el('span', { className: 'why', text: r })), facts.map(([k, v]) => el('span', { className: 'fact' }, el('b', { text: k }), ` ${v}`)), L.org?.place(p.id, p.place, reload)),
        p.goal ? el('p', { className: 'pv-goal', text: p.goal }) : null,
        view.fix.length ? el('div', { className: 'pv-fix' }, icon('alert', 16), el('div', null, el('b', { text: '개인정보가 보인다고 해서 가려 둔 내 기록이 있어.' }), el('p', { text: '14일 안에 고치지 않으면 내용이 지워져.' }), view.fix.map((r) => el('div', { className: 'fix-row' }, el('span', { text: r.title }), L.button('고쳐 쓰기', () => L.editRecord(r, reload)), L.button('괜찮은 글이야', async () => L.runRecord(await L.api.showAgain(r.id), '다시 보이게 했어.', reload), { cls: 'btn btn-ghost btn-sm' }))))) : null);
    }
    function paintRoad() {
      const road = L.road(view, reload);
      L.fill(way, road || el('div', { className: 'road-none' }, el('span', { text: '날짜가 있는 큰 일정을 적으면 여기에 길이 생기고, 내가 걸어가면서 알려 줄게.' }), L.button('마일스톤 더하기', () => form.setKind('milestone'), { name: 'plus' })));
    }
    const TABS = [['records', '기록'], ['open', '열린 일'], ['history', '바뀐 내역']];
    function paintTabs() {
      const count = { records: view.total, open: view.due.length };
      const typing = document.activeElement?.classList.contains('pv-search');
      const search = el('input', { type: 'search', className: 'input pv-search', value: query, placeholder: '이 과제에서 찾기', 'aria-label': '이 과제에서 찾기' });
      search.addEventListener('input', () => { query = search.value.trim(); paintList(); });
      const used = Object.keys(L.KINDS).filter((k) => view.records.some((r) => r.kind === k));
      L.fill(tabs, el('div', { className: 'seg', role: 'group', 'aria-label': '보기' }, TABS.map(([k, label]) => L.button(count[k] ? `${label} ${count[k]}` : label, () => { tab = k; paintTabs(); paintList(); }, { cls: `seg-btn${tab === k ? ' is-on' : ''}`, pressed: tab === k }))),
        tab === 'records' && used.length > 1 ? el('div', { className: 'pv-kinds', role: 'group', 'aria-label': '종류 거르기' }, used.map((k) => L.button(L.KINDS[k].label, () => { if (!kinds.delete(k)) kinds.add(k); paintTabs(); paintList(); }, { cls: `kind-chip kind-${k}`, pressed: kinds.has(k) }))) : null,
        tab === 'history' ? null : search);
      if (typing) { search.focus(); search.setSelectionRange(query.length, query.length); }
    }
    function paintList() {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (r) => words.every((w) => `${r.title}\n${r.text}\n${r.tags.join(' ')}`.toLowerCase().includes(w));
      if (tab === 'history') {
        return L.fill(list, el('ul', { className: 'changes' }, view.history.map((h) => el('li', null, el('span', { className: 'change-when', text: `${L.monthDay(L.keyOf(new Date(h.at)))} ${formatTime(h.at)}` }), el('span', { className: 'change-what' }, el('b', { text: h.title }), ` ${h.text}`), el('span', { className: 'change-by', text: h.by })))));
      }
      if (tab === 'open') {
        const rows = view.due.filter(hit);
        return L.fill(list, rows.length ? el('ul', { className: 'recs' }, rows.map((r) => L.recordItem(r, { project: id, done: reload }))) : el('p', { className: 'pv-none', text: query ? '찾는 말이 들어간 열린 일이 없어.' : '열린 일이 없어! 요청, 위험, 마일스톤을 남기면 끝날 때까지 여기에 있어.' }));
      }
      const rows = view.records.filter((r) => (!kinds.size || kinds.has(r.kind)) && hit(r));
      const more = view.total > view.records.length ? L.button(`예전 기록 더 보기 (${view.total - view.records.length}건 남음)`, () => { limit += 400; return open(id); }, { cls: 'btn' }) : null;
      return L.fill(list, rows.length ? L.timeline(rows, { project: id, done: reload }) : el('p', { className: 'pv-none', text: query || kinds.size ? '여기에 맞는 기록이 없어.' : '아직 기록이 없어. 위 칸에 첫 줄을 남겨 볼까?' }), more);
    }
    function show(recordId) {
      const node = list.querySelector(`[data-id="${CSS.escape(recordId)}"]`);
      if (!node) return;
      node.scrollIntoView({ block: 'center' }); node.focus({ preventScroll: true });
      node.classList.add('is-found'); setTimeout(() => node.classList.remove('is-found'), 2600);
    }

    async function open(target, { focus } = {}) {
      if (!target) { id = ''; view = null; page.remove(); return null; }
      const mine = ++turn;
      const r = await L.api.open({ id: target, limit });
      if (mine !== turn) return null;
      if (!r.ok) { L.toast(L.failed(r), 'error'); return r; }
      const fresh = r.project.id !== id;
      if (fresh) { id = r.project.id; tab = 'records'; kinds = new Set(); query = ''; limit = 200; box.scrollTop = 0; }
      view = r;
      if (page.parentNode !== box) L.fill(box, page);
      paintHead(); paintRoad(); paintTabs(); paintList();
      void L.api.seen(id);
      if (focus || r.focus) show(focus || r.focus);
      return r;
    }
    return { open, refresh: () => (id ? open(id) : null), id: () => id, dirty: () => form.dirty(), write: () => form.focus() };
  };
})(window);
