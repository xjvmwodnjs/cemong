/* 설정의 "나에 대한 기억": 무엇을 기억하는지 모두 보고, 더하고, 고치고, 잊게 한다. 대화창의 "기억해 줘", "잊어 줘"와 같은 것을 다룬다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const KINDS = [['style', '말과 글', '답하거나 글을 써 줄 때 늘 지키는 것'], ['preference', '취향', '좋아하는 것과 피하는 것'], ['fact', '나와 내 일', '맡은 일, 자주 보는 고객, 알아 두면 좋은 것'], ['skill', '일하는 순서', '이름을 부르면 그대로 하는 순서']];
  let draw = null;
  if (root.cemong && typeof root.cemong.on === 'function') root.cemong.on('data:changed', (p) => { if (draw && p && (p.kind === 'memory' || p.kind === 'all')) draw(); });

  const button = (text, run, cls) => ui.el('button', { type: 'button', className: 'btn btn-sm ' + (cls || 'btn-ghost'), text: text, onClick: run });
  // 두 번 눌러야 잊는 단추
  function forget(run) {
    let sure = false;
    const b = button('잊기', () => { if (sure) { run(); return; } sure = true; b.textContent = '정말 잊을래?'; setTimeout(() => { sure = false; b.textContent = '잊기'; }, 4000); });
    return b;
  }

  function line(item, api, ctx) {
    const box = ui.el('div', { className: 'web-row memory-row' });
    const name = item.title || item.text;
    function show() {
      ui.clear(box);
      const edit = button('고치기', change); edit.setAttribute('aria-label', name.slice(0, 40) + ' 고치기');
      const drop = forget(async () => { const r = await api.remove(item.id); if (r && r.ok === false) ctx.onToast(r.error, 'error'); });
      box.append(ui.el('div', { className: 'web-row-text' }, item.title ? ui.el('strong', { text: item.title }) : null, ui.el('span', { className: item.title ? 'field-help memory-text' : 'memory-text', text: item.text })), edit, drop);
    }
    function change() {
      ui.clear(box);
      const input = ui.el('textarea', { className: 'input', rows: item.kind === 'skill' ? 5 : 2, maxLength: item.kind === 'skill' ? 2000 : 500, 'aria-label': '기억 고치기' }); input.value = item.text;
      const save = async () => { const r = await api.update(item.id, input.value.trim()); if (r && r.ok) { ctx.onToast('고쳐서 기억했어.'); item = r.item || item; show(); } else ctx.onToast((r && r.error) || '고치지 못했어.', 'error'); };
      input.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Escape') { e.stopPropagation(); show(); } else if (e.key === 'Enter' && !e.shiftKey && item.kind !== 'skill') { e.preventDefault(); save(); } });
      box.append(ui.el('div', { className: 'web-row-text' }, input, ui.el('div', { className: 'home-links' }, button('저장', save, 'btn-primary'), button('그만두기', show))));
      input.focus();
    }
    show();
    return box;
  }

  function buildMemory(ctx, makeCard) {
    const api = root.cemong && root.cemong.memory;
    const list = ui.el('div', { className: 'learned-list' });
    const input = ui.el('input', { id: 'field-memory-add', type: 'text', className: 'input', maxLength: 500, placeholder: '예: 보고는 결론부터 세 줄로 써 줘' });
    const add = button('기억하기', async () => {
      const text = input.value.trim(); if (!text) { input.focus(); return; }
      const r = await api.add({ text: text });
      if (r && r.ok) { input.value = ''; ctx.onToast(r.replaced ? '전에 기억한 것을 새 내용으로 바꿨어.' : '기억했어.'); } else ctx.onToast((r && r.error) || '기억하지 못했어.', 'error');
    }, 'btn-primary');
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add.click(); } });
    draw = async () => {
      const r = await api.list(); const items = (r && r.items) || [];
      if (list.contains(document.activeElement) && /TEXTAREA/.test(document.activeElement.tagName)) return; // 고치는 중이면 적던 것을 지우지 않는다
      ui.clear(list);
      const mine = items.filter((m) => m.kind !== 'work');
      if (!mine.length) list.appendChild(ui.el('p', { className: 'field-help', text: '아직 기억한 것이 없어. 위에 적거나, 대화창에서 "내 담당 고객은 고객A야, 기억해 줘"처럼 말해 봐.' }));
      for (const [kind, label, help] of KINDS) {
        const rows = mine.filter((m) => m.kind === kind || (kind === 'fact' && !KINDS.some(([k]) => k === m.kind)));
        if (!rows.length) continue;
        list.append(ui.el('p', { className: 'field-label web-head', text: label + ' ' + rows.length }), ui.el('p', { className: 'field-help', text: help }), ...rows.map((m) => line(m, api, ctx)));
      }
      const work = items.length - mine.length;
      if (work) list.appendChild(ui.el('p', { className: 'field-help web-head', text: '끝낸 일 기록도 ' + work + '개 있어. 대화창에서 "지난주에 뭐 했지?"라고 물으면 여기서 찾아.' }));
    };
    if (api) draw();
    return makeCard('memory', '나에 대한 기억', '여기 있는 것을 알고 답해. 이 PC에만 남고 팀에는 가지 않아. 비밀번호, 급여나 건강 같은 사적인 일은 적어도 담지 않아.', ui.el('div', { className: 'field-group' },
      f.toggleField(ctx, { path: 'capabilities.memory', label: '기억하기', desc: '끄면 새로 기억하지도, 꺼내 쓰지도 않아. 기억해 둔 것은 그대로 남아.', defaultValue: true }),
      api ? ui.el('div', { className: 'field-row memory-add' }, ui.el('label', { className: 'field-label', for: 'field-memory-add', text: '기억할 것 적기' }), ui.el('div', { className: 'input-row' }, input, add)) : null,
      list));
  }

  root.CEmongSettingsMemory = { buildMemory: buildMemory };
})(window);
