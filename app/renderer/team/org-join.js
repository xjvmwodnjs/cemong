/* 조직에 들어오는 두 길: 내가 가입을 요청하거나(가까운 조직장이 확인), 조직장이 보낸 초대 코드를 넣거나. 규칙은 docs/ORG.md 2, 5절 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const K = L.orgKit;
  const { S, HEAD, help } = K;
  const api = () => root.cemong.org;
  const lead = () => root.cemong.lead;
  const copy = async (text, done) => { const r = await root.cemong.app.copy(text); L.toast(r?.ok === false ? L.failed(r) : done, r?.ok === false ? 'error' : undefined); return r?.ok !== false; };
  // 조직을 고르는 칸. 아래 조직은 들여 쓴다
  function units(only, value) {
    const list = S.view.units.filter((u) => !u.up);
    const line = (u) => [u, ...K.kids(u.id).flatMap(line)];
    return L.pick(Object.fromEntries(list.flatMap(line).filter(only).map((u) => [u.id, `${'　'.repeat(K.above(u.id).length - 1)}${K.label(u.id)}`])), value, { 'aria-label': '조직' });
  }
  function radios(name, items, onPick) {
    return el('div', { className: 'og-roles', role: 'radiogroup', 'aria-label': name }, items.map((r, i) => {
      const c = el('input', { type: 'radio', name: `og-${name}`, checked: i === 0, 'data-first': i === 0 ? '' : undefined });
      c.addEventListener('change', () => onPick(r));
      return el('label', { className: 'og-role' }, c, el('span', { text: r.name }));
    }));
  }

  // ── 가입 요청 ──
  async function joinForm(start) {
    const v = S.view;
    if (v.units.length < 2) { L.toast('아직 그룹과 파트가 없어. 관리자가 조직도를 만들면 신청할 수 있어.', 'warn'); return; }
    let at;
    try {
      const r = await root.cemong.entry?.suggest?.(v.units.map(({ id, name }) => ({ id, name })));
      if (r?.ok) at = r.at;
    } catch { /* 추천을 읽지 못해도 직접 고를 수 있다. */ }
    const suggested = v.units.find((u) => u.id === at?.unit)?.id;
    const first = start || suggested || (v.units.find((u) => u.kind === '파트') || v.units.find((u) => u.up)).id;
    const select = units(() => true, first);
    const box = el('div', { className: 'field' });
    const tell = el('p', { className: 'og-tell', 'aria-live': 'polite' });
    let role = 'member';
    const say = () => { const at = { unit: select.value, role }; tell.replaceChildren(el('b', { text: K.meaning(at) }), el('span', { text: v.boss ? '관리자라서 기다리지 않고 바로 정해져.' : K.route(at) })); };
    function draw() {
      const u = K.unit(select.value);
      const items = [{ role: 'member', name: u.kind === '파트' ? '과제담당자' : u.kind === '그룹' ? '담당자 (파트 없이)' : '담당자 (그룹 없이)' }, { role: 'lead', name: HEAD[u.kind] }, ...(u.up ? [] : [{ role: 'staff', name: '스태프' }])];
      role = 'member';
      box.replaceChildren(el('span', { className: 'field-label', text: '나는' }), radios('나는', items, (r) => { role = r.role; say(); }));
      say();
    }
    select.addEventListener('change', draw);
    draw();
    const word = el('input', { className: 'input', maxlength: '200', placeholder: '예: 이번 달에 옮겨 왔어요' });
    let also = false;
    const keep = v.seats.length ? el('div', { className: 'field' }, el('span', { className: 'field-label', text: `지금 자리(${v.seats.map((s) => s.name).join(', ')})는` }), radios('지금 자리', [{ name: '옮길래', also: false }, { name: '그대로 두고 둘 다 할래', also: true }], (r) => { also = r.also; })) : null;
    const save = L.button(v.boss ? '정하기' : '가입 요청 보내기', async () => {
      const r = await api().ask({ unit: select.value, role, word: word.value.trim(), also });
      if (await K.done(r, r.done ? '자리를 정했어!' : '보냈어! 확인되면 알려 줄게.', { sync: r.done === true })) { L.act('success'); s.close(); }
    }, { cls: 'btn btn-primary' });
    const dept = at?.dept || '';
    const syllable = dept.charCodeAt(dept.length - 1) - 0xac00;
    const final = syllable >= 0 && syllable < 11172 ? syllable % 28 : 0;
    const suggestion = dept ? help(`회사 정보에는 ${dept}${final && final !== 8 ? '으로' : '로'} 나와. 다르면 바꿔 줘.`) : null;
    const s = L.sheet({ title: v.boss ? '내 자리 정하기' : start ? `${K.label(start)}에 가입 요청` : '어디에서 일해?', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, L.field('조직', select), suggestion, box, tell, keep, v.boss ? null : L.field('한마디 (안 적어도 돼)', word),
        v.boss ? null : help('정말 본인인지 알 수 있게, 확인하는 분에게 로그인 이름이 함께 보여. 답이 끝나면 지워져.')) });
  }

  // ── 초대 코드 넣기. 대화창에 붙여 넣어도 똑같이 된다 ──
  function codeForm() {
    const input = el('input', { className: 'input og-code-in', maxlength: '200', placeholder: 'CE-XXXXX-XXXXX', autocomplete: 'off', spellcheck: 'false', 'aria-label': '초대 코드' });
    const tell = el('div', { 'aria-live': 'polite' });
    let found = null;
    const go = L.button('확인', async () => {
      const text = /CE[-\s]?[0-9A-Z]{5}[-\s]?[0-9A-Z]{5}/i.exec(input.value)?.[0] || input.value.trim(); // 초대장을 통째로 붙여도 된다
      const r = await lead().peek(text);
      found = null;
      if (!r.ok) { tell.replaceChildren(el('p', { className: 'og-tell is-bad', text: L.failed(r) })); return; }
      if (r.here) { tell.replaceChildren(el('p', { className: 'og-tell' }, el('b', { text: `이미 ${r.name}에 있어.` }))); return; }
      found = text;
      const enter = (label, also, main) => L.button(label, async () => {
        const x = await lead().join({ code: found, also });
        if (await K.done(x, x.admin ? '이제 관리자야!' : `들어왔어! 이제 ${x.name}의 과제가 보여.`)) { L.act('success'); s.close(); }
      }, { cls: `btn${main ? ' btn-primary' : ''}` });
      tell.replaceChildren(el('p', { className: 'og-tell' }, el('b', { text: r.admin ? '관리자가 되는 코드야.' : `${r.name} 초대야.` }), el('span', { text: r.admin ? '받으면 팀의 모든 과제가 보이고, 조직장과 다른 관리자를 정할 수 있어.' : '들어가면 그곳의 과제가 나에게 보이고, 아직 나만 보던 내 과제도 그곳에 보여.' })),
        el('div', { className: 'og-acts' }, r.seated ? [enter('이곳으로 옮길래', false, true), enter('지금 자리도 둘래', true)] : [enter(r.admin ? '받을래' : '들어갈래', false, true)]));
    }, { cls: 'btn btn-primary' });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go.click(); } });
    const s = L.sheet({ title: '초대 코드 넣기', foot: [L.button('닫기', () => s.close(), { cls: 'btn' }), go],
      body: el('div', { className: 'pr-form' }, L.field('받은 초대장이나 코드', input, '초대장을 통째로 붙여 넣어도 돼. CE몽의 대화창에 붙여 넣어도 똑같이 들어와.'), tell) });
  }

  // ── 초대하기(조직장과 관리자) ──
  const MANY = { 1: '한 사람', 10: '10명까지', 30: '30명까지', 200: '200명까지' };
  const DAYS = { 1: '내일까지', 7: '일주일', 30: '한 달' };
  // 만든 초대장을 보여 준다. 통째로 복사해서 보내면 된다
  const ticket = (r, more) => el('div', { className: 'og-ticket' }, el('div', null, el('small', { text: r.name }), el('b', { className: 'og-code', text: r.code }), el('p', { text: `${r.last}까지 · ${r.left}명 더 들어올 수 있어` })), el('div', { className: 'og-acts' }, more, L.button('초대장 복사', () => copy(r.text, '초대장을 복사했어. 메신저나 메일에 붙여 넣어 보내 줘!'), { cls: 'btn btn-sm btn-primary', name: 'copy' })));
  function inviteForm(start) {
    const can = (u) => K.invites(u.id);
    const first = start || (S.view.units.find((u) => can(u) && u.kind === '파트') || S.view.units.find(can)).id;
    const select = units(can, first);
    const [many, days] = [L.pick(MANY, '30'), L.pick(DAYS, '7')];
    const made = el('div', { 'aria-live': 'polite' });
    const live = el('div', { className: 'og-live' });
    async function list() {
      const r = await lead().codes();
      const rows = r.ok ? r.items : [];
      live.replaceChildren(...(rows.length ? [el('h3', { text: '아직 쓸 수 있는 초대' }), ...rows.map((c) => el('div', { className: 'og-person' }, el('b', { text: c.name }), el('span', { text: `${c.last}까지 · ${c.left}명 더${c.me ? '' : ` · ${c.by || '다른 분'}이 만듦`}` }),
        c.text ? L.button('복사', () => copy(c.text, '초대장을 복사했어.'), { cls: 'btn btn-ghost btn-sm' }) : null,
        L.button('지우기', async () => { const x = await lead().uncode(c.id); L.toast(x.ok ? '이제 그 코드로는 못 들어와.' : L.failed(x), x.ok ? undefined : 'error'); made.replaceChildren(); await list(); }, { cls: 'btn btn-ghost btn-sm' })))] : []));
    }
    const go = L.button('초대장 만들기', async () => {
      const r = await lead().code({ unit: select.value, many: Number(many.value), days: Number(days.value) });
      if (!r.ok) { L.toast(L.failed(r), 'error'); return; }
      made.replaceChildren(ticket(r)); L.act('success');
      await list();
    }, { cls: 'btn btn-primary', name: 'mail' });
    const s = L.sheet({ title: '초대하기', foot: [L.button('닫기', () => s.close(), { cls: 'btn' }), go],
      body: el('div', { className: 'pr-form' }, help('초대장을 메신저나 메일로 보내면, 받은 사람이 CE몽 대화창에 붙여 넣기만 하면 들어와. 기다리지 않고 담당자 자리가 생겨.'),
        L.field('어디로 부를까?', select), el('div', { className: 'og-two' }, L.field('몇 명까지?', many), L.field('언제까지?', days)), made, live) });
    void list();
  }
  Object.assign(K, { joinForm, codeForm, inviteForm, units, copy, icon });
})(window);
