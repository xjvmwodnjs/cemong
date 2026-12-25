/* 외운 일: 답 아래의 "이 순서 외워 두기", 이름 붙이기, 할 때마다 물어볼 값 적기 */
(function (root) {
  'use strict';

  // 값에 없는 따옴표로 싼다. 사람이 채팅에 직접 적어도 똑같이 알아듣는 모양이다.
  const PAIRS = [["'", "'"], ['"', '"'], ['“', '”'], ['「', '」']];
  function quote(value) {
    const v = String(value);
    const pair = PAIRS.find(([a, b]) => !v.includes(a) && !v.includes(b)) || PAIRS[0];
    return pair[0] + (pair === PAIRS[0] ? v.replace(/'/g, '’') : v) + pair[1];
  }
  const eun = (word) => { const code = word.charCodeAt(word.length - 1) - 0xac00; return code >= 0 && code < 11172 && code % 28 === 0 ? '는' : '은'; };
  function sentence(name, values) {
    return '"' + name + '" 해 줘' + (values.length ? '. ' + values.map((x) => "'" + x.label + "'" + eun(x.label) + ' ' + quote(x.value)).join(', ') : '');
  }

  function createLearnedController(opts) {
    const { api, ui } = opts;

    // 이름을 붙이고, 어떤 칸을 매번 물어볼지 고른다.
    async function keepForm(row, id) {
      const res = await api.learned.draft(id);
      if (!res || !res.ok) { opts.onToast((res && res.error) || '지금은 외울 수 없어.', 'error'); return; }
      const { steps, fields } = res.item;
      const name = ui.el('input', { type: 'text', className: 'learned-input', maxLength: 20, placeholder: '예: 주간 신청', 'aria-label': '부를 이름' });
      const note = ui.el('p', { className: 'learned-note', role: 'status' });
      const picks = fields.map((f) => {
        const box = ui.el('input', { type: 'checkbox', checked: f.ask || undefined, disabled: f.must || undefined });
        const about = f.why ? f.why : f.today ? '그날 날짜로 바꿔 적을게' : '';
        return { at: f.at, box: box, line: ui.el('label', { className: 'learned-pick' }, box, ui.el('span', { className: 'learned-label', text: f.label }), ui.el('span', { className: 'learned-value', text: f.value || '(외우지 않음)' }), about ? ui.el('small', { text: about }) : null) };
      });
      let replace = false;
      const ok = ui.el('button', { type: 'submit', className: 'btn btn-primary btn-sm', text: '외워 두기' });
      const form = ui.el('form', {
        className: 'learned-card',
        onSubmit: async (e) => {
          e.preventDefault(); ok.disabled = true;
          const r = await api.learned.save({ id: id, name: name.value, ask: picks.filter((p) => p.box.checked).map((p) => p.at), replace: replace });
          ok.disabled = false;
          if (r && r.ok) { ui.clear(form); form.appendChild(ui.el('p', { className: 'learned-done', text: '외웠어! 이제 "' + r.item.name + ' 해 줘"라고 하면 AI 없이 바로 할게.' })); return; }
          note.textContent = (r && r.error) || '외우지 못했어.';
          replace = Boolean(r && r.exists); ok.textContent = replace ? '바꿔서 외우기' : '외워 두기';
          if (r && r.field === 'name') name.focus();
        }
      },
      ui.el('h2', { className: 'learned-title', text: '이 순서, 뭐라고 부를까?' }), name,
      ui.el('ol', { className: 'learned-steps' }, ...steps.map((s) => ui.el('li', { text: s }))),
      picks.length ? ui.el('div', { className: 'learned-picks' }, ui.el('p', { className: 'learned-sub', text: '할 때마다 물어볼 칸에 표시해 줘. 나머지는 그대로 적을게.' }), ...picks.map((p) => p.line)) : null,
      note, ui.el('div', { className: 'learned-actions' }, ok, ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '그만둘래', onClick: () => form.remove() })));
      name.addEventListener('input', () => { replace = false; ok.textContent = '외워 두기'; note.textContent = ''; });
      row.appendChild(form); name.focus();
      if (opts.onScroll) opts.onScroll();
    }

    function keep(row, bar, ev) {
      if (!api || !api.learned) return;
      if (ev.open) { keepForm(row, ev.keep); return; }
      const btn = ui.el('button', { type: 'button', className: 'btn btn-sm msg-action-btn', text: '이 순서 외워 두기', title: '이름을 붙여 두면 다음부터 AI 없이 바로 해', onClick: () => { btn.remove(); keepForm(row, ev.keep); } });
      bar.insertBefore(btn, bar.firstChild);
    }

    // 이번에 적을 값을 받는 칸. 다 적으면 사람이 말한 것과 똑같은 한 문장으로 보낸다.
    function ask(row, given) {
      const inputs = given.fields.map((f, i) => {
        const id = 'learned-' + Date.now() + '-' + i;
        const input = f.options ? ui.el('select', { className: 'learned-input', id: id }, ui.el('option', { value: '', text: '골라 줘' }), ...f.options.map((o) => ui.el('option', { value: o, text: o })))
          : ui.el(f.long ? 'textarea' : 'input', { className: 'learned-input', rows: f.long ? 3 : undefined, type: f.long ? undefined : 'text', maxLength: 1000, id: id });
        input.value = f.value || '';
        return { label: f.label, input: input, line: ui.el('div', { className: 'learned-field' }, ui.el('div', { className: 'learned-head' }, ui.el('label', { for: id, text: f.label }),
          f.last ? ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm learned-last', text: '지난번: ' + (f.last.length > 24 ? f.last.slice(0, 24) + '...' : f.last), title: '지난번 값 넣기', onClick: () => { input.value = f.last; input.focus(); } }) : null), input) };
      });
      const form = ui.el('form', {
        className: 'learned-card',
        onSubmit: (e) => {
          e.preventDefault();
          const empty = inputs.find((x) => !x.input.value.trim());
          if (empty) { empty.input.focus(); return; }
          form.remove(); opts.onSend(sentence(given.name, inputs.map((x) => ({ label: x.label, value: x.input.value.trim() }))));
        }
      }, ...inputs.map((x) => x.line), ui.el('div', { className: 'learned-actions' }, ui.el('button', { type: 'submit', className: 'btn btn-primary btn-sm', text: '이대로 해 줘' }), ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '안 할래', onClick: () => form.remove() })));
      row.appendChild(form);
      if (inputs.length) inputs[0].input.focus();
      if (opts.onScroll) opts.onScroll();
    }
    return { keep: keep, ask: ask };
  }

  const exported = { createLearnedController: createLearnedController, sentence: sentence };
  if (root && typeof root === 'object') root.CEmongChatLearned = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
