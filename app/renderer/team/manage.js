/* 관리 탭(관리자에게만): "내가 없어도 돌아갈까?" 점검표, 관리자 정하기와 내려놓기, 후임에게 넘기기, 들어오는 키, 최근 바뀐 일. 규칙은 docs/ORG.md 6절.
   점검표의 내용은 app/main/ledger/lead.js의 gaps()가 정하고, 여기서는 줄로 그린다 */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const K = L.orgKit;
  const { card, help } = K;
  const lead = () => root.cemong.lead;
  const $ = (id) => document.getElementById(id);
  const HOW = { bad: ['alert', '먼저 할 것'], warn: ['alert', '챙길 것'], hand: ['help', '눈으로 확인'], ok: ['check', ''] };
  const ORDER = ['bad', 'warn', 'hand'];
  const NEWS = 8; // 최근 바뀐 일을 처음에 보이는 만큼
  const S = { open: false, turn: 0, seen: false, entryBoss: false };
  const nameOf = (p) => p.alias || '별명을 아직 안 정한 사람';
  const say = (r, text) => { L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error'); return r.ok; };
  const done = async (r, text) => { if (say(r, text)) { await K.load(true); await draw(); } return r.ok; };

  // ── 사람 고르기. 조직에 자리가 있는 사람이 먼저, 그다음이 기록을 적은 적이 있는 사람 ──
  async function folks(seatsOnly) {
    const [seats, writers] = await Promise.all([K.S.view?.on ? root.cemong.org.people() : { ok: true, items: [] }, seatsOnly ? { ok: true, items: [] } : L.api.people()]);
    const out = new Map();
    for (const p of seats.ok ? seats.items : []) if (!p.me && !out.has(p.alias || p.id)) out.set(p.alias || p.id, { id: p.id, alias: p.alias, note: p.name, boss: p.boss });
    for (const p of writers.ok ? writers.items : []) if (!p.me && !out.has(p.alias)) out.set(p.alias, { id: p.id, alias: p.alias, note: '' });
    return [...out.values()];
  }
  function chooser(list, none) {
    const rows = el('div', { className: 'mg-pick', role: 'radiogroup', 'aria-label': '사람' });
    let picked = null;
    const find = el('input', { type: 'search', className: 'input', placeholder: '별명이나 조직으로 찾기', 'aria-label': '사람 찾기' });
    const paint = () => {
      const words = find.value.trim();
      const hit = list.filter((p) => !words || root.CEmongSeek.hits([p.alias, p.note], words)).slice(0, 60);
      rows.replaceChildren(...(hit.length ? hit.map((p) => {
        const c = el('input', { type: 'radio', name: 'mg-who', checked: picked === p });
        c.addEventListener('change', () => { picked = p; });
        return el('label', { className: 'mg-one' }, c, el('b', { text: nameOf(p) }), el('span', { text: p.note }));
      }) : [help(list.length ? '맞는 사람이 없어.' : none)]));
    };
    find.addEventListener('input', paint);
    paint();
    return { node: el('div', { className: 'field' }, list.length > 8 ? find : null, rows), value: () => picked };
  }

  // ── 관리자 ──
  async function addAdmin() {
    const who = chooser((await folks()).filter((p) => !p.boss), '아직 고를 사람이 없어. CE몽을 켜서 팀 보관함에 이어진 사람이 여기에 나타나.');
    const save = L.button('관리자로 정하기', async () => {
      const p = who.value();
      if (!p) { L.toast('누구를 정할지 골라 줘.', 'warn'); return; }
      if (await done(await lead().admin({ id: p.id, name: p.alias }), `이제 ${nameOf(p)}님도 관리자야!`)) { L.act('success'); s.close(); }
    }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: '관리자 더하기', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, help('관리자는 팀의 모든 과제를 보고, 조직장과 다른 관리자를 정하고, 조직도를 고쳐. 둘이나 셋이면 한 분이 자리를 비워도 괜찮아.'), who.node) });
  }
  async function dropAdmin(a) {
    const title = a.me ? '관리자를 내려놓을까?' : `${nameOf(a)}님을 관리자에서 내릴까?`;
    if (!(await L.ask({ title, text: a.me ? '조직 관리와 이 탭이 사라지고, 내 자리에서 보이는 과제만 남아. 다시 맡으려면 다른 관리자가 정해 줘야 해.' : '조직의 자리는 그대로 있어. 언제든 다시 정할 수 있어.', yes: a.me ? '내려놓을래' : '내릴래', danger: true }))) return;
    await done(await lead().unadmin(a.id), a.me ? '관리자를 내려놨어. 그동안 고생했어!' : '이제 관리자가 아니야.');
  }
  const adminRow = (a, alone) => el('div', { className: 'og-person' }, el('b', { text: nameOf(a) }), el('span', null, a.from === 'config' ? '서버의 설정 파일에서 정한 사람' : a.at ? `${a.at}부터` : '', a.me ? el('i', { className: 'og-tag is-soft', text: '나' }) : null),
    alone ? null : L.button(a.me ? '내려놓기' : '내리기', () => dropAdmin(a), { cls: 'btn btn-ghost btn-sm' }));

  // ── 후임에게 넘기기 ──
  async function handover() {
    const who = chooser(await folks(true), '아직 조직에 자리가 있는 사람이 없어. 후임이 먼저 조직에 들어와야 해.');
    const mine = (K.S.view.seats || []).filter((x) => x.role !== 'member').map((x) => `${x.name} 자리`);
    let leave = false;
    const stay = el('div', { className: 'og-roles', role: 'radiogroup', 'aria-label': '나는' }, [['당분간 같이 할래', false], ['넘기고 내려올래', true]].map(([text, value], i) => {
      const c = el('input', { type: 'radio', name: 'mg-leave', checked: i === 0 });
      c.addEventListener('change', () => { leave = value; });
      return el('label', { className: 'og-role' }, c, el('span', { text }));
    }));
    const go = L.button('넘기기', async () => {
      const p = who.value();
      if (!p) { L.toast('누구에게 넘길지 골라 줘.', 'warn'); return; }
      if (leave && !(await L.ask({ title: `${nameOf(p)}님에게 넘기고 내려올까?`, text: '넘긴 뒤에는 나에게 이 탭이 안 보여. 다시 맡으려면 그분이 정해 줘야 해.', yes: '넘기고 내려올래', danger: true }))) return;
      if (await done(await lead().handover({ id: p.id, leave }), leave ? `${nameOf(p)}님에게 모두 넘겼어. 그동안 고생했어!` : `${nameOf(p)}님에게 넘겼어. 이제 둘이 같이 봐.`)) { L.act('success'); s.close(); }
    }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: '후임에게 넘기기', foot: [L.button('그만', () => s.close(), { cls: 'btn' }), go],
      body: el('div', { className: 'pr-form' }, el('div', { className: 'field' }, el('span', { className: 'field-label', text: '누구에게?' }), who.node),
        el('p', { className: 'og-tell' }, el('b', { text: `넘어가는 것: ${['관리자', ...mine].join(', ')}` }), el('span', { text: '과제와 기록은 팀 보관함에 그대로 있어서 따로 옮길 것이 없어.' })),
        el('div', { className: 'field' }, el('span', { className: 'field-label', text: '나는' }), stay),
        help('앱 밖에 있는 것은 따로 챙겨 줘: 서버를 켜고 끄는 법, 새 버전에 서명하는 열쇠, 개발 키트. 점검표의 "눈으로 확인"에 모아 뒀어.')) });
  }

  // ── 점검표 ──
  const GO = { admin: ['관리자 더하기', () => addAdmin()], org: ['조직 보기', () => L.goTab('org')], projects: ['과제 보기', () => L.goTab('projects')] };
  const mark = async (x, yes) => { const r = await lead().check(x.id, yes); if (say(r, yes ? '좋아, 하나 챙겼어!' : '다시 볼 것으로 돌려놨어.')) await draw(r); };
  function checkRow(x) {
    const [name, tag] = HOW[x.how];
    const act = GO[x.go];
    return el('li', { className: `mg-check is-${x.how}` }, icon(name, 17), el('div', null, tag ? el('small', { text: tag }) : null, el('b', { text: x.how === 'hand' ? `${x.title}?` : x.title }), x.text ? el('p', { text: x.text }) : null),
      x.how === 'hand' ? L.button('확인했어', () => mark(x, true)) : x.hand ? L.button('되돌리기', () => mark(x, false), { cls: 'btn btn-ghost btn-sm' }) : act && x.how !== 'ok' ? L.button(act[0], act[1]) : null);
  }
  function checklist(r) {
    if (!r.ok) return card('내가 없어도 돌아갈까?', null, help(L.failed(r)));
    const [good, todo] = [r.items.filter((x) => x.how === 'ok'), r.items.filter((x) => x.how !== 'ok').sort((a, b) => ORDER.indexOf(a.how) - ORDER.indexOf(b.how))];
    const all = r.items.length;
    const bar = el('progress', { className: 'mg-bar', max: String(all), value: String(good.length), 'aria-label': '점검표 진행' });
    return card('내가 없어도 돌아갈까?', el('b', { className: 'mg-count', text: `${all}개 가운데 ${good.length}개 됐어` }), bar,
      todo.length ? el('ul', { className: 'mg-list' }, todo.map(checkRow)) : help('모두 챙겼어. 누가 자리를 비워도 팀이 그대로 쓸 수 있어!'),
      good.length ? el('details', { className: 'og-later' }, el('summary', { text: `잘 되어 있는 것 ${good.length}개` }), el('ul', { className: 'mg-list' }, good.map(checkRow))) : null);
  }

  // ── 키로 들어오는 서버 ──
  function keyForm() {
    const label = el('input', { className: 'input', maxlength: '40', placeholder: '예: 공정 담당' });
    const unit = K.S.view?.on ? K.units(() => true, (K.S.view.units.find((u) => u.kind === '파트') || K.S.view.units[0])?.id) : null;
    const made = el('div', { 'aria-live': 'polite' });
    const go = L.button('키 만들기', async () => {
      if (!label.value.trim()) { L.toast('누구의 키인지 적어 줘.', 'warn'); label.focus(); return; }
      const r = await lead().key({ label: label.value, unit: unit?.value || '' });
      if (!say(r, '키를 만들었어!')) return;
      made.replaceChildren(el('div', { className: 'og-ticket' }, el('div', null, el('b', { text: `${label.value.trim()}의 초대장` }), el('p', { text: '이 창을 닫으면 키를 다시 볼 수 없어. 지금 복사해서 본인에게만 보내 줘.' })), el('div', { className: 'og-acts' }, L.button('초대장 복사', () => K.copy(r.text, '초대장을 복사했어. 본인에게만 보내 줘!'), { cls: 'btn btn-sm btn-primary', name: 'copy' }))));
      label.value = '';
      await draw();
    }, { cls: 'btn btn-primary', name: 'plus' });
    const s = L.sheet({ title: '새 사람 부르기', foot: [L.button('닫기', () => s.close(), { cls: 'btn' }), go],
      body: el('div', { className: 'pr-form' }, help('이 서버는 키로 들어와. 키를 담은 초대장을 보내면, 받은 사람이 CE몽 대화창에 붙여 넣기만 하면 이어져.'), L.field('누구의 키야?', label), unit ? L.field('어느 조직에 넣을까?', unit, '담당자 자리까지 함께 생겨.') : null, made) });
  }
  async function dropKey(k) {
    if (!(await L.ask({ title: `${k.label} 키를 없앨까?`, text: '그 사람은 더는 이 서버에 못 들어오고, 조직의 자리도 함께 없어져. 적어 둔 기록은 그대로 있어.', yes: '없앨래', danger: true }))) return;
    await done(await lead().unkey(k.id), '키를 없앴어.');
  }
  const keyCard = (keys) => card('들어오는 키', L.button('새 사람 부르기', keyForm, { name: 'plus' }), el('div', { className: 'og-people' }, keys.map((k) => el('div', { className: 'og-person' }, el('b', { text: k.label }), el('span', { text: k.at ? `${k.at.slice(0, 10)}에 만듦` : '' }), k.me ? el('small', { text: '나' }) : L.button('없애기', () => dropKey(k), { cls: 'btn btn-ghost btn-sm' })))));

  // ── 최근 바뀐 일 ──
  const when = (at) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${d.toTimeString().slice(0, 5)}`; };
  const newsRow = (x) => el('li', null, el('small', { text: when(x.at) }), el('span', null, x.by ? el('b', { text: x.by }) : null, x.by ? ' · ' : '', x.did, x.who || x.place ? ` (${[x.who, x.place].filter(Boolean).join(', ')})` : ''));
  const newsCard = (rows) => card('최근 바뀐 일', null, rows.length ? el('ul', { className: 'mg-news' }, rows.slice(0, NEWS).map(newsRow)) : help('아직 바뀐 일이 없어.'),
    rows.length > NEWS ? el('details', { className: 'og-later' }, el('summary', { text: `앞의 일 ${rows.length - NEWS}건 더` }), el('ul', { className: 'mg-news' }, rows.slice(NEWS).map(newsRow))) : null, help('자리와 권한이 바뀐 것만 남아. 과제를 누가 봤는지는 적지 않아.'));

  async function draw(state) {
    if (!S.open) return;
    const turn = S.turn += 1;
    const [check, admins, log] = await Promise.all([state || lead().state(), lead().admins(), lead().log(), L.manageEntry?.update(true)]);
    const keys = check.auth === 'token' ? await lead().keys() : null;
    if (turn !== S.turn || !S.open) return;
    const box = $('manage');
    const top = box.querySelector('.og-page')?.scrollTop || 0;
    const rows = admins.ok ? admins.items : [];
    L.fill(box, el('div', { className: 'og-page' }, L.manageEntry?.panel, checklist(check), el('div', { className: 'og-cols' },
      el('div', null, card('관리자', L.button('관리자 더하기', addAdmin, { name: 'plus' }), el('div', { className: 'og-people' }, admins.ok ? rows.map((a) => adminRow(a, rows.length < 2)) : help(L.failed(admins)))),
        K.S.view?.on ? card('자리를 옮기거나 떠날 때', null, help('관리자와 내가 맡은 조직장 자리를 후임에게 한 번에 넘겨.'), el('div', { className: 'og-acts' }, L.button('후임에게 넘기기', handover, { cls: 'btn', name: 'next' }))) : null, keys?.ok ? keyCard(keys.items) : null),
      newsCard(log.ok ? log.items : []))));
    box.querySelector('.og-page').scrollTop = top;
  }
  function showTab() {
    const visible = S.seen || S.entryBoss;
    $('tab-manage').classList.toggle('hidden', !visible);
    if (S.open && !visible) void L.goTab('projects');
  }
  L.manage = {
    // 조직을 읽을 때마다 org.js가 부른다. 관리자이고 서버가 새 판일 때만 탭이 보인다
    seen(view) {
      S.seen = Boolean(view?.ok && view.boss && view.modern && lead());
      showTab();
    },
    entrySeen(boss) { S.entryBoss = boss; showTab(); },
    isOpen: () => S.open,
    async show() { S.open = true; if (!$('manage').querySelector('.og-page')) $('manage').replaceChildren(help('읽는 중이야.')); await draw(); },
    hide() { S.open = false; L.manageEntry?.hideRanks(); }
  };
  void L.manageEntry?.update(false);
})(window);
