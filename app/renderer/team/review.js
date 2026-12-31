/* 담을 거리와 회의록 나누기: 여러 기록을 한꺼번에 보고, 고치고, 고른 것만 보관함에 넣는다 */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;
  const labels = Object.fromEntries(Object.entries(L.KINDS).map(([k, v]) => [k, v.label]));

  function row(item, projects) {
    const on = el('input', { type: 'checkbox', checked: true, 'aria-label': '담기' });
    const title = el('input', { className: 'input', value: item.title, maxlength: 100, 'aria-label': '제목' });
    const text = el('textarea', { className: 'textarea', rows: Math.min(5, Math.max(2, (item.text || '').split('\n').length)), maxlength: 4000, value: item.text || '', 'aria-label': '내용' });
    const project = L.pick(projects, item.project || '', { 'aria-label': '과제' });
    const kind = L.pick(labels, item.kind, { 'aria-label': '종류' });
    const due = el('input', { type: 'date', max: '9999-12-31', className: 'input', value: item.due || '', 'aria-label': '기한' });
    const dueBox = el('label', { className: 'form-due-box' }, el('span', { text: '기한' }), due);
    const paint = () => { dueBox.classList.toggle('hidden', !L.KINDS[kind.value].track); node.classList.toggle('is-off', !on.checked); };
    const node = el('li', { className: 'pick' }, el('div', { className: 'pick-top' }, on, title), item.text ? text : null, el('div', { className: 'pick-row' }, project, kind, dueBox, item.where ? el('span', { className: 'pick-where', text: item.where }) : null));
    kind.addEventListener('change', paint); on.addEventListener('change', paint);
    paint();
    return { node, on, value: () => ({ ...(item.id ? { id: item.id } : {}), project: project.value, kind: kind.value, title: title.value, text: text.value, due: L.KINDS[kind.value].track ? due.value || null : null }) };
  }

  // take(고른 것) → 저장 결과. rest(안 고른 번호)는 담을 거리에서만 쓴다.
  L.review = function review({ title, lead, items, projects, take, skip, done }) {
    const rows = items.map((x) => row(x, projects));
    const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
    const go = L.button('', async () => {
      const chosen = rows.filter((r) => r.on.checked).map((r) => r.value());
      if (chosen.some((v) => !v.project)) { msg.textContent = '어느 과제에 담을지 골라 줘.'; return; }
      if (chosen.some((v) => v.kind === 'milestone' && !v.due)) { msg.textContent = '마일스톤에는 날짜가 있어야 해. 기한을 적거나 종류를 바꿔 줘.'; return; }
      const r = await take(chosen);
      if (!r.ok) { msg.textContent = L.failed(r); return; }
      s.close();
      L.act('munch', 2600);
      L.toast(r.note || `냠! ${chosen.length}개를 보관함에 넣었어.${r.removed ? ` 개인정보 ${r.removed}곳은 가렸어.` : ''}`, r.waiting ? 'warn' : undefined);
      done();
    }, { cls: 'btn btn-primary' });
    const count = () => { const n = rows.filter((r) => r.on.checked).length; go.textContent = n ? `고른 ${n}개 담기` : '고른 게 없어'; go.disabled = !n; };
    const s = L.sheet({ title, wide: true, body: [el('p', { className: 'sheet-text', text: lead }), el('ul', { className: 'picks' }, rows.map((r) => r.node)), msg],
      foot: [skip ? L.button('안 고른 것은 치우기', async () => { const ids = rows.filter((r) => !r.on.checked).map((r) => r.value().id); if (!ids.length) { msg.textContent = '치울 것의 체크를 풀어 줘.'; return; } await skip(ids); s.close(); L.toast(`${ids.length}개는 넘겼어. 다시 묻지 않을게.`); done(); }, { cls: 'btn' }) : null, L.button('나중에', () => s.close(), { cls: 'btn btn-ghost' }), go] });
    for (const r of rows) r.on.addEventListener('change', count);
    count();
  };

  const names = (list, blank) => ({ ...(blank ? { '': '과제 고르기' } : {}), ...Object.fromEntries(list.map((p) => [p.id, p.name])) });
  L.openBasket = async function openBasket(projects, done) {
    const r = await L.api.basket();
    if (!r.ok) return L.toast(L.failed(r), 'error');
    if (!r.items.length) return L.toast('지금은 담을 거리가 없어. 자료를 먹여 주면 찾아볼게.');
    return L.review({ title: `담을 거리 ${r.items.length}개`, lead: '먹인 자료에서 과제 이야기를 찾아 뒀어. 고르기 전에는 팀에 보이지 않아.', items: r.items.map((x) => ({ ...x, where: `${L.monthDay(x.day)} 자료` })), projects: names(projects), take: L.api.take, skip: L.api.skip, done });
  };
  // 긴 글 → 여러 기록. text가 없으면 붙여넣는 창부터 띄운다.
  L.openSplit = async function openSplit(projects, current, done, text = '') {
    if (!text) {
      const input = el('textarea', { className: 'textarea', rows: 12, maxlength: 30000, 'data-first': true, placeholder: '회의록이나 긴 메모를 통째로 붙여넣어 줘.' });
      const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
      const s = L.sheet({ title: '회의록 나눠 담기', wide: true, body: [el('p', { className: 'sheet-text', text: '결정, 할 일, 위험으로 나눠 볼게. 이름과 연락처는 빼고, 넣기 전에 네가 먼저 봐.' }), input, msg],
        foot: [L.button('그만', () => s.close(), { cls: 'btn' }), L.button('나눠 줘', async () => { L.act('think', 60000); msg.textContent = ''; const r = await L.api.distill({ text: input.value }); L.act('idle'); if (!r.ok) { msg.textContent = L.failed(r); return; } s.close(); show(r); }, { cls: 'btn btn-primary', name: 'sparkles' })] });
      return;
    }
    L.act('think', 60000);
    const r = await L.api.distill({ text });
    L.act('idle');
    if (!r.ok) { L.toast(L.failed(r), 'error'); return; }
    show(r);
    function show(made) {
      const to = made.project?.id || current || '';
      L.review({ title: `${made.items.length}개로 나눴어`, lead: made.by === 'rule' ? 'AI가 없어서 줄마다 나눴어. 맞는지 보고 고쳐 줘.' : '빠진 것이나 틀린 것이 없는지 봐 줘. 고른 것만 들어가.', items: made.items.map((x) => ({ ...x, project: to })), projects: names(projects, !to), take: L.api.add, done });
    }
  };
})(window);
