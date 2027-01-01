/* 눌러서 여는 작은 메뉴. 한 번에 하나만 열리고, 고르거나 바깥을 누르거나 Esc를 누르면 닫힌다. */
(function (root) {
  'use strict';

  const EDGE = 8;
  const GAP = 6;
  let current = null; // 지금 열린 메뉴

  // 단추 아래에 놓되, 자리가 없으면 위로 올리고 창 밖으로 나가지 않게 한다.
  function spot(button, size, view, align) {
    const left = align === 'left' ? button.left : button.right - size.width;
    const below = button.bottom + GAP + size.height <= view.height - EDGE;
    return {
      left: Math.max(EDGE, Math.min(left, view.width - size.width - EDGE)),
      top: below ? button.bottom + GAP : Math.max(EDGE, button.top - GAP - size.height)
    };
  }

  // 단추에 메뉴를 붙인다. once: 닫을 때 메뉴를 화면에서 떼어 낸다(그때그때 만드는 메뉴).
  function attach(opts) {
    const ui = opts.ui || root.CEmongUI;
    const button = opts.button;
    const menu = opts.menu;
    const doc = opts.doc || root.document;
    // 뒤를 덮는 판. 바깥을 누르면 닫히고, 그 아래 단추가 덩달아 눌리지 않는다(제목줄처럼 끌리는 곳도 눌린다)
    const shade = ui.el('div', { className: 'menu-shade', onClick: () => close(false) });
    let open = false;

    menu.classList.add('menu', 'hidden');
    const items = () => Array.from(menu.querySelectorAll('.menu-item')).filter((b) => !b.disabled && !b.classList.contains('hidden'));

    function onKey(e) {
      if (e.isComposing) return;
      if (e.key === 'Escape') { stop(e); close(true); return; }
      if (e.key === 'Tab') { // 메뉴 안에서 옮겨 다니고, 끝을 지나면 닫는다. 날짜 칸은 연·월·일을 스스로 옮겨 다닌다
        const all = Array.from(menu.querySelectorAll('button, input')).filter((n) => !n.disabled && !n.classList.contains('hidden'));
        const next = all[all.indexOf(doc.activeElement) + (e.shiftKey ? -1 : 1)];
        if (doc.activeElement && doc.activeElement.type === 'date' && menu.contains(doc.activeElement)) return;
        if (next) { stop(e); next.focus(); } else close(true);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (!step || (e.target && e.target.tagName === 'INPUT')) return;
      stop(e);
      const list = items();
      const at = list.indexOf(doc.activeElement);
      const next = list[(at + step + list.length) % list.length] || list[0];
      if (next) next.focus();
    }
    function stop(e) { e.preventDefault(); e.stopPropagation(); }

    function show() {
      if (open) return;
      if (current) current.close(false);
      open = true;
      current = self;
      doc.body.appendChild(shade);
      doc.body.appendChild(menu);
      menu.classList.remove('hidden');
      button.setAttribute('aria-expanded', 'true');
      if (button.getBoundingClientRect && menu.style) {
        const zoom = root.CEmongZoom;
        const at = spot(zoom ? zoom.rect(button) : button.getBoundingClientRect(), { width: menu.offsetWidth, height: menu.offsetHeight }, zoom ? zoom.view() : { width: root.innerWidth, height: root.innerHeight }, opts.align);
        menu.style.left = at.left + 'px';
        menu.style.top = at.top + 'px';
      }
      doc.addEventListener('keydown', onKey, true); // Esc가 창을 닫기 전에 먼저 받는다
      const first = items()[0];
      if (first) first.focus();
      if (opts.onOpen) opts.onOpen();
    }

    function close(back) {
      if (!open) return;
      open = false;
      if (current === self) current = null;
      doc.removeEventListener('keydown', onKey, true);
      shade.remove();
      menu.classList.add('hidden');
      button.setAttribute('aria-expanded', 'false');
      if (opts.once) menu.remove();
      if (back) button.focus();
      if (opts.onClose) opts.onClose();
    }

    button.setAttribute('aria-haspopup', 'true');
    button.setAttribute('aria-expanded', 'false');
    // 고른 일이 다른 것을 열 수 있으니 먼저 닫는다.
    menu.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('.menu-item')) close(false); }, true);

    menu.addEventListener('focusout', (e) => { if (open && e.relatedTarget && !menu.contains(e.relatedTarget)) close(false); });

    const self = { open: show, close: close, toggle: () => (open ? close(true) : show()), isOpen: () => open };
    return self;
  }

  // 메뉴 한 줄. { icon, label, desc, danger, on, onClick }
  function item(ui, it) {
    return ui.el('button', { type: 'button', className: 'menu-item' + (it.danger ? ' is-danger' : '') + (it.on ? ' is-on' : ''), onClick: it.onClick },
      it.icon ? ui.el('span', { className: 'menu-icon' }, ui.icon(it.icon, 16)) : null,
      ui.el('span', { className: 'menu-text' }, ui.el('span', { className: 'menu-label', text: it.label }), it.desc ? ui.el('span', { className: 'menu-desc', text: it.desc }) : null));
  }

  // 그 자리에서 만들어 바로 연다. items에 요소를 그대로 넣어도 된다.
  function show(button, items, opts) {
    const o = opts || {};
    const ui = o.ui || root.CEmongUI;
    const menu = ui.el('div', { className: 'menu', 'aria-label': o.label || '메뉴' }, ...items.filter(Boolean).map((it) => (it.tagName ? it : item(ui, it))));
    const made = attach({ ui: ui, button: button, menu: menu, doc: o.doc, align: o.align, once: true, onClose: o.onClose });
    made.open();
    return made;
  }

  const exported = { attach: attach, show: show, item: item, spot: spot, isOpen: () => Boolean(current) };
  if (root && typeof root === 'object') root.CEmongMenu = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
