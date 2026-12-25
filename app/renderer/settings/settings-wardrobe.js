/* 옷장: 함께한 날이 쌓이면 모자가 하나씩 열린다. 올려 보면 고른 친구가 미리 써 보고, 누르면 모든 창에서 쓴다. 열린 것은 없어지지 않는다. */
(function (root) {
  'use strict';
  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const api = root.cemong;
  const PLAIN = [{ id: 'auto', name: '계절 따라', open: true }, { id: 'none', name: '맨머리', open: true }];
  const PICTURE = { auto: ['santa', '때마다'], none: ['', '벗기'] };

  let sync = null; // 대화창에서 "안전모 써 줘"라고 해도 이 화면이 따라온다
  if (api && api.on) api.on('settings:changed', (next) => { if (sync) sync(next); });

  // on.onPeek(id 또는 null, 할 말), on.onWear(id)
  function build(on) {
    const row = ui.el('div', { className: 'closet-row', role: 'radiogroup', 'aria-label': '쓸 모자' });
    const note = ui.el('p', { className: 'field-help', role: 'status', 'aria-live': 'polite' });
    const head = ui.el('div', { className: 'field-label-bar' }, ui.el('span', { className: 'field-label', text: '옷장' }));
    const box = ui.el('div', { className: 'field-row closet hidden' }, head, row, note);
    let state = null;

    const tip = (item) => (item.open ? `${item.name}, 어때?` : `${item.name}. 함께한 지 ${item.days}일째에 열려!`);
    const guide = () => (state.next ? `함께한 날이 쌓이면 하나씩 열려. 다음은 ${state.next.name}, ${state.next.left}일 뒤야.` : '옷장이 다 열렸어! 우리 정말 오래 함께했다.');

    async function pick(item, input) {
      const res = await api.wardrobe.wear(item.id);
      if (!res || !res.ok) { note.textContent = (res && res.error) || '지금은 갈아입지 못했어.'; draw(); return; }
      if (state.dress !== item.id) on.onWear(item.id);
      state = res.item; mark(); input.focus();
      note.textContent = guide();
    }
    function mark() { for (const tile of row.children) { const here = tile.dataset.id === state.dress; tile.classList.toggle('is-selected', here); tile.querySelector('input').checked = here; } }

    function draw() {
      ui.clear(row);
      for (const item of [...PLAIN, ...state.items]) {
        const picture = PICTURE[item.id] ? PICTURE[item.id][0] : item.id;
        const input = ui.el('input', { type: 'radio', name: 'pet-dress', value: item.id, className: 'cast-input', disabled: state.locked || !item.open, 'aria-label': tip(item), onChange: () => pick(item, input) });
        const tile = ui.el('label', { className: `closet-tile${item.open ? '' : ' is-closed'}`, dataset: { id: item.id } }, input,
          ui.el('span', { className: 'closet-pic' }, picture ? ui.el('img', { src: `../../assets/characters/props/${picture}.webp`, alt: '', draggable: 'false' }) : ui.icon('close', 18)),
          ui.el('span', { className: 'closet-name', text: item.open ? item.name : `${item.days}일째` }));
        // 아직 안 열린 것도 올려 보면 미리 써 볼 수 있다.
        tile.addEventListener('mouseenter', () => on.onPeek(item.id, tip(item)));
        tile.addEventListener('mouseleave', () => on.onPeek(null));
        row.appendChild(tile);
      }
      mark(); note.textContent = guide(); box.classList.remove('hidden');
      if (state.locked && head.childElementCount < 2) head.appendChild(f.lockBadge());
    }
    sync = (next) => { const id = next && next.pet && next.pet.dress; if (!state || !id || id === state.dress) return; state.dress = id; mark(); on.onWear(id); };
    if (api && api.wardrobe) Promise.resolve(api.wardrobe.get()).then((res) => { if (res && res.ok) { state = res.item; draw(); } }).catch(() => {});
    return box;
  }
  root.CEmongWardrobe = { build };
})(window);
