/* 기록 한 칸 입력: 치는 동안 종류와 기한을 짐작하고, 팀에 실제로 남을 글(가려진 곳 포함)을 바로 보여 준다 */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;
  const LONG = 400;

  // opts: { project() → 과제 번호, reply, placeholder, onSaved(r), onSplit(text) }
  L.createForm = function createForm({ project, reply, placeholder, onSaved = () => {}, onSplit }) {
    let kind = ''; // 사람이 고른 종류. 비어 있으면 짐작을 따른다
    let dueTouched = false;
    let guess = { kind: 'progress', due: null };
    let turn = 0;
    let timer = 0;
    const input = el('textarea', { className: 'textarea form-text', rows: 2, maxlength: 5000, 'data-first': true, placeholder: placeholder || '이 과제에 남길 일을 적어 줘. 첫 줄이 제목이 돼.', 'aria-label': '남길 기록' });
    const due = el('input', { type: 'date', max: '9999-12-31', className: 'input form-due', 'aria-label': '기한' });
    const dueBox = el('label', { className: 'form-due-box' }, el('span', { text: '기한' }), due);
    const chips = Object.entries(L.KINDS).map(([id, k]) => el('button', { type: 'button', className: `kind-chip kind-${id}`, 'aria-pressed': 'false', title: k.hint, dataset: { kind: id }, onClick: () => { kind = kind === id ? '' : id; paint(); void look(); } }, k.label));
    const note = el('div', { className: 'form-note', 'aria-live': 'polite' });
    const save = L.button('보관함에 넣기', store, { cls: 'btn btn-primary', name: 'check', title: '팀 보관함에 넣기 (Ctrl+Enter)', after: () => paint() });
    const node = el('form', { className: 'rec-form' }, input,
      el('div', { className: 'form-row' }, el('div', { className: 'kind-chips', role: 'group', 'aria-label': '기록 종류' }, chips), dueBox, save), note);
    const now = () => kind || guess.kind;

    function paint() {
      const k = now();
      const empty = !input.value.trim();
      if (!empty || kind) node.classList.add('is-open');
      for (const c of chips) { const on = !empty && c.dataset.kind === k; c.setAttribute('aria-pressed', String(on)); c.classList.toggle('is-guess', on && !kind); }
      const track = Boolean(L.KINDS[k].track) && !empty;
      dueBox.classList.toggle('hidden', !track);
      if (track && !dueTouched) due.value = guess.due || '';
      save.disabled = empty;
      input.rows = Math.min(10, Math.max(2, input.value.split('\n').length));
    }
    const calm = () => L.fill(note, el('span', { className: 'form-calm', text: '이름과 연락처는 넣기 전에 알아서 빼 줄게. 사적인 내용은 받지 않아.' }));
    async function look() {
      const text = input.value.trim();
      const mine = ++turn;
      if (!text) { guess = { kind: 'progress', due: null }; calm(); return paint(); }
      const r = await L.api.preview({ kind: kind || undefined, text });
      if (mine !== turn) return;
      if (r.guess) guess = r.guess;
      paint();
      if (r.errors?.length) return L.fill(note, el('span', { className: 'form-bad', text: r.errors[0] }));
      if (r.removed) return L.fill(note, el('span', { className: 'form-mask-label', text: `${r.removed}곳을 가리고 이렇게 남아` }), el('p', { className: 'form-preview' }, L.masked(r.item.text)));
      if (onSplit && (text.length > LONG || text.split('\n').filter((v) => v.trim()).length >= 6)) return L.fill(note, el('span', { className: 'form-calm', text: '긴 글이네! 결정, 할 일, 위험으로 나눠서 담아 볼까?' }), L.button('나눠 줘', () => onSplit(text), { name: 'sparkles' }));
      calm();
    }
    async function store() {
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      const k = now();
      const track = L.KINDS[k].track;
      if (k === 'milestone' && !due.value) { L.fill(note, el('span', { className: 'form-bad', text: '마일스톤에는 날짜가 있어야 해. 언제까지인지 골라 줘.' })); due.focus(); return; }
      L.act('munch', 1800);
      const r = await L.api.add([{ project: project(), kind: k, text, due: track ? due.value || null : null, ...(reply ? { reply } : {}) }]);
      if (!r.ok) { L.act('error'); L.fill(note, el('span', { className: 'form-bad', text: L.failed(r) })); return; }
      input.value = ''; kind = ''; if (!reply) node.classList.remove('is-open'); dueTouched = false; due.value = '';
      await look();
      L.toast(r.waiting ? r.note : r.removed ? `넣었어! 개인정보 ${r.removed}곳은 가렸어.` : '냠! 보관함에 잘 넣었어.', r.waiting ? 'warn' : undefined);
      onSaved(r);
    }
    input.addEventListener('focus', () => node.classList.add('is-open')); // 처음에는 적는 칸만 보인다. 한 번 펴지면 누르려던 것이 움직이지 않게 그대로 둔다
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 220); paint(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save.click(); } });
    due.addEventListener('input', () => { dueTouched = true; });
    node.addEventListener('submit', (e) => e.preventDefault());
    calm(); paint();
    return { node, focus: () => input.focus(), dirty: () => Boolean(input.value.trim()), setKind(k) { kind = k; paint(); input.focus(); } };
  };

  // 답 달기, 고치기: 작은 창에서 한다. 뒤에서 목록이 새로 그려져도 쓰던 글이 사라지지 않는다.
  L.replyTo = function replyTo(record, project, done) {
    const form = L.createForm({ project: () => project, reply: record.id, placeholder: '답을 적어 줘.', onSaved: () => { s.close(); done(); } });
    const s = L.sheet({ title: '답 달기', body: [el('blockquote', { className: 'quote' }, L.kindBadge(record.kind), ' ', L.masked(record.title)), form.node] });
    form.focus();
  };
  L.editRecord = function editRecord(record, done) {
    const title = el('input', { className: 'input', value: record.title, maxlength: 100, 'data-first': true });
    const text = el('textarea', { className: 'textarea', rows: 6, maxlength: 4000, value: record.text });
    const kind = L.pick(Object.fromEntries(Object.entries(L.KINDS).map(([k, v]) => [k, v.label])), record.kind);
    const day = el('input', { type: 'date', max: '9999-12-31', className: 'input', value: record.day });
    const due = el('input', { type: 'date', max: '9999-12-31', className: 'input', value: record.due || '' });
    const wipe = el('input', { type: 'checkbox', checked: record.hidden === 'privacy' });
    const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
    const save = L.button('고치기', async () => {
      const patch = { title: title.value, text: text.value, kind: kind.value, day: day.value, due: due.value || null };
      const r = await L.api[wipe.checked ? 'rewrite' : 'set'](record.id, patch);
      if (!r.ok) { msg.textContent = L.failed(r); return; }
      s.close();
      L.toast(r.waiting ? r.note : wipe.checked ? '새로 썼어. 예전 내용은 지웠어.' : '고쳤어! 예전 내용은 바뀐 내역에서 볼 수 있어.', r.waiting ? 'warn' : undefined);
      done();
    }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: '기록 고치기', body: [L.field('제목', title), L.field('내용', text), el('div', { className: 'field-row' }, L.field('종류', kind), L.field('날짜', day), L.field('기한', due)),
      el('label', { className: 'check' }, wipe, el('span', { text: '예전 내용도 지우기 (개인정보가 들어갔을 때)' })), msg], foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save] });
  };
})(window);
