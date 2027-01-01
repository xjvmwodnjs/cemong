/* 업무 시스템 탭: 올릴 거리를 카드로 보여 주고 "올릴까? 고칠까?"만 묻는다. 담당자는 보고 누르기만 한다. 올리는 것은 main의 crm/service.js 하나뿐이다(docs/CRM.md) */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;
  const api = root.cemong.crm;
  const $ = (id) => document.getElementById(id);
  const S = { on: false, name: '', kinds: [], site: '', quiet: false, open: '', all: false, want: '', painted: 0, page: null };
  const help = (text) => el('p', { className: 'field-help', text });
  const has = (word) => { const c = String(word || '').charCodeAt(String(word || '').length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 > 0; }; // 받침
  const to = (word) => word + (has(word) && (word.charCodeAt(word.length - 1) - 0xac00) % 28 !== 8 ? '으로' : '로');
  const card = (title, side, ...kids) => el('section', { className: 'og-card' }, title ? el('div', { className: 'og-card-head' }, el('h3', { text: title }), side || null) : null, ...kids);
  const when = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  async function state() {
    const r = api ? await api.status() : null;
    Object.assign(S, { on: Boolean(r?.ok && r.on), name: r?.name || '업무 시스템', kinds: r?.kinds || [], site: r?.site || '', quiet: r?.quiet === true, why: r?.why || '' });
    const tab = $('tab-crm');
    tab.classList.toggle('hidden', !S.on);
    tab.firstChild.textContent = S.name;
    $('crm-count').textContent = r?.waiting ? String(r.waiting) : '';
    if (!S.on && S.page === true) void L.goTab('projects');
    return S.on;
  }

  // 칸 하나. 보기만 할 때는 글로, 고칠 때는 적는 칸으로
  function rowOf(row, editing, op, missing) {
    const need = missing.has(row.key);
    if (!editing && !need) {
      const long = row.text.length > 60 || row.text.includes('\n');
      return { node: el('div', { className: `crm-row${long ? ' is-long' : ''}` }, el('span', { className: 'crm-label', text: row.label }),
        op === 'update' ? el('span', { className: 'crm-change' }, el('span', { className: 'crm-old', text: row.before || '(비어 있음)' }), el('span', { className: 'crm-arrow', 'aria-label': '다음으로 바뀜', text: '→' }), el('strong', null, L.masked(row.text || '(비움)')))
          : el('span', { className: 'crm-value' }, L.masked(row.text))), value: () => row.value };
    }
    const common = { 'aria-label': row.label, 'data-field': row.key, ...(need ? { 'data-first': true } : {}) };
    const input = row.options ? L.pick({ '': '고르기', ...Object.fromEntries(row.options.map((o) => (typeof o === 'string' ? [o, o] : [o.value, o.label]))) }, row.value, common)
      : row.long ? el('textarea', { className: 'textarea', rows: 4, maxlength: 8000, value: row.value, ...common })
        : el('input', { className: 'input', type: row.day ? 'date' : 'text', ...(row.day ? { max: '9999-12-31' } : { maxlength: 1000 }), value: row.value, ...common });
    return { node: el('label', { className: `crm-row is-edit${need ? ' is-need' : ''}` }, el('span', { className: 'crm-label', text: row.label + (row.need ? ' *' : '') }), input), value: () => input.value, input };
  }

  // 펼친 카드의 속. how: { editing, all }
  async function body(box, item, how = {}) {
    L.fill(box, help('내용을 모으는 중이야.'));
    const v = await api.view(item.key);
    if (S.open !== item.key) return;
    if (!v.ok) { L.toast(L.failed(v), 'warn'); S.open = ''; await draw(); return; }
    if (v.same) { L.fill(box, help(`${v.name}에 이미 똑같이 들어가 있어. 올릴 것이 없어.`), el('div', { className: 'og-acts' }, L.button('알겠어, 치워 줘', async () => { await api.skip(item.key); S.open = ''; await draw(); }, { cls: 'btn btn-primary' }))); return; }
    const op = v.item.op;
    const missing = new Set(how.missing || v.missing);
    const main = v.rows.filter((r) => missing.has(r.key) || (op === 'update' ? r.changed : r.value));
    const shown = how.editing || how.all ? v.rows : main;
    const rows = shown.map((r) => ({ key: r.key, ...rowOf(r, how.editing, op, missing) }));
    const values = () => ({ ...Object.fromEntries(v.rows.map((r) => [r.key, r.value])), ...Object.fromEntries(rows.map((r) => [r.key, r.value()])) });
    const bad = el('p', { className: 'form-bad', 'aria-live': 'polite', text: how.error || '' });
    const keep = () => api.edit(item.key, values());
    for (const r of rows) if (r.input) r.input.addEventListener('change', keep); // 창을 닫아도 적던 것이 남는다

    async function send(more = {}) {
      bad.textContent = '';
      const given = values();
      const r = await api.send({ key: item.key, values: given, base: v.base, ...more });
      if (r.ok && r.copy) { paper(r, given); return; }
      if (r.ok) {
        L.act('munch', 2600); L.toast(r.verified ? `${v.name}에 ${op === 'update' ? '고쳐' : '올려'} 뒀어. 다시 읽어서 맞는지도 봤어.` : r.warn || '올렸는데 다시 확인하지 못했어.', r.verified ? undefined : 'warn');
        S.open = ''; await draw(); return;
      }
      if (r.again) { await keep(); await body(box, item, { ...how, error: r.error }); return; }
      if (r.found) { twins(r.found, r.error); return; }
      if (r.missing) { await keep(); await body(box, item, { ...how, missing: r.missing, error: r.error }); return; }
      bad.textContent = L.failed(r);
    }
    // 이미 비슷한 것이 있다: 잇거나, 그래도 새로 만들거나
    function twins(found, text) {
      L.fill(seen, el('div', { className: 'crm-twins' }, el('strong', { text: text || `${v.name}에 비슷한 것이 이미 있어. 그것에 이을까?` }),
        ...found.slice(0, 5).map((f) => el('div', { className: 'crm-twin' }, el('span', { text: f.name || f.id }), L.button('이것에 잇기', () => send({ as: f.id })))),
        el('div', null, L.button('아니, 새로 만들어 줘', () => send({ fresh: true }), { cls: 'btn btn-ghost btn-sm' }))));
      seen.scrollIntoView({ block: 'nearest' });
    }
    // 이어지지 않은 길: 글로 묶어 복사해 주고 그쪽 화면을 연다. 옮겨 적은 뒤 알려 주면 지난 일로 남는다
    function paper(r, given) {
      const id = el('input', { className: 'input', maxlength: 200, placeholder: '그쪽 번호나 주소 (적어 두면 다음에 바로 열어)' });
      void root.cemong.app.copy(r.copy);
      L.fill(box, el('p', { className: 'sheet-text', text: `아래 내용을 복사해 뒀어. ${v.name} 화면에 붙여넣고, 다 했으면 알려 줘.` }), el('pre', { className: 'crm-paper', text: r.copy }),
        el('div', { className: 'og-acts' }, L.button(`${v.name} 열기`, async () => { const o = await api.open(item.key); if (!o.ok) L.toast(L.failed(o), 'warn'); }, { cls: 'btn' }), L.button('열려 있는 화면에 대신 적어 줘', () => api.type(r.copy), { cls: 'btn' }), L.button('다시 복사', () => root.cemong.app.copy(r.copy), { cls: 'btn btn-ghost' })),
        el('div', { className: 'crm-done-ask' }, L.field('등록했어?', id), L.button('응, 등록했어', async () => { const d = await api.byHand({ key: item.key, values: given, id: id.value }); if (!d.ok) { L.toast(L.failed(d), 'error'); return; } L.act('munch'); L.toast('잘했어! 지난 일에 적어 뒀어.'); S.open = ''; await draw(); }, { cls: 'btn btn-primary' })));
    }
    const later = L.button('나중에', async () => { await api.later(item.key); S.open = ''; L.toast('내일 아침에 다시 물어볼게.'); await draw(); }, { cls: 'btn' });
    const never = L.button('안 올릴래', async () => { await api.skip(item.key); S.open = ''; L.toast('알겠어. 내용이 바뀌기 전에는 다시 안 물어볼게.'); await draw(); }, { cls: 'btn btn-ghost' });
    const yes = L.button(!v.direct || !v.ready ? '복사하고 옮겨 적기' : op === 'update' ? '응, 고쳐 줘' : '응, 등록해 줘', () => send(v.direct && !v.ready ? { hand: true } : {}), { cls: 'btn btn-primary' });
    const rest = v.rows.length - main.length;
    const seen = el('div', { 'aria-live': 'polite' });
    L.fill(box,
      v.item.unsure ? el('p', { className: 'crm-warn', text: '지난번에 올리다가 답을 못 들었어. 이미 들어갔을 수도 있어서, 누르면 먼저 찾아보고 올릴게.' }) : v.item.error ? el('p', { className: 'crm-warn', text: `지난번에 못 올렸어: ${v.item.error}` }) : null,
      v.why ? el('p', { className: 'crm-warn', text: `바로 올리는 길이 막혀 있어: ${v.why}` }) : v.trouble ? el('p', { className: 'crm-warn', text: `지금 ${v.name}에 있는 값을 못 읽었어: ${v.trouble}` }) : null,
      missing.size ? help('* 표시는 꼭 적어야 해. 그 칸만 채워 주면 돼.') : null,
      el('div', { className: 'crm-rows' }, rows.map((r) => r.node)),
      v.note.length ? el('div', { className: 'crm-row is-long' }, el('span', { className: 'crm-label', text: '덧붙일 기록' }), el('ul', { className: 'crm-notes' }, v.note.map((t) => el('li', null, L.masked(t))))) : null,
      seen, bad,
      el('div', { className: 'og-acts crm-acts' }, yes, later, never, el('span', { className: 'crm-gap' }),
        how.editing ? null : L.button('내용 고치기', async () => { await keep(); await body(box, item, { ...how, editing: true }); }, { cls: 'btn btn-ghost', name: 'pencil' }),
        !how.editing && rest > 0 && op === 'update' ? L.button(how.all ? '바뀐 칸만 보기' : `다른 칸도 보기 (${rest})`, () => body(box, item, { ...how, all: !how.all }), { cls: 'btn btn-ghost' }) : null));
    if (v.found.length) twins(v.found);
    if (how.missing || how.editing) (box.querySelector('[data-first]') || box.querySelector('.crm-rows input, .crm-rows textarea'))?.focus();
  }

  function waitCard(item) {
    const open = S.open === item.key;
    const box = el('div', { className: 'crm-body', hidden: !open });
    const ask = item.op === 'update' ? `${S.name}에 있는 ${item.label}, 이렇게 고칠까?` : `${S.name}에 새 ${to(item.label)} 올릴까?`;
    const head = el('button', { type: 'button', className: 'crm-head', 'aria-expanded': String(open), onClick: async () => { S.open = open ? '' : item.key; await draw(); } },
      el('span', { className: `crm-kind is-${item.kind}`, text: item.label }), el('span', { className: 'crm-head-main' }, el('strong', { text: item.title || '제목 없음' }), el('small', { text: `${ask}${item.from ? ` · ${item.from}` : ''}` })),
      item.state === 'failed' ? el('span', { className: 'crm-fail', text: '못 올렸어' }) : null, root.CEmongUI.icon('chevron', 15));
    if (open) void body(box, item);
    return el('section', { className: `og-card crm-item${open ? ' is-open' : ''}`, 'data-key': item.key }, head, box);
  }

  function doneRow(x) {
    const acts = [x.open ? L.button('열기', async () => { const r = await api.open(x.key); if (!r.ok) L.toast(L.failed(r), 'warn'); }) : null, x.undo ? L.button('되돌리기', async () => { const r = await api.back(x.n); if (!r.ok) { L.toast(L.failed(r), 'warn'); return; } S.open = r.key; L.toast('되돌리는 카드를 만들었어. 보고 눌러 줘.'); await draw(); }) : null];
    return el('li', { className: 'crm-past' }, el('div', null, el('strong', { text: x.title }), el('small', { text: `${when(x.at)} · ${x.label} ${x.op === 'update' ? '고침' : '등록'}${x.hand ? ' · 직접 옮겨 적음' : ''}` }),
      ...(x.changes || []).slice(0, 3).map((c) => el('small', { className: 'crm-past-change', text: `${c.label}: ${c.from || '(비어 있음)'} → ${c.to || '(비움)'}` }))), el('div', { className: 'og-acts' }, acts));
  }

  // 과제를 골라 올리기. 이미 올린 것도 고를 수 있다
  async function pickProject() {
    const r = await L.api.projects({});
    if (!r.ok) { L.toast(L.failed(r), 'error'); return; }
    const rows = (r.items || []).filter((p) => !p.up);
    if (!rows.length) { L.toast('아직 과제가 없어. "과제" 탭에서 먼저 만들어 줘.'); return; }
    const s = L.sheet({ title: '어느 과제를 올릴까?', body: el('div', { className: 'crm-pick' }, rows.map((p) => L.button(p.name, async () => { s.close(); await add({ kind: 'project', id: p.id }); }, { cls: 'btn' }))) });
  }
  async function add(what) {
    const r = await api.add(what);
    if (!r.ok) { L.toast(L.failed(r), 'warn'); return false; }
    S.open = r.key; if (S.page) await draw();
    return true;
  }

  async function draw() {
    const mine = S.painted += 1;
    await state();
    const r = await api.list();
    if (mine !== S.painted || !S.page) return;
    const box = $('crm'); const top = box.querySelector('.og-page')?.scrollTop || 0;
    if (!r.ok) { L.fill(box, L.empty('confused', '지금은 못 보여 줘', L.failed(r), L.button('다시 해보기', draw, { cls: 'btn btn-primary' }))); return; }
    if (S.want === 'first' || (!S.open && r.items.length === 1)) S.open = r.items[0]?.key || '';
    S.want = '';
    if (S.open && !r.items.some((x) => x.key === S.open)) S.open = '';
    const can = (kind) => S.kinds.some((k) => k.kind === kind);
    const labelOf = (kind) => S.kinds.find((k) => k.kind === kind)?.label || '';
    const bar = el('div', { className: 'crm-bar' }, el('div', null, el('h2', { text: r.items.length ? `${S.name}에 올릴 것 ${r.items.length}개` : `${S.name}` }), help(r.items.length ? '보고 누르기만 하면 돼. 누르기 전에는 아무것도 올라가지 않아.' : '과제나 VOC를 적으면 내가 먼저 올릴지 물어볼게.')),
      el('div', { className: 'og-acts' }, can('project') ? L.button(`${labelOf('project')} 골라 올리기`, pickProject, { cls: 'btn', name: 'plus' }) : null, can('voc') ? L.button(`새 ${labelOf('voc')}`, () => add({ kind: 'voc', blank: true }), { cls: 'btn', name: 'plus' }) : null,
        L.button('', (e, b) => L.menu(b, [S.site ? { label: `${S.name} 열기`, run: async () => { const o = await api.open(''); if (!o.ok) L.toast(L.failed(o), 'warn'); } } : null,
          { label: S.quiet ? '먼저 물어보기 켜기' : '먼저 물어보지 않기', run: async () => { await api.quiet(!S.quiet); L.toast(S.quiet ? '올릴 것이 생기면 먼저 물어볼게.' : '이제 먼저 말 걸지 않을게. 올릴 것은 여기 모아 둬.'); await draw(); } }]), { cls: 'btn btn-ghost btn-icon', name: 'more', title: '더 보기' })));
    const past = r.done || [];
    L.fill(box, el('div', { className: 'og-page' }, bar,
      ...(r.items.length ? r.items.map(waitCard) : [el('div', { className: 'crm-none' }, L.empty('happy', '올릴 것이 없어', past.length ? '다 올렸어! 새로 바뀌면 물어볼게.' : '과제 기록이나 팀 이슈를 남기면 여기에 모여.'))]),
      r.later ? help(`나중에 하기로 한 것이 ${r.later}개 있어. 내일 아침에 다시 보여 줄게.`) : null,
      past.length ? card('올린 것', past.length > 5 ? L.button(S.all ? '조금만 보기' : `모두 보기 (${past.length})`, async () => { S.all = !S.all; await draw(); }, { cls: 'btn btn-ghost btn-sm' }) : null, el('ul', { className: 'crm-pasts' }, past.slice(0, S.all ? 50 : 5).map(doneRow))) : null));
    box.querySelector('.og-page').scrollTop = top;
    if (S.open) box.querySelector(`[data-key="${CSS.escape(S.open)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  L.crm = {
    boot: state,
    show: async () => { S.page = true; await draw(); },
    hide: () => { S.page = false; },
    // 말풍선의 "볼래"와 과제 화면의 "올리기"가 그 카드를 펼친다
    go(key) { S.open = key || ''; S.want = key ? '' : 'first'; if (S.page) void draw(); },
    // 과제와 이슈 화면에 붙이는 단추. 업무 시스템이 안 이어졌으면 아무것도 붙이지 않는다
    async button(kind, id, cls = 'btn btn-sm') {
      const r = S.on ? await api.link(kind, id) : null;
      const link = r?.ok && r.link;
      if (!link) return null;
      return L.button(link.linked ? `${to(link.name)} 보내기` : `${link.name}에 올리기`, async () => { if (await add({ kind, id })) await L.goTab('crm'); }, { cls, title: link.linked ? '바뀐 것을 보고 고칠지 정해' : '올릴 내용을 먼저 보여 줘' });
    }
  };
  let soon = 0;
  root.cemong.on('data:changed', (p) => { if (p?.kind !== 'crm' && p?.kind !== 'all') return; clearTimeout(soon); soon = setTimeout(() => { const typing = S.page && $('crm').contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName); if (S.page && !typing && !S.open) void draw(); else void state(); }, 200); });
})(window);
