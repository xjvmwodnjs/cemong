/* 비서 기능이 대화창에 저절로 나타나게 한다. 기능이 asks와 menu만 적어 두면 "더 보기" 메뉴, 할 수 있는 일, 모두 찾기, 이어 쓰기에 이름이 오른다. 화면 코드는 고치지 않는다. */
(function (root) {
  'use strict';
  const seek = (typeof require === 'function' && require('../shared/seek')) || root.CEmongSeek;

  const MENU_MOST = 6; // 메뉴가 창을 넘지 않게. 나머지는 찾기와 할 수 있는 일에서 나온다

  // opts: { ui, api, menu, before(이 앞에 넣는다), onShowCard(id), onPrompt(text) }
  function createOwnController(opts) {
    const { ui, api, menu, before } = opts;
    let items = [];
    let nodes = [];

    const run = (f) => () => { if (f.hasCards) opts.onShowCard(f.id); else if (f.asks.length) opts.onPrompt(f.asks[0]); };
    function draw() {
      for (const n of nodes) n.remove();
      const own = items.filter((f) => f.menu).slice(0, MENU_MOST);
      nodes = own.map((f) => ui.el('button', { type: 'button', className: 'menu-item', onClick: run(f) },
        ui.el('span', { className: 'menu-icon' }, ui.icon('sparkles', 16)),
        ui.el('span', { className: 'menu-text' }, ui.el('span', { className: 'menu-label', text: f.label }), f.about ? ui.el('span', { className: 'menu-desc menu-clip', text: f.about }) : null)));
      if (nodes.length) nodes.unshift(ui.el('div', { className: 'menu-line', 'aria-hidden': 'true' }));
      for (const n of nodes) menu.insertBefore(n, before);
    }

    async function load() {
      const res = api && api.features && api.features.list ? await api.features.list() : null;
      if (!res || res.ok === false) return;
      // 켜져 있어도 볼 수 있는 것이 꺼져 있으면(working: false) 눌러도 안 된다. 안 되는 것은 권하지 않는다.
      items = (res.items || []).filter((f) => f.enabled && f.working !== false).map((f) => ({ id: f.id, label: f.label, about: f.about || '', asks: f.asks || [], menu: Boolean(f.menu), hasCards: Boolean(f.hasCards), site: Boolean(f.site) }));
      draw();
      if (opts.onChange) opts.onChange();
    }

    const says = (list) => list.flatMap((f) => f.asks.map((text) => ({ title: text, prompt: text, from: f.label })));
    return {
      load: load,
      // 할 수 있는 일(도움말)에 붙일 묶음. 회사에서 만든 것이 맨 앞에 온다.
      groups: () => [{ title: '우리 팀 기능', items: says(items.filter((f) => f.site)) }, { title: '비서 기능', items: says(items.filter((f) => !f.site)) }].filter((g) => g.items.length),
      // 모두 찾기에서 이름으로 여는 기능
      find: (query, limit) => items.filter((f) => (f.hasCards || f.asks.length) && seek.hits([f.label, f.about].concat(f.asks), query)).slice(0, limit).map((f) => ({ title: f.label, sub: f.about, run: run(f) }))
    };
  }

  const exported = { createOwnController: createOwnController };
  if (root && typeof root === 'object') root.CEmongChatOwn = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
