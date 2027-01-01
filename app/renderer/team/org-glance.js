/* 조직 한눈에: 조직장과 관리자가 조직 탭을 열면 맨 위에 보이는 카드. 아래 조직마다 진행 중인 과제, 챙길 것, 곧 다가올 기한을 세고, 급한 과제를 몇 개 짚는다.
   이미 나에게 보이는 과제를 화면에서 세기만 한다. 사람별로는 세지 않는다(docs/ORG.md) */
(function (root) {
  'use strict';
  const MOST = 5;
  const SOON = 7;
  const NONE = '-'; // 아직 조직을 정하지 않은 과제를 부르는 이름
  const URGENT = { red: 0, yellow: 1 };
  const DAY = 86400000;

  // 지금 세는 기준이 되는 조직. 관리자와 팀장·스태프는 팀, 그룹장은 그룹, 파트장은 파트
  function topOf(view) {
    if (!view?.ok || !view.on || !view.units?.length) return '';
    if (view.boss) return view.units.find((u) => !u.up)?.id || '';
    const depth = (id) => { let n = 0; for (let u = view.units.find((x) => x.id === id); u?.up && n < 9; u = view.units.find((x) => x.id === u.up)) n += 1; return n; };
    return view.seats.filter((s) => s.role === 'lead' || s.role === 'staff').map((s) => s.unit).sort((a, b) => depth(a) - depth(b))[0] || '';
  }

  // projects: L.api.projects({ all: true })의 items. today: 'YYYY-MM-DD'
  function count(view, projects, today, top = topOf(view)) {
    const up = (id) => view.units.find((u) => u.id === id)?.up || '';
    const under = (id, box) => { for (let at = id, n = 0; at && n < 9; at = up(at), n += 1) if (at === box) return true; return false; };
    const end = new Date(Date.parse(today) + SOON * DAY).toISOString().slice(0, 10);
    const dueOf = (p) => p.next?.due || p.due || '';
    const live = projects.filter((p) => p.stage !== 'done' && p.place);
    const row = (id, name, mine) => {
      const list = mine.filter((p) => p.stage !== 'hold');
      return { id, name, all: list.length, hold: mine.length - list.length, red: list.filter((p) => p.signal.tone === 'red').length, yellow: list.filter((p) => p.signal.tone === 'yellow').length, soon: list.filter((p) => dueOf(p) >= today && dueOf(p) <= end).length };
    };
    const mine = live.filter((p) => under(p.place.id, top));
    const kids = view.units.filter((u) => u.up === top);
    const rows = kids.map((u) => row(u.id, u.name, mine.filter((p) => under(p.place.id, u.id))));
    const own = kids.length ? mine.filter((p) => p.place.id === top) : [];
    if (own.length) rows.push(row(top, `${view.units.find((u) => u.id === top).name} 함께`, own));
    const lost = view.boss ? live.filter((p) => !p.place.id) : []; // 아직 조직을 정하지 않은 과제는 관리자에게만 보인다
    if (lost.length) rows.push(row(NONE, '아직 안 정함', lost));
    const care = [...mine, ...lost].filter((p) => p.signal.tone in URGENT && p.stage !== 'hold').sort((a, b) => URGENT[a.signal.tone] - URGENT[b.signal.tone] || (dueOf(a) || '9').localeCompare(dueOf(b) || '9'));
    return { top, total: row(top, view.units.find((u) => u.id === top)?.name || '', [...mine, ...lost]), rows, care: care.slice(0, MOST), more: Math.max(0, care.length - MOST) };
  }
  // 그 조직과 아래 조직의 과제 번호(주간 보고에 쓴다)
  function idsOf(view, projects, unit) {
    if (unit === NONE) return projects.filter((p) => p.place && !p.place.id).map((p) => p.id);
    const up = new Map(view.units.map((u) => [u.id, u.up]));
    return projects.filter((p) => { for (let at = p.place?.id, n = 0; at && n < 9; at = up.get(at), n += 1) if (at === unit) return true; return false; }).map((p) => p.id);
  }

  const exported = { topOf, count, idsOf };
  if (typeof module !== 'undefined' && module.exports) { module.exports = exported; return; }

  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const open = async (id) => { await L.goTab('projects'); await L.projects.open(id); };
  const show = async (unit) => { await L.goTab('projects'); L.projects.only(unit); };
  function bar(r) { // 색만으로 알리지 않는다. 옆에 글로도 적는다
    const part = (n, tone) => { if (!n) return null; const node = el('i', { className: `tone-${tone}` }); node.style.flexGrow = String(n); return node; };
    return el('span', { className: 'ob-bar', 'aria-hidden': 'true' }, part(r.red, 'red'), part(r.yellow, 'yellow'), part(r.all - r.red - r.yellow, 'green'));
  }
  const words = (r) => [`진행 ${r.all}`, r.red ? `${L.TONES.red} ${r.red}` : '', r.yellow ? `${L.TONES.yellow} ${r.yellow}` : '', r.soon ? `이번 주 기한 ${r.soon}` : '', r.hold ? `멈춤 ${r.hold}` : ''].filter(Boolean).join(' · ');
  // 조직 탭이 그릴 때 부른다. 보일 사람이 아니거나 과제가 없으면 null
  function card(view, projects) {
    const top = topOf(view);
    if (!top || !projects.length) return null;
    const c = count(view, projects, L.today(), top);
    if (!c.total.all && !c.total.hold) return null;
    return el('section', { className: 'card ob' },
      el('div', { className: 'pr-head' }, el('h2', { text: `${c.total.name} 한눈에` }), L.button('주간 보고', async () => { L.weekly.of(top); await L.goTab('weekly'); }, { cls: 'btn btn-sm', name: 'file' })),
      el('p', { className: 'ob-sum', text: words(c.total) }),
      c.rows.length > 1 ? el('div', { className: 'ob-rows' }, c.rows.map((r) => el('button', { type: 'button', className: 'ob-row', title: `${r.name}의 과제 보기`, onClick: () => show(r.id) }, el('b', { text: r.name }), bar(r), el('span', { text: r.all || r.hold ? words(r) : '과제 없음' }), icon('next', 14)))) : null,
      c.care.length ? el('div', { className: 'ob-care' }, el('h3', { text: '먼저 볼 것' }), c.care.map((p) => el('button', { type: 'button', className: 'care', onClick: () => open(p.id) }, L.toneBadge(p.signal.tone), el('b', { text: p.name }), el('span', { text: [p.place.id ? L.orgKit.label(p.place.id) : '', p.signal.reasons.slice(0, 1).join('')].filter(Boolean).join(' · ') }))), c.more ? el('p', { className: 'pr-help', text: `이 밖에 ${c.more}개가 더 있어. 과제 탭의 "챙길 것"에 모두 있어.` }) : null) : el('p', { className: 'pr-help', text: '지금은 급한 과제가 없어!' }));
  }
  L.orgGlance = { card, ...exported };
})(typeof window !== 'undefined' ? window : globalThis);
