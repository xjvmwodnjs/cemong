/* 빈 대화에 놓는 추천 말. 지금 해 봐야 소용없는 말(먹인 자료가 없는데 "먹인 자료 요약해 줘")은 보여 주지 않는다. */
(function (root) {
  'use strict';

  const MAX = 3;
  const SCREEN = { label: '메모장 열어 줘', text: '메모장 열어 줘' };

  const placeStarter = (name) => ({ label: name + '에 새로 온 것 봐 줘', text: name + ' 열어서 새로 온 것 있는지 봐 줘' });

  // 화면 대신 하기를 회사 정책이 막았는가. 도움말에 그 묶음을 보일지 정한다. 아직 안 켰을 뿐이면 보인다(시키면 해도 될지 물어본다).
  function screenAllowed(settings, locked) {
    const l = locked || {}; const computer = (settings && settings.computer) || {}; const can = (settings && settings.capabilities) || {};
    if (l['capabilities.computer'] === false || (l['computer.mode'] !== undefined && l['computer.mode'] !== 'drive') || computer.tasks === false) return false;
    return can.computer !== false || computer.mode === 'off' || computer.mode === undefined;
  }

  // 먼저 권하는 것은 켜 둔 사람에게만. 웹과 사내 연결로 되는 일이 더 많다
  const screenOn = (settings) => Boolean(settings && settings.capabilities && settings.capabilities.computer === true && settings.computer && settings.computer.mode === 'drive');

  // have: { feed: 먹인 자료 수, todo: 남은 할 일 수 }. 아직 세지 못한 것은 있다고 보지 않는다.
  function pickStarters(starters, have, screen, place) {
    const usable = (starters || []).filter((s) => !s.needs || have[s.needs] > 0);
    return (place ? [placeStarter(place)] : []).concat(screen ? [SCREEN] : [], usable).slice(0, MAX);
  }

  function createStartersController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const have = { feed: 0, todo: 0 };
    let starters = []; let screen = false; let place = ''; let shown = '';

    function render() {
      const items = pickStarters(starters, have, screen, place);
      const key = JSON.stringify(items);
      if (key === shown) return; // 같은 것을 다시 그리면 누르려던 단추가 사라진다
      shown = key;
      ui.clear(opts.list);
      for (const s of items) opts.list.appendChild(ui.el('button', { type: 'button', className: 'starter-btn', text: s.label, onClick: () => opts.onSay(s.text) }));
      opts.list.appendChild(ui.el('button', { type: 'button', className: 'starter-more', text: '다른 것도 볼래', onClick: () => opts.onMore() }));
    }

    return {
      set: (next) => { starters = next.starters || []; screen = Boolean(next.screen); place = next.place || ''; render(); },
      prompts: () => pickStarters(starters, have, screen, place).map((s) => s.text),
      count: (kind, n) => { if (have[kind] !== n) { have[kind] = n; render(); } }
    };
  }

  const exported = { createStartersController: createStartersController, pickStarters: pickStarters, screenAllowed: screenAllowed, screenOn: screenOn };
  if (root && typeof root === 'object') root.CEmongChatStarters = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
