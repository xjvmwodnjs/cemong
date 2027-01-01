/* 조직 탭: 내 자리와 신청, 답할 신청, 조직도, 아래 사람. 과제의 "보이는 곳"과 자리가 없을 때의 띠도 여기서 그린다.
   누가 무엇을 할 수 있는지는 서버가 정한다(docs/ORG.md). 여기서는 할 수 없는 단추를 보이지 않을 뿐이다 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const api = () => root.cemong.org;
  const $ = (id) => document.getElementById(id);
  const S = { view: null, asks: [], people: [], open: false, turn: 0 };
  const HEAD = { 팀: '팀장', 그룹: '그룹장', 파트: '파트장' };
  const MANY = 12; // 아래 사람이 이보다 많으면 찾는 칸을 함께 보인다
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
    return u.kind === '파트' ? '우리 파트의 과제와, 그룹이나 팀 전체에 연 과제가 보여.' : `${u.name} 전체에 연 과제와, 팀 전체에 연 과제가 보여.`;
  }
  const judge = (role) => (role === 'member' ? '그 파트의 파트장, 위의 조직장, 중앙 담당자 가운데 한 분이 확인해.' : '조직장과 스태프 자리는 중앙 담당자가 확인해.');

  // ── 읽기 ──
  async function load(fresh = false) {
    if (!api()) return;
    const turn = S.turn += 1;
    const view = await api().view(fresh);
    const answers = view.ok && view.on && (view.boss || view.leads?.length);
    const [asks, people] = answers && (S.open || fresh) ? await Promise.all([api().asks(), api().people()]) : [null, null];
    if (turn !== S.turn) return;
    S.view = view;
    if (!answers) { S.asks = []; S.people = []; } else { if (asks?.ok) S.asks = asks.items; if (people?.ok) S.people = people.items; }
    const show = view.ok && (view.on || view.boss);
    $('tab-org').classList.toggle('hidden', !show);
    $('org-count').textContent = view.on && view.waiting ? String(view.waiting) : '';
    band();
    if (S.open) { if (show) paint(); else void L.goTab('projects'); }
  }
  const done = async (r, text, { sync = false } = {}) => {
    L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error');
    if (r.ok) { await load(true); if (sync) void L.api.sync(); }
    return r.ok;
  };

  // ── 신청하기 ──
  function askForm() {
    const v = S.view;
    const of = (kind) => v.units.filter((u) => u.kind === kind);
    const names = (list, text = (u) => label(u.id)) => list.map((u) => [u.id, text(u)]);
    const team = v.units.find((u) => !u.up);
    const ROLES = [
      { id: 'member', role: 'member', name: '과제담당자', units: [...names(of('파트')), ...names(of('그룹'), (u) => `${u.name} (파트 없이)`)] },
      { id: 'part', role: 'lead', name: '파트장', units: names(of('파트')) },
      { id: 'group', role: 'lead', name: '그룹장', units: names(of('그룹')) },
      { id: 'team', role: 'lead', name: '팀장', units: names([team]) },
      { id: 'staff', role: 'staff', name: '스태프', units: names([team]) }
    ].filter((r) => r.units.length);
    if (!of('그룹').length) { L.toast('아직 그룹과 파트가 없어. 중앙 담당자가 조직도를 만들면 신청할 수 있어.', 'warn'); return; }
    let picked = ROLES[0];
    const where = el('div', { className: 'field' });
    const tell = el('p', { className: 'og-tell', 'aria-live': 'polite' });
    let select = null;
    const say = () => { tell.replaceChildren(el('b', { text: meaning({ unit: select.value, role: picked.role }) }), el('span', { text: judge(picked.role) })); };
    function choose(r) {
      picked = r;
      select = L.pick(Object.fromEntries(r.units), r.units[0][0], { 'aria-label': '조직' });
      select.addEventListener('change', say);
      where.replaceChildren(el('span', { className: 'field-label', text: '어느 조직이야?' }), select);
      where.classList.toggle('hidden', r.units.length < 2);
      say();
    }
    const radios = el('div', { className: 'og-roles', role: 'radiogroup', 'aria-label': '역할' }, ROLES.map((r, i) => {
      const c = el('input', { type: 'radio', name: 'og-role', checked: i === 0, 'data-first': i === 0 ? '' : undefined });
      c.addEventListener('change', () => choose(r));
      return el('label', { className: 'og-role' }, c, el('span', { text: r.name }));
    }));
    choose(picked);
    const word = el('input', { className: 'input', maxlength: '200', placeholder: '예: 이번 달에 옮겨 왔어요' });
    const also = el('input', { type: 'checkbox' });
    const save = L.button('신청하기', async () => {
      const r = await api().ask({ unit: select.value, role: picked.role, word: word.value.trim(), also: also.checked });
      if (await done(r, '신청했어! 확인되면 알려 줄게.')) { L.act('success'); s.close(); }
    }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: '자리 신청하기', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, el('div', { className: 'field' }, el('span', { className: 'field-label', text: '나는' }), radios), where, tell, L.field('한마디 (안 적어도 돼)', word),
        v.seats.length ? el('label', { className: 'check' }, also, el('span', { text: '지금 자리도 그대로 두기 (겸임)' })) : null,
        help('정말 본인인지 알 수 있게, 확인하는 분에게 로그인 이름이 함께 보여. 답이 끝나면 지워져.')) });
  }

  // ── 답할 신청 ──
  function askRow(a) {
    const say = async (yes) => done(await api().answer(a.id, yes), yes ? `확인했어! 이제 ${a.name} 자리야.` : '거절했어.');
    return el('div', { className: 'og-ask' }, el('div', { className: 'og-ask-main' }, el('b', { text: a.alias || '별명을 아직 안 정한 사람' }), el('span', { className: 'og-login', text: a.login }),
      el('p', null, '신청한 자리 ', el('strong', { text: a.name }), a.now.length ? ` · 지금은 ${a.now.join(', ')}${a.also ? ' (그대로 두고 겸임)' : ''}` : ' · 지금은 자리 없음'),
      a.word ? el('p', { className: 'og-word', text: `“${a.word}”` }) : null),
    el('div', { className: 'og-acts' }, L.button('거절', () => say(false)), L.button('확인', () => say(true), { cls: 'btn btn-sm btn-primary', name: 'check' })));
  }

  // ── 조직도 ──
  function tree() {
    const mine = (id) => S.view.seats.filter((s) => s.unit === id);
    const node = (u) => el('li', null, el('div', { className: `og-unit${sees(u.id) ? ' is-lit' : ''}` }, sees(u.id) ? icon('check', 13) : null, el('small', { text: u.kind }), el('b', { text: u.name }), mine(u.id).map((s) => el('i', { text: s.role === 'member' ? '내 자리' : `내 자리 · ${s.role === 'staff' ? '스태프' : u.lead}` }))),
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

  // ── 아래 사람 ──
  let words = '';
  function peopleCard() {
    const rows = el('div', { className: 'og-people' });
    const order = S.view.units.map((u) => u.id);
    const draw = () => {
      const hit = S.people.filter((p) => !words || root.CEmongSeek.hits([p.alias, p.name], words)).sort((a, b) => order.indexOf(a.unit) - order.indexOf(b.unit) || (a.role === 'member') - (b.role === 'member') || a.alias.localeCompare(b.alias, 'ko'));
      rows.replaceChildren(...(hit.length ? hit.map((p) => el('div', { className: 'og-person' }, el('b', { text: p.alias || '아직 CE몽을 안 켠 사람' }), el('span', { text: p.name }),
        p.me ? el('small', { text: '나' }) : L.button('자리 거두기', async () => {
          if (!(await L.ask({ title: `${p.alias || '이 사람'}의 자리를 거둘까?`, text: `${p.name} 자리가 없어져서, 본인이 만든 과제만 보이게 돼. 다시 신청하면 돌려줄 수 있어.`, yes: '거둘래', danger: true }))) return;
          await done(await api().remove(p.id), '자리를 거뒀어.');
        }, { cls: 'btn btn-ghost btn-sm' }))) : [help(words ? '맞는 사람이 없어.' : '아직 아무도 없어.')]));
    };
    const find = S.people.length > MANY ? el('input', { type: 'search', className: 'input', value: words, placeholder: '별명이나 조직으로 찾기', 'aria-label': '사람 찾기' }) : null;
    find?.addEventListener('input', () => { words = find.value.trim(); draw(); });
    if (!find) words = '';
    draw();
    return [find, rows];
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
    const seat = (s) => el('div', { className: 'og-seat' }, icon('user', 18), el('div', null, el('b', { text: s.name }), el('p', { text: meaning(s) })));
    const wait = (a) => el('div', { className: 'og-seat is-wait' }, icon('history', 18), el('div', null, el('b', { text: `${a.name} · 확인 기다리는 중` }), el('p', { text: judge(a.role) })), L.button('신청 거두기', async () => done(await api().cancel(a.id), '신청을 거뒀어.'), { cls: 'btn btn-ghost btn-sm' }));
    const apply = bare ? null : L.button(v.seats.length ? '다른 자리 신청' : '자리 신청하기', askForm, { cls: `btn btn-sm${v.seats.length || v.asks.length || v.boss ? '' : ' btn-primary'}`, name: 'plus' });
    const mine = card('내 자리', apply, v.boss ? el('div', { className: 'og-seat' }, icon('shield', 18), el('div', null, el('b', { text: '중앙 담당자' }), el('p', { text: '모든 과제가 보이고, 조직장 신청을 확인하고, 조직도를 고쳐.' }))) : null,
      v.seats.map(seat), v.asks.map(wait), v.seats.length || v.asks.length || v.boss ? null : help('아직 자리가 없어서 내가 만든 과제만 보여. 내 파트와 역할을 신청해 줘.'));
    L.fill(box, el('div', { className: 'og-page' }, v.stale ? el('p', { className: 'og-stale', text: '서버에 이어지지 않아서 마지막으로 본 모습이야.' }) : null,
      bare && v.boss ? el('div', { className: 'og-first' }, el('div', null, el('b', { text: '먼저 그룹과 파트를 만들어 줘' }), el('p', { text: '만들어 두면 팀원이 자기 자리를 신청할 수 있어.' })), L.button('조직도 만들기', editTree, { cls: 'btn btn-primary', name: 'plus' })) : null,
      answers && S.asks.length ? card(`답할 신청 ${S.asks.length}건`, null, S.asks.map(askRow)) : null,
      el('div', { className: 'og-cols' }, el('div', null, mine, answers ? card(v.boss ? '모든 사람' : '우리 조직 사람', null, peopleCard()) : null),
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
    box.replaceChildren(el('span', { text: wait ? `${wait.name} 자리를 확인받는 중이야. 확인되면 그 조직의 과제가 보여.` : '아직 내 자리가 없어서 내가 만든 과제만 보여. 내 파트를 알려 줘.' }),
      L.button(wait ? '보기' : '자리 신청하기', async () => { await L.goTab('org'); if (!wait) askForm(); }, { cls: 'btn btn-sm' }));
  }

  // ── 과제와 글의 보이는 곳 ──
  async function move(id, now, to, after) {
    const narrower = now && above(to).some((u) => u.id === now); // 옆 조직으로 옮기는 것도 새로 보는 사람이 생긴다
    if (!narrower && !(await L.ask({ title: `${reach(to)}에 보여 줄까?`.replace('만에', '에만'), text: '지금까지 쌓인 기록도 함께 보여. 나중에 다시 좁힐 수는 있지만, 이미 본 것은 거둘 수 없어.', yes: '보여 줄래' }))) return;
    const r = await api().move(id, to);
    L.toast(r.ok ? `이제 ${reach(to).replace(/만$/, '에만').replace(/전체$/, '전체에')} 보여.` : L.failed(r), r.ok ? undefined : 'error');
    if (r.ok) after?.();
  }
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
