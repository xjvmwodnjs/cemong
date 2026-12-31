/* 대화창의 탭 전환과, 읽던 자리를 지키는 스크롤 */
(function (root) {
  'use strict';

  const NEAR_BOTTOM_PX = 48;

  // panels: { 이름: 요소 }, 단추에는 data-tab으로 이름이 적혀 있다. 화살표로도 옮긴다.
  function createTabs({ buttons, panels, onShown }) {
    function show(name) {
      for (const btn of buttons) { const on = btn.dataset.tab === name; btn.classList.toggle('is-active', on); btn.setAttribute('aria-selected', String(on)); }
      for (const [key, panel] of Object.entries(panels)) { panel.classList.toggle('is-active', key === name); panel.hidden = key !== name; }
      onShown(name);
    }
    buttons.forEach((btn, i) => {
      btn.addEventListener('click', () => show(btn.dataset.tab));
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
        next.focus(); show(next.dataset.tab);
      });
    });
    return { show: show, isOn: (name) => () => !panels[name].hidden };
  }

  // 위로 올려 읽고 있으면 끌어내리지 않고 "새 답 보기"를 띄운다.
  function createFollow({ scroll, button }) {
    let away = false;
    const down = () => root.requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
    function force() { away = false; button.classList.add('hidden'); down(); }
    scroll.addEventListener('scroll', () => {
      away = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > NEAR_BOTTOM_PX;
      if (!away) button.classList.add('hidden');
    });
    button.addEventListener('click', force);
    return { follow: () => { if (away) button.classList.remove('hidden'); else down(); }, force: force,
      stay: (go) => { away = true; root.requestAnimationFrame(go); } }; // 맨 아래가 아닌 자리를 보러 갈 때
  }

  root.CEmongChatView = { createTabs: createTabs, createFollow: createFollow };
})(window);
