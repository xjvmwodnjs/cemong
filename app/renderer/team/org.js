/* 조직 탭: 내 자리, 답할 신청, 조직도. 과제의 "보이는 곳"과 자리가 없을 때의 띠도 여기서 그린다. 가입 요청과 초대는 org-join.js, 사람은 org-people.js, 관리 탭은 manage.js.
   누가 무엇을 할 수 있는지는 서버가 정한다(docs/ORG.md). 여기서는 할 수 없는 단추를 보이지 않을 뿐이다 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const api = () => root.cemong.org;
  const $ = (id) => document.getElementById(id);
  const S = { view: null, asks: [], people: [], projects: [], open: false, turn: 0 };
  const HEAD = { 팀: '팀장', 그룹: '그룹장', 파트: '파트장' };
  const help = (text) => el('p', { className: 'pr-help', text });

  // ── 조직도에서 찾기 ──
  const unit = (id) => S.view?.units?.find((u) => u.id === id);
  const above = (id) => { const out = []; for (let u = unit(id); u && !out.includes(u); u = unit(u.up)) out.push(u); return out; }; // 자기부터 팀까지
  const kids = (id) => S.view.units.filter((u) => u.up === id);
  const label = (id) => { const line = above(id); return line.length > 2 ? `${line[1].name} ${line[0].name}` : line[0]?.name || ''; };
  const reach = (id) => { const u = unit(id); return !u ? (S.view.boss ? '아직 정하지 않음' : '나만') : u.kind === '파트' || !kids(id).length && u.up ? `${label(id)}만` : `${label(id)} 전체`; }; // 보이는 곳을 부르는 말
  const on = () => Boolean(S.view?.ok && S.view.on);
  const sees = (id) => S.view.boss || S.view.seats.some((s) => above(s.unit).some((u) => u.id === id) || (s.role !== 'member' && above(id).some((u) => u.id === s.unit)));
  function meaning({ unit: id, role }) { // 그 자리에서 무엇이 보이는지
    const u = unit(id);
    if (!u) return '';
    if (role === 'staff' || (role === 'lead' && u.kind === '팀')) return '팀의 모든 과제가 보여.';
    if (role === 'lead') return u.kind === '그룹' ? `${u.name}과 그 아래 파트의 모든 과제가 보여.` : `${label(id)}의 모든 과제가 보이고, 담당자의 신청을 확인해.`;
    return u.kind === '파트' ? '우리 파트의 과제와, 그룹이나 팀 전체에 연 과제가 보여.' : u.up ? `${u.name} 전체에 연 과제와, 팀 전체에 연 과제가 보여.` : '팀 전체에 연 과제만 보여. 파트가 있으면 파트에 들어가는 편이 좋아.';
  }
  const calls = (names) => { const known = (names || []).filter(Boolean); return known.length ? `${known.slice(0, 2).join(', ')}${known.length > 2 ? ` 외 ${known.length - 2}명` : ''}님` : ''; };
  // 이 신청이 누구에게 먼저 가는지. 옛 서버는 조직장의 별명을 주지 않는다
  function route({ unit: id, role }) {
    const boss = calls(S.view.bosses);
    if (role !== 'member') return `조직장과 스태프 자리는 관리자${boss ? `(${boss})` : ''}가 확인해.`;
    if (!S.view.heads) return '그 파트의 파트장, 위의 조직장, 관리자 가운데 한 분이 확인해.';
    const at = above(id).find((u) => S.view.heads[u.id]?.length);
    return at ? `${HEAD[at.kind]}${calls(S.view.heads[at.id]) ? ` ${calls(S.view.heads[at.id])}` : ''}에게 먼저 가. 이틀 동안 답이 없으면 위의 조직장과 관리자에게도 알려.` : `아직 장이 없는 곳이라 관리자${boss ? `(${boss})` : ''}에게 가.`;
  }

  // ── 읽기 ──
  async function load(fresh = false) {
    if (!api()) return;
    const turn = S.turn += 1;
    const view = await api().view(fresh);
    const answers = view.ok && view.on && (view.boss || view.leads?.length);
    const [asks, people] = answers && (S.open || fresh) ? await Promise.all([api().asks(), api().people()]) : [null, null];
    const all = S.open && L.orgGlance.topOf(view) ? await L.api.projects({ all: true }) : null; // 조직장과 관리자의 "한눈에"
    if (turn !== S.turn) return;
    S.view = view; if (all?.ok) S.projects = all.items;
    if (!answers) { S.asks = []; S.people = []; } else { if (asks?.ok) S.asks = asks.items; if (people?.ok) S.people = people.items; }
    const show = view.ok && (view.on || view.boss);
    $('tab-org').classList.toggle('hidden', !show);
    $('org-count').textContent = view.on && view.waiting ? String(view.waiting) : '';
    band(); L.manage?.seen(view);
    if (S.open) { if (show) paint(); else void L.goTab('projects'); }
  }
  const done = async (r, text, { sync = false } = {}) => {
    L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error');
    if (r.ok) { await load(true); if (sync) void L.api.sync(); }
    return r.ok;
  };

  // ── 답할 신청 ──
  function askRow(a) {
    const say = async (yes) => done(await api().answer(a.id, yes), yes ? `확인했어! 이제 ${a.name} 자리야.` : '거절했어.');
    return el('div', { className: 'og-ask' }, el('div', { className: 'og-ask-main' }, el('b', { text: a.alias || '별명을 아직 안 정한 사람' }), a.login ? el('span', { className: 'og-login', text: a.login }) : null,
      a.by ? el('p', { className: 'og-word', text: `${a.by}님이 추천했어.` }) : null,
      el('p', null, '신청한 자리 ', el('strong', { text: a.name }), a.now.length ? ` · 지금은 ${a.now.join(', ')}${a.also ? ' (그대로 두고 겸임)' : ''}` : ' · 지금은 자리 없음'),
      a.word ? el('p', { className: 'og-word', text: `“${a.word}”` }) : null),
    el('div', { className: 'og-acts' }, L.button('거절', () => say(false)), L.button('확인', () => say(true), { cls: 'btn btn-sm btn-primary', name: 'check' })));
  }

  // ── 조직도 ──
  const invites = (id) => S.view.modern && (S.view.boss || above(id).some((u) => S.view.leads.includes(u.id))); // 이 조직에 사람을 부를 수 있는지
  function tree() {
    const mine = (id) => S.view.seats.filter((s) => s.unit === id);
    const acts = (u) => {
      if (invites(u.id)) return L.button('초대', () => K.inviteForm(u.id), { cls: 'btn btn-ghost btn-sm', name: 'mail', title: `${label(u.id)}에 초대하기` });
      if (mine(u.id).length || S.view.boss) return null;
      return S.view.asks.some((a) => a.unit === u.id) ? el('em', { text: '확인 기다리는 중' }) : L.button('가입 요청', () => K.joinForm(u.id), { cls: 'btn btn-ghost btn-sm', title: `${label(u.id)}에 가입 요청` });
    };
    const head = (u) => { const names = calls(S.view.heads?.[u.id]); return names ? el('span', { className: 'og-head', text: `${HEAD[u.kind]} ${names}` }) : S.view.boss && S.view.heads && !S.view.heads[u.id] ? el('span', { className: 'og-head is-none', text: `${HEAD[u.kind]} 없음` }) : null; };
    const node = (u) => el('li', null, el('div', { className: 'og-row' }, el('div', { className: `og-unit${sees(u.id) ? ' is-lit' : ''}` }, sees(u.id) ? icon('check', 13) : null, el('small', { text: u.kind }), el('b', { text: u.name }), mine(u.id).map((s) => el('i', { text: s.role === 'member' ? '내 자리' : `내 자리 · ${s.role === 'staff' ? '스태프' : u.lead}` }))), head(u), acts(u)),
      kids(u.id).length ? el('ul', null, kids(u.id).map(node)) : null);
    return el('ul', { className: 'og-tree' }, S.view.units.filter((u) => !u.up).map(node));
  }
  function editTree() {
    let rows = S.view.units.map(({ id, name, up }) => ({ id, name, up }));
    const list = el('div', { className: 'og-edit' });
    const fresh = () => `u-${[...crypto.getRandomValues(new Uint8Array(5))].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    const depth = (r) => (r.up ? 1 + depth(rows.find((x) => x.id === r.up)) : 0);
    const KIND = ['팀', '그룹', '파트'];
    function add(up) { const r = { id: fresh(), name: '', up }; rows.push(r); draw(r.id); }
    function draw(focus) {
      const line = (r) => {
        const d = depth(r), under = rows.filter((x) => x.up === r.id);
        const name = el('input', { className: 'input', value: r.name, maxlength: '40', placeholder: `${KIND[d]} 이름`, 'aria-label': `${KIND[d]} 이름`, dataset: { id: r.id } });
        name.addEventListener('input', () => { r.name = name.value; });
        name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && d) { e.preventDefault(); add(r.up); } }); // 이어서 옆 조직을 적는다
        return [el('div', { className: `og-line d${d}` }, el('small', { text: KIND[d] }), name, d < 2 ? L.button(`${KIND[d + 1]} 더하기`, () => add(r.id), { name: 'plus' }) : null,
          d && !under.length ? L.button('', () => { rows = rows.filter((x) => x !== r); draw(); }, { cls: 'btn btn-ghost btn-icon', name: 'trash', title: `${r.name || KIND[d]} 지우기` }) : null), ...under.flatMap(line)];
      };
      list.replaceChildren(...rows.filter((r) => !r.up).flatMap(line));
      if (focus) list.querySelector(`[data-id="${focus}"]`)?.focus();
    }
    draw();
    const save = L.button('저장', async () => { if (await done(await api().units(rows), '조직도를 고쳤어!')) s.close(); }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: '조직도 고치기', wide: true, foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, help('팀 아래에 그룹, 그룹 아래에 파트를 만들어. 엔터를 누르면 같은 줄에 하나 더 생겨. 사람이나 과제가 남아 있는 조직은 지울 수 없어.'), list) });
  }

  // ── 그리기 ──
  const card = (title, act, ...rows) => el('section', { className: 'card' }, el('div', { className: 'pr-head' }, el('h2', { text: title }), act || null), rows.flat());
  function turnOnGuide() {
    return el('div', { className: 'og-page' }, L.empty('guide', '조직별로 나눠 볼까?', '지금은 모두가 모두의 과제를 보고 있어. 켜면 파트끼리 보고, 그룹장은 그룹을, 팀장과 스태프는 팀을 모두 봐.'),
      el('ol', { className: 'og-steps' }, el('li', { text: '팀원의 CE몽을 먼저 새 버전으로 바꿔. 옛 버전은 켠 뒤에 기록을 올리지 못해.' }), el('li', null, '서버를 끄고, 서버의 폴더에서 ', el('code', { text: 'python serve.py org on' }), ' 을 실행해.'), el('li', { text: '서버를 다시 켜고 이 탭에서 조직도를 만들어.' })));
  }
  function paint() {
    const v = S.view;
    const box = $('org');
    if (!v.on) { L.fill(box, turnOnGuide()); return; }
    const top = box.querySelector('.og-page')?.scrollTop || 0;
    const bare = v.units.length < 2;
    const answers = v.boss || v.leads.length > 0;
    const leave = async (s) => {
      if (!(await L.ask({ title: `${s.name} 자리에서 내려올까?`, text: s.role === 'member' ? '그곳의 과제가 더는 안 보여. 다시 들어오려면 가입 요청을 해야 해.' : '그 조직의 신청에 답할 사람이 없어질 수 있어. 먼저 아래의 사람 목록에서 후임을 추천하거나, 관리자에게 알려 줘.', yes: '내려올래', danger: true }))) return;
      await done(await api().remove(s.id), '자리에서 내려왔어.', { sync: true });
    };
    const seat = (s) => el('div', { className: 'og-seat' }, icon('user', 18), el('div', null, el('b', { text: s.name }), el('p', { text: meaning(s) })), L.button('내려오기', () => leave(s), { cls: 'btn btn-ghost btn-sm' }));
    const wait = (a) => el('div', { className: 'og-seat is-wait' }, icon('history', 18), el('div', null, el('b', { text: `${a.name} · 확인 기다리는 중` }), el('p', { text: a.by ? `${a.by}님이 추천했어. ${route(a)}` : route(a) })), L.button('신청 거두기', async () => done(await api().cancel(a.id), '신청을 거뒀어.'), { cls: 'btn btn-ghost btn-sm' }));
    const apply = bare ? null : L.button(v.boss ? '내 자리 정하기' : v.seats.length ? '다른 곳에도 가입' : '가입 요청하기', () => K.joinForm(), { cls: `btn btn-sm${v.seats.length || v.asks.length || v.boss ? '' : ' btn-primary'}`, name: 'plus' });
    const ticket = v.modern && !v.boss && !bare ? L.button('초대 코드가 있어', () => K.codeForm(), { cls: 'btn btn-ghost btn-sm' }) : null;
    const mine = card('내 자리', el('div', { className: 'og-acts' }, ticket, apply), v.boss ? el('div', { className: 'og-seat' }, icon('shield', 18), el('div', null, el('b', { text: '관리자' }), el('p', { text: '모든 과제가 보이고, 조직장 신청을 확인하고, 조직도를 고쳐.' }))) : null,
      v.seats.map(seat), v.asks.map(wait), v.seats.length || v.asks.length || v.boss ? null : help('아직 자리가 없어서 내가 만든 과제만 보여. 오른쪽 조직도에서 내 파트를 찾아 "가입 요청"을 눌러 줘.'));
    const [now, later] = [S.asks.filter((a) => a.due !== false), S.asks.filter((a) => a.due === false)];
    const rest = later.length ? el('details', { className: 'og-later' }, el('summary', { text: `다른 분이 먼저 보는 신청 ${later.length}건` }), later.map(askRow)) : null;
    L.fill(box, el('div', { className: 'og-page' }, v.stale ? el('p', { className: 'og-stale', text: '서버에 이어지지 않아서 마지막으로 본 모습이야.' }) : null,
      bare && v.boss ? el('div', { className: 'og-first' }, el('div', null, el('b', { text: '먼저 그룹과 파트를 만들어 줘' }), el('p', { text: '만들어 두면 팀원이 자기 자리를 신청할 수 있어.' })), L.button('조직도 만들기', editTree, { cls: 'btn btn-primary', name: 'plus' })) : null,
      answers && S.asks.length ? card(now.length ? `답할 신청 ${now.length}건` : '들어온 신청', null, now.map(askRow), rest || []) : null,
      L.orgGlance.card(v, S.projects),
      el('div', { className: 'og-cols' }, el('div', null, mine, answers ? card(v.boss ? '모든 사람' : '우리 조직 사람', null, K.peopleCard()) : null),
        card('조직도', v.boss && !bare ? L.button('조직도 고치기', editTree, { name: 'pencil' }) : null, tree(), help('✓가 있는 곳의 과제가 나에게 보여.')))));
    box.querySelector('.og-page').scrollTop = top;
  }

  // 자리가 아직 없을 때 창 위에 두는 띠
  function band() {
    const box = $('org-band');
    const show = on() && !S.view.boss && !S.view.seats.length;
    box.classList.toggle('hidden', !show);
    if (!show) { box.replaceChildren(); return; }
    const wait = S.view.asks[0];
    box.replaceChildren(...[el('span', { text: wait ? `${wait.name} 자리를 확인받는 중이야. 확인되면 그 조직의 과제가 보여.` : '아직 내 자리가 없어서 내가 만든 과제만 보여. 내 파트에 들어가면 같은 파트의 과제가 보여.' }),
      !wait && S.view.modern ? L.button('초대 코드가 있어', async () => { await L.goTab('org'); K.codeForm(); }, { cls: 'btn btn-ghost btn-sm' }) : null,
      L.button(wait ? '보기' : '가입 요청하기', async () => { await L.goTab('org'); if (!wait) await K.joinForm(); }, { cls: 'btn btn-sm' })].filter(Boolean));
  }

  // ── 과제와 글의 보이는 곳 ──
  async function move(id, now, to, after) {
    const narrower = now && above(to).some((u) => u.id === now); // 옆 조직으로 옮기는 것도 새로 보는 사람이 생긴다
    if (!narrower && !(await L.ask({ title: `${reach(to)}에 보여 줄까?`.replace('만에', '에만'), text: '지금까지 쌓인 기록도 함께 보여. 나중에 다시 좁힐 수는 있지만, 이미 본 것은 거둘 수 없어.', yes: '보여 줄래' }))) return;
    const r = await api().move(id, to);
    L.toast(r.ok ? `이제 ${reach(to).replace(/만$/, '에만').replace(/전체$/, '전체에')} 보여.` : L.failed(r), r.ok ? undefined : 'error');
    if (r.ok) after?.();
  }
  const K = L.orgKit = { S, HEAD, api, unit, above, kids, label, reach, meaning, route, invites, done, load, card, help }; // 나머지 조직 화면(org-join.js, org-people.js, manage.js)이 함께 쓴다
  L.org = {
    load, on,
    async show() { S.open = true; $('org').replaceChildren(...(S.view ? [] : [help('읽는 중이야.')])); if (S.view?.ok) paint(); await load(true); },
    hide() { S.open = false; },
    // 과제 머리에 붙는 "보이는 곳". 바꿀 수 있으면 단추, 아니면 글자다
    place(id, place, after) {
      if (!on() || !place) return null;
      const text = reach(place.id);
      if (!place.can || !S.view.choices.length) return el('span', { className: 'fact', title: place.id ? '만든 사람이나 위의 조직장이 바꿀 수 있어' : '자리를 받으면 그 조직에 보여' }, el('b', { text: '보이는 곳' }), ` ${text}`);
      return L.button(`보이는 곳 ${text}`, (e, b) => L.menu(b, S.view.choices.map((c) => ({ label: `${reach(c.id)}${c.id === place.id ? ' (지금)' : ''}`, name: c.id === place.id ? 'check' : undefined, run: () => (c.id === place.id ? null : move(id, place.id, c.id, after)) }))), { cls: 'btn btn-sm og-place', name: 'team', title: '누가 볼 수 있는지 바꾸기' });
    },
    // 이슈 상세에 붙인다. 이슈의 보이는 곳은 목록에 없어 따로 물어본다
    async issue(issue, box) {
      const draw = async () => { const r = on() ? await api().place(`issues/${issue.authorId}/${issue.id}`) : null; const node = r?.ok ? L.org.place(r.id, r.place, draw) : null; box.replaceChildren(...(node ? [node] : [])); };
      await draw();
    },
    // 새 과제를 만들 때 고르는 칸. 고를 것이 없으면 null
    field() {
      if (!on()) return null;
      const all = S.view.choices;
      if (!all.length) return { node: help('아직 자리가 없어서 나만 보여. 자리를 받으면 그 조직에 저절로 보여.'), value: () => undefined };
      const input = L.pick(Object.fromEntries(all.map((c) => [c.id, reach(c.id)])), all[0].id);
      return { node: L.field('누가 볼까?', input, '나중에 과제 화면에서 바꿀 수 있어.'), value: () => input.value };
    }
  };
  let soon = 0;
  root.cemong.on('data:changed', (p) => { if (p?.kind !== 'ledger') return; clearTimeout(soon); soon = setTimeout(() => void load(), 200); });
})(window);
