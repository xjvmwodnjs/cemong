/* 과제 장부 화면들이 함께 쓰는 조각: 말, 날짜, 창, 메뉴, 확인 묻기, 캐릭터 몸짓 */
(function (root) {
  'use strict';
  const { el, clear, icon, showToast, createMascotController } = root.CEmongUI;

  const KINDS = {
    progress: { label: '진행', hint: '지금 하고 있는 일' }, decision: { label: '결정', hint: '이렇게 하기로 한 것' }, result: { label: '결과', hint: '해 보니 나온 것' },
    meeting: { label: '회의', hint: '모여서 나눈 이야기' }, risk: { label: '위험', hint: '늦어지거나 잘못될 수 있는 것', track: true }, ask: { label: '요청', hint: '누군가 해 줘야 하는 것', track: true },
    milestone: { label: '마일스톤', hint: '날짜가 있는 큰 일정', track: true }, note: { label: '메모', hint: '그냥 적어 두기' }
  };
  const STAGES = { ready: '준비', doing: '진행', hold: '멈춤', done: '끝' };
  const TONES = { red: '챙겨야 함', yellow: '살펴보기', green: '순조로움', gray: '쉬는 중' };
  const DAY = 86400000;
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => keyOf(new Date());
  const daysTo = (day) => Math.round((Date.parse(day) - Date.parse(today())) / DAY);
  const dday = (day) => { const n = daysTo(day); return n === 0 ? '오늘' : n > 0 ? `D-${n}` : `${-n}일 지남`; };
  const monthDay = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  function dayLabel(day) {
    const n = daysTo(day);
    const d = new Date(`${day}T00:00:00`);
    const base = `${day.slice(0, 4) === today().slice(0, 4) ? '' : `${day.slice(0, 4)}년 `}${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일`;
    return n === 0 ? `오늘 · ${base}` : n === -1 ? `어제 · ${base}` : base;
  }
  const failed = (r) => r?.error || '알 수 없는 이유로 안 됐어. 다시 한 번 눌러 줄래?';
  const toast = (text, kind) => showToast(document.getElementById('toastSlot'), text, kind);

  // 버튼 한 개. 누르는 동안은 다시 눌리지 않는다.
  function button(label, onClick, { cls = 'btn btn-sm', name, title, pressed, after } = {}) {
    const b = el('button', { type: 'button', className: cls, title, 'aria-label': title && !label ? title : undefined, 'aria-pressed': pressed === undefined ? undefined : String(pressed) }, name ? icon(name, 15) : null, label || null);
    b.addEventListener('click', async (e) => { if (b.disabled) return; b.disabled = true; try { await onClick(e, b); } finally { b.disabled = false; after?.(); } });
    return b;
  }

  // 화면 가운데 뜨는 창. Esc와 바깥 누르기로 닫히고, 닫으면 누르던 곳으로 초점이 돌아간다.
  function sheet({ title, body, foot, wide = false, onClose = () => {} }) {
    const from = document.activeElement;
    const head = el('h2', { className: 'sheet-title', text: title });
    const box = el('div', { className: `sheet${wide ? ' is-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('header', { className: 'sheet-head' }, head, button('', () => close(), { cls: 'btn btn-ghost btn-icon', name: 'close', title: '닫기' })), el('div', { className: 'sheet-body' }, body), foot ? el('footer', { className: 'sheet-foot' }, foot) : null);
    const cover = el('div', { className: 'sheet-cover' }, box);
    let down = null; // 글을 끌어 고르다 바깥에서 놓은 것은 닫기로 보지 않는다
    cover.addEventListener('mousedown', (e) => { down = e.target; });
    cover.addEventListener('click', (e) => { if (e.target === cover && down === cover) close(); });
    function keys(e) {
      if (cover !== [...document.querySelectorAll('.sheet-cover')].at(-1)) return;
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...box.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter((n) => !n.disabled && n.offsetParent !== null);
      const [first, last] = [f[0], f.at(-1)];
      if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); } else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
    }
    let open = true;
    function close() { if (!open) return; open = false; document.removeEventListener('keydown', keys, true); cover.remove(); from?.focus?.(); onClose(); }
    document.addEventListener('keydown', keys, true);
    document.body.appendChild(cover);
    (box.querySelector('[data-first]') || box.querySelector('.sheet-body input, .sheet-body textarea, .sheet-foot .btn-primary') || head).focus?.();
    return { close, box };
  }
  // 되돌리기 어려운 일 앞에서 한 번 묻는다.
  function ask({ title, text, yes = '응, 할래', no = '아니', danger = false }) {
    return new Promise((resolve) => {
      let answer = false;
      const go = button(yes, () => { answer = true; s.close(); }, { cls: `btn ${danger ? 'btn-danger' : 'btn-primary'}` });
      const s = sheet({ title, body: el('p', { className: 'sheet-text', text }), foot: [button(no, () => s.close(), { cls: 'btn' }), go], onClose: () => resolve(answer) });
      go.focus();
    });
  }
  // 버튼 밑에 뜨는 메뉴. items: [{ label, run, danger, name }]
  function menu(anchor, items) {
    document.querySelector('.pop-menu')?.remove();
    const box = el('div', { className: 'pop-menu', role: 'menu' });
    const close = (back) => { box.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', keys, true); if (back) anchor.focus(); };
    const out = (e) => { if (!box.contains(e.target)) close(false); };
    const list = items.filter(Boolean).map((it) => el('button', { type: 'button', role: 'menuitem', className: `pop-item${it.danger ? ' is-danger' : ''}`, onClick: () => { close(true); void it.run(); } }, it.name ? icon(it.name, 14) : null, it.label));
    const keys = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(true); }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      list[(list.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
    };
    for (const it of list) box.appendChild(it);
    document.body.appendChild(box);
    const at = root.CEmongZoom.rect(anchor); const view = root.CEmongZoom.view();
    box.style.left = `${Math.max(8, Math.min(at.right - box.offsetWidth, view.width - box.offsetWidth - 8))}px`;
    box.style.top = `${at.bottom + box.offsetHeight + 8 > view.height ? Math.max(8, at.top - box.offsetHeight - 4) : at.bottom + 4}px`;
    document.addEventListener('mousedown', out, true); document.addEventListener('keydown', keys, true);
    list[0]?.focus();
  }

  const field = (label, input, hint) => el('label', { className: 'field' }, el('span', { className: 'field-label', text: label }), input, hint ? el('span', { className: 'field-hint', text: hint }) : null);
  const pick = (values, value, attrs = {}) => { const s = el('select', { className: 'select', ...attrs }, Object.entries(values).map(([v, t]) => el('option', { value: v, text: t }))); s.value = value; return s; };
  const kindBadge = (kind) => el('span', { className: `kind kind-${kind}`, text: KINDS[kind]?.label || kind });
  const toneBadge = (tone) => el('span', { className: `tone tone-${tone}` }, el('i', { className: 'tone-dot', 'aria-hidden': 'true' }), TONES[tone] || tone);
  // "[이름]"처럼 가려진 자리를 눈에 띄게 보여 준다.
  const masked = (text) => String(text || '').split(/(\[[^\]\n]{1,14}\])/).map((part, i) => (i % 2 ? el('mark', { className: 'mask', text: part }) : part));

  // 제목줄의 작은 캐릭터. 잠깐 몸짓을 하고 평소로 돌아간다.
  let pet = null;
  let petTimer = 0;
  const L = {
    KINDS, STAGES, TONES, keyOf, today, daysTo, dday, monthDay, dayLabel, failed, toast, button, sheet, ask, menu, field, pick, kindBadge, toneBadge, masked,
    api: root.cemong.ledger,
    termText: (text) => text, // 업무 묶음의 말(고객 → 다른 말). team.js가 채운다
    act(name, ms = 2600) {
      const canvas = document.getElementById('teamPet');
      if (!pet && canvas && root.CEmong) pet = createMascotController(canvas, { state: 'idle', size: 44, shadow: false });
      if (!pet) return;
      clearTimeout(petTimer);
      pet.setState(name);
      if (name !== 'idle') petTimer = setTimeout(() => pet.setState('idle'), ms);
    },
    empty(state, title, text, ...actions) {
      const canvas = el('canvas', { className: 'empty-pet', 'aria-hidden': 'true' });
      const box = el('div', { className: 'empty' }, canvas, el('h3', { text: title }), el('p', { text }), actions.length ? el('div', { className: 'empty-actions' }, actions) : null);
      const ctrl = root.CEmong ? createMascotController(canvas, { state, size: 132 }) : null;
      box.leave = () => ctrl?.destroy();
      return box;
    },
    // 전에 그린 것을 치우고 새것을 담는다(캐릭터가 있으면 함께 끈다).
    fill(node, ...children) { for (const c of node.children) c.leave?.(); clear(node); for (const c of children.flat()) if (c) node.appendChild(c); }
  };
  root.CEmongLedger = L;
})(window);
