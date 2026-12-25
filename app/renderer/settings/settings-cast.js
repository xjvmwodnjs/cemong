/* 친구 고르기: 첫 실행과 설정의 '캐릭터' 칸이 함께 쓴다. 카드 속 친구들은 살아 움직이고, 고르면 바탕화면 친구도 바로 바뀐다. */
(function (root) {
  'use strict';
  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const cast = root.CEmongCast;
  let live = []; // 화면에 떠 있는 카드 속 친구들. 다시 그릴 때 먼저 정리한다

  function release() { live.forEach((ctrl) => ctrl.destroy()); live = []; }

  // opts.onChange(friend): 고르거나 이름을 바꿨을 때
  function buildCastPicker(ctx, opts = {}) {
    release();
    const locked = f.isLocked(ctx.policy, 'pet.character'); const lowPower = Boolean(f.getPath(ctx.settings, 'pet.lowPower', false));
    let chosen = cast.find(f.getPath(ctx.settings, 'pet.character', 'sprout')).id;
    const cards = new Map();
    const say = ui.el('p', { className: 'cast-say', role: 'status', 'aria-live': 'polite', text: cast.find(chosen).hello });
    const name = ui.el('input', { id: 'field-pet-name', type: 'text', className: 'input', maxlength: String(cast.NAME_MAX), autocomplete: 'off', value: f.getPath(ctx.settings, 'pet.name', ''),
      placeholder: cast.find(chosen).name, disabled: f.isLocked(ctx.policy, 'pet.name'),
      onChange: async () => { name.value = cast.cleanName(name.value); await ctx.savePatch({ pet: { name: name.value } }); if (opts.onChange) opts.onChange(cast.find(chosen)); } });

    let dress = f.getPath(ctx.settings, 'pet.dress', 'auto');
    // 모자는 고른 친구만 쓴다. peek이 있으면 입어 보기만 한다.
    function dressUp(peek) {
      const hat = peek === undefined ? cast.wear({ dress }, new Date()) : peek;
      for (const [id, card] of cards) card.ctrl.mascot.setDress(id === chosen ? hat : '');
      if (opts.wardrobe && ctx.peekDress) ctx.peekDress(hat); // 아래로 내려가 카드가 안 보여도 맨 위 친구가 써 본다
    }
    function mark() {
      for (const [id, card] of cards) { const on = id === chosen; card.box.classList.toggle('is-selected', on); card.input.checked = on; }
      dressUp();
      name.placeholder = cast.find(chosen).name;
    }
    async function pick(friend) {
      if (chosen === friend.id) { cards.get(friend.id).ctrl.mascot.setState('heart'); say.textContent = friend.picked; return; }
      chosen = friend.id; mark(); say.textContent = friend.picked;
      for (const [id, card] of cards) card.ctrl.mascot.setState(id === chosen ? 'success' : 'idle');
      if (await ctx.savePatch({ pet: { character: friend.id } }) && opts.onChange) opts.onChange(friend);
    }

    const row = ui.el('div', { className: 'cast-row', role: 'radiogroup', 'aria-label': '같이 지낼 친구' });
    for (const friend of cast.CAST) {
      const canvas = ui.el('canvas', { className: 'cast-canvas', 'aria-hidden': 'true' });
      const input = ui.el('input', { type: 'radio', name: 'pet-character', value: friend.id, className: 'cast-input', disabled: locked, 'aria-label': `${friend.kind}. ${friend.nature}`, onChange: () => pick(friend) });
      const box = ui.el('label', { className: `cast-card cast-${friend.id}` }, input, canvas,
        ui.el('span', { className: 'cast-kind', text: friend.kind }), ui.el('span', { className: 'cast-nature', text: friend.nature }));
      const ctrl = ui.createMascotController(canvas, { character: friend.id, dress: '', size: opts.size || 118, lowPower });
      box.addEventListener('mouseenter', () => { if (locked) return; if (ctrl.getState() === 'idle') ctrl.setState('greet'); if (friend.id !== chosen) say.textContent = friend.hello; });
      box.addEventListener('mouseleave', () => { if (ctrl.getState() === 'greet') ctrl.setState('idle'); if (friend.id !== chosen) say.textContent = cast.find(chosen).picked; });
      box.addEventListener('click', () => { if (!locked && friend.id === chosen) pick(friend); });
      cards.set(friend.id, { box, input, ctrl }); live.push(ctrl); row.appendChild(box);
    }
    mark();
    const closet = opts.wardrobe && root.CEmongWardrobe ? root.CEmongWardrobe.build({
      onPeek: (id, text) => { dressUp(id === null ? undefined : cast.wear({ dress: id }, new Date())); say.textContent = text || cast.find(chosen).picked; },
      onWear: (id) => { dress = id; dressUp(); const own = cards.get(chosen).ctrl.mascot; own.setState(id === 'none' ? 'idle' : 'show'); }
    }) : null;
    return ui.el('div', { className: 'cast-picker' }, say, row, closet,
      ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' }, ui.el('label', { className: 'field-label', for: 'field-pet-name', text: '이름 지어 주기' }), locked ? f.lockBadge() : null),
        name, ui.el('p', { className: 'field-help', text: '친구마다 성격도 말투도 달라. 이름은 비워 두면 원래 이름으로 부를게. 언제든 설정에서 바꿀 수 있어.' })));
  }
  root.CEmongSettingsCast = { buildCastPicker, release };
})(window);
