/* 과제 탭: 왼쪽 목록과 담을 거리, 저장소와 맞춘 상태. 과제를 고르면 오른쪽에 한 장이 열린다(project-view.js) */
(function (root) {
  'use strict';
  const { el, icon, clear } = root.CEmongUI;
  const L = root.CEmongLedger;
  const $ = (id) => document.getElementById(id);
  const FILTERS = { all: ['전체', (p) => p.stage !== 'done'], follow: ['관심', (p) => p.follow], care: ['챙길 것', (p) => p.signal.tone === 'red' || p.signal.tone === 'yellow'], done: ['끝남', (p) => p.stage === 'done'] };
  let projects = [];
  let status = null;
  let filter = 'all';
  let query = '';
  let unit = ''; // 조직 한 곳만 볼 때 그 조직(org-glance.js)
  let view = null;
  let active = false; // 과제 탭이 보이는가
  let first = true;
  let waiting = null; // 화면이 준비되기 전에 온 "이것 보여 줘"

  function card(p) {
    const on = view?.id() === p.id;
    const b = el('button', { type: 'button', className: `pcard${on ? ' is-on' : ''}`, 'aria-current': on ? 'true' : undefined, dataset: { id: p.id }, onClick: () => select(p.id) },
      el('span', { className: `tone-dot tone-${p.signal.tone}`, title: L.TONES[p.signal.tone] }), el('span', { className: 'sr-only', text: L.TONES[p.signal.tone] }),
      el('span', { className: 'pcard-main' }, el('span', { className: 'pcard-name' }, p.follow ? el('i', { className: 'pcard-star', text: '★' }) : null, p.name, p.fresh ? el('i', { className: 'pcard-new', text: '새 소식' }) : null),
        el('span', { className: 'pcard-sub', text: [p.customer, p.next ? `${p.next.title} ${L.dday(p.next.due)}` : p.due ? `기한 ${L.dday(p.due)}` : '', p.stage === 'hold' ? '멈춤' : ''].filter(Boolean).join(' · ') || `기록 ${p.count}건` })));
    return b;
  }
  function paintList() {
    const words = query;
    const mine = unit ? new Set(L.orgGlance.idsOf(L.orgKit.S.view, projects, unit)) : null;
    const seen = mine ? projects.filter((p) => mine.has(p.id)) : projects;
    L.fill($('pj-unit'), unit ? L.button(`${L.orgKit.label(unit) || '아직 안 정한 과제'}만 보는 중`, () => { unit = ''; paintList(); }, { cls: 'chip is-on', name: 'close', title: '모두 보기' }) : null);
    const rows = seen.filter((p) => (words ? root.CEmongSeek.hits([p.name, ...p.aliases, p.customer, ...p.tags], words) : FILTERS[filter][1](p)));
    for (const b of $('pj-filters').children) { const [label, test] = FILTERS[b.dataset.filter]; const n = seen.filter(test).length; b.textContent = n ? `${label} ${n}` : label; const on = b.dataset.filter === filter && !words; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
    const none = { all: '진행 중인 과제가 없어.', follow: '별을 누르면 관심 과제로 모아 볼 수 있어.', care: '지금은 챙길 게 없어!', done: '아직 끝난 과제가 없어.' }[filter];
    L.fill($('pj-list'), rows.length ? rows.map(card) : el('p', { className: 'pj-none', text: words ? '그런 이름의 과제가 없어.' : none }));
    const n = status?.basket || 0;
    $('pj-basket').classList.toggle('hidden', !n);
    $('pj-basket-text').textContent = `담을 거리 ${n}개`;
    $('pj-foot').textContent = `과제 ${seen.length}개 · 기록 ${seen.reduce((s, p) => s + p.count, 0)}건`;
  }
  // 맞춤 상태: 언제 맞췄는지, 못 보낸 것이 있는지
  function paintStatus() {
    const chip = $('sync-chip');
    chip.classList.toggle('hidden', !status?.on);
    if (!status?.on) return;
    const min = status.at ? Math.floor((Date.now() - Date.parse(status.at)) / 60000) : null;
    const left = status.waiting - (status.refused || 0) + status.erasing; // 이제 볼 수 없는 과제에 적은 글은 올릴 수 없어 따로 센다
    const [tone, text] = left > 0 ? ['wait', status.ok === false ? `연결되면 ${left}건 보낼게` : `${left}건 보내는 중`] : status.refused ? ['bad', `못 올린 글 ${status.refused}건`] : status.ok === false ? ['bad', '저장소가 끊겼어'] : min === null ? ['wait', '맞추는 중'] : ['good', min < 1 ? '방금 맞췄어' : `${min}분 전에 맞췄어`];
    chip.className = `sync-chip is-${tone}`;
    $('sync-text').textContent = text;
    chip.title = [`저장소: ${status.where}`, `내 별명: ${status.alias}`, status.error, status.broken ? `읽지 못한 줄 ${status.broken}개` : '', status.refused ? '이제 볼 수 없는 과제에 적은 글이라 올리지 못했어. 내 PC에는 그대로 있고, 다시 볼 수 있게 되면 올라가.' : '', '누르면 지금 맞춰'].filter(Boolean).join('\n');
    $('pet-line').textContent = status.name || `기록 ${status.records}건을 지키고 있어`;
  }

  async function load() {
    const [s, r] = await Promise.all([L.api.status(), L.api.projects({ all: true })]);
    status = s; projects = r.ok ? r.items : [];
    paintStatus();
    if (active) paint();
    return s;
  }
  function stage(node) { L.fill($('pj-empty'), node); $('pj-empty').classList.toggle('hidden', !node); $('pj-cols').classList.toggle('hidden', Boolean(node)); }
  function paint() {
    if (!status.on) return stage(L.empty('sleep', '팀 보관함이 아직 없어', '과제에서 있었던 일을 팀이 함께 적어 두고 다시 찾아보는 곳이야. ' + (status.why || '설정에서 저장하는 곳을 골라 줘.'), L.button('설정 열기', () => root.cemong.app.openSettings('team'), { cls: 'btn btn-primary' })));
    if (!projects.length) return stage(L.empty('greet', '첫 과제를 만들어 볼까?', '과제를 만들어 두면 메일이나 메모에서 그 과제 이야기를 찾아 줄게. 언제 무엇을 정했는지 다시 물어볼 일이 없어져.', L.button('새 과제', () => L.projectForm(null, select), { cls: 'btn btn-primary', name: 'plus' })));
    stage(null);
    paintList();
    return null;
  }
  async function select(id, options) {
    if (id && view.id() && id !== view.id() && view.dirty() && !(await L.ask({ title: '적던 글이 있어', text: '다른 과제를 열면 적던 글이 사라져. 그래도 열까?', yes: '그래도 열래' }))) return;
    const target = id || projects.find((p) => p.id !== view.id() && p.stage !== 'done')?.id || projects[0]?.id || '';
    await load();
    const r = await view.open(target, options);
    const here = projects.find((p) => p.id === r?.project?.id);
    if (here) here.fresh = false;
    if (active && status.on && projects.length) paintList();
  }

  function build() {
    $('pj-search').addEventListener('input', () => { query = $('pj-search').value.trim(); paintList(); });
    $('pj-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pj-list').querySelector('.pcard')?.click(); });
    for (const key of Object.keys(FILTERS)) $('pj-filters').appendChild(el('button', { type: 'button', className: 'chip', dataset: { filter: key }, onClick: () => { filter = key; $('pj-search').value = ''; query = ''; paintList(); } }));
    $('pj-new').append(icon('plus', 15), '새 과제');
    $('pj-new').addEventListener('click', () => L.projectForm(null, select));
    $('pj-split').append(icon('sparkles', 15), '회의록 나눠 담기');
    $('pj-split').addEventListener('click', () => L.openSplit(projects, view.id(), refresh));
    $('pj-basket').addEventListener('click', () => L.openBasket(projects, refresh));
    $('pj-list').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const all = [...$('pj-list').querySelectorAll('.pcard')];
      const next = all[all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
    });
    $('sync-chip').addEventListener('click', async () => { $('sync-text').textContent = '맞추는 중'; const r = await L.api.sync(); await refresh(); if (!r.ok) L.toast(r.error || '저장소에 연결하지 못했어.', 'warn'); else L.act('nod', 1400); });
    view = L.createView($('pj-page'), { projects: () => projects, changed: load, select });
    setInterval(paintStatus, 30000);
  }
  async function refresh() { await load(); if (active && status.on && view.id()) await view.refresh(); }

  // 다른 창(말풍선, 대화)에서 "이 기록 보여 줘"라고 할 때
  async function reveal(at) {
    const tab = at?.manage ? 'manage' : at?.org ? 'org' : at?.crm ? 'crm' : '';
    if (!view && !tab) { waiting = at; return; }
    if (tab === 'crm') { if (!await L.crm.boot()) return L.goTab?.('projects'); L.crm.pick(at.key); return L.goTab?.('crm'); }
    if (tab) { await L.org.load(); return L.goTab?.($(`tab-${tab}`).classList.contains('hidden') ? 'projects' : tab); } // 그사이에 권한이 바뀌었으면 과제로
    await L.goTab?.('projects');
    if (at?.basket) return L.openBasket(projects, refresh);
    if (at?.record || at?.project) return select(at.record || at.project);
    return null;
  }
  L.projects = {
    async show() {
      active = true;
      if (!view) build();
      const s = await load();
      if (!s.on || !projects.length) return;
      if (!view.id()) await select(waiting?.record || waiting?.project || (projects.find((p) => p.follow && p.stage !== 'done') || projects.find((p) => p.stage !== 'done') || projects[0]).id);
      if (waiting?.basket) void L.openBasket(projects, refresh);
      waiting = null;
      if (first) { first = false; L.act('greet', 2400); void L.api.sync(); } // 창을 열 때 한 번 맞춘다. 바뀐 것이 있으면 알림이 온다
    },
    hide() { active = false; },
    open: select, // 과제 하나 열기
    only(id) { unit = id; filter = 'all'; query = ''; $('pj-search').value = ''; paintList(); }, // 조직 한 곳의 과제만. ''이면 모두
    // "오늘 챙길 것" 탭 위의 과제 카드. 보여 줄 것이 있으면 true
    async today(box) {
      const r = await L.api.projects({});
      const care = r.ok ? r.items.filter((p) => p.signal.tone === 'red' || p.signal.tone === 'yellow').slice(0, 6) : [];
      clear(box);
      box.classList.toggle('hidden', !care.length);
      if (care.length) box.append(el('h2', { text: '과제에서 챙길 것' }), el('div', { className: 'care-rows' }, care.map((p) => el('button', { type: 'button', className: 'care', onClick: () => reveal({ project: p.id }) }, L.toneBadge(p.signal.tone), el('b', { text: p.name }), el('span', { text: p.signal.reasons.slice(0, 2).join(', ') })))));
      return care.length > 0;
    }
  };
  let soon = 0;
  root.cemong.on('data:changed', (p) => { if (p?.kind !== 'ledger') return; clearTimeout(soon); soon = setTimeout(() => { if (view) void refresh(); else if (status) void load(); L.onChange?.(); }, 120); });
  root.cemong.on('ledger:show', (at) => { void reveal(at || {}); });
})(window);
