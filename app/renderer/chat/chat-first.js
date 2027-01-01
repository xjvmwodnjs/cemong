/* 첫걸음: 처음 쓰는 사람이 빈 대화에서 세 가지를 직접 해 보게 한다. 했는지는 남은 기록으로 안다.
   처음 안내를 지나온 사람에게만 보이고(guide.seen의 first:on), 다 하거나 접으면 다시 나오지 않는다(first:off). */
(function (root) {
  'use strict';

  const STEPS = [
    { id: 'talk', icon: 'sparkles', label: '말 걸어 보기', why: '"뭐 할 수 있어?"부터 물어볼래?', go: '물어보기', run: (o) => o.onSay('뭐 할 수 있어?') },
    { id: 'todo', icon: 'calendar', label: '할 일 맡기기', why: '때가 되면 내가 먼저 알려 줄게.', go: '적어 보기', run: (o) => o.onFill('내일 오후 3시까지 보고서 초안 할 일로 추가해 줘') },
    { id: 'feed', icon: 'file', label: '파일 읽히기', why: '놓자마자 할 일과 기한을 찾아 줄게.', go: '연습 메일로', run: (o) => o.onSample(), other: '내 파일로', also: (o) => o.onPick() }
  ];

  // "화면 둘러보기"에서 짚는 곳(shared/tour.js)
  const TOUR = [
    { at: '.composer-box', title: '여기에 적으면 돼', text: '궁금한 것도, 시킬 일도 평소 말하듯이 적고 Enter를 눌러.' },
    { at: '#btnAdd', title: '맡길 것 붙이기', text: '파일을 붙이거나, 보고 있던 창이나 폴더의 일을 맡겨. 파일은 이 창에 끌어다 놓아도 돼.' },
    { at: '.tabs', title: '할 일과 자료', text: '적어 둔 할 일과 읽어 둔 자료는 여기 모여 있어.' },
    { at: '#btnFind', title: '어디 있는지 모를 때', text: '지난 대화, 할 일, 자료, 설정까지 한 번에 찾아 줘.' },
    { at: '#btnNewChat', title: '다른 이야기를 할 때', text: '새로 시작해도 앞 대화는 지난 대화에 남아 있어.' },
    { at: '#btnMore', title: '나머지는 여기', text: '할 수 있는 일, 팀 보관함, 설정이 들어 있어. 이 안내도 "할 수 있는 일"에서 다시 볼 수 있어.' }
  ];

  function createFirstController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const api = opts.api;
    const guide = opts.guide;
    const done = (id) => guide.has('first:' + id);
    let shown = '';
    const active = () => guide.has('first:on') && !guide.has('first:off');
    /* 빈 대화에서는 가운데에 둔다. 하나 해 보고 나면 그 아래에 이어서 보이고, 이야기가 더 이어지면 비켜서 "오늘 보기"로 옮긴다. */
    let under = -1;
    function place() {
      const n = opts.list ? opts.list.childElementCount : 0;
      if (!opts.list) return;
      if (!n) { under = -1; opts.home.after(opts.slot); }
      else if (n === under) { opts.list.after(opts.slot); opts.slot.scrollIntoView({ block: 'nearest' }); }
      else if (opts.slot.parentNode !== opts.drawer) opts.drawer.appendChild(opts.slot);
    }

    function draw() {
      const show = active();
      const key = [show, ...STEPS.map((s) => done(s.id))].join();
      if (key === shown) return; // 같은 것을 다시 그리면 누르려던 단추가 사라진다
      shown = key;
      opts.slot.classList.toggle('hidden', !show);
      if (opts.onShown) opts.onShown(show);
      ui.clear(opts.slot);
      if (!show) return;
      const count = STEPS.filter((s) => done(s.id)).length;
      const row = (s) => {
        const ok = done(s.id);
        return ui.el('li', { className: 'first-row' + (ok ? ' is-done' : '') },
          ui.el('span', { className: 'first-mark', 'aria-hidden': 'true' }, ui.icon(ok ? 'check' : s.icon, 15)),
          ui.el('span', { className: 'first-text' },
            ui.el('span', { className: 'first-label', text: s.label }),
            ui.el('span', { className: 'first-why', text: ok ? '해 봤어!' : s.why })),
          ok ? null : ui.el('span', { className: 'first-go' }, ui.el('button', { type: 'button', className: 'btn btn-sm', text: s.go, onClick: () => s.run(opts) }),
            s.other ? ui.el('button', { type: 'button', className: 'link-btn', text: s.other, onClick: () => s.also(opts) }) : null));
      };
      opts.slot.appendChild(ui.el('section', { className: 'first-card', 'aria-label': '첫걸음' },
        ui.el('div', { className: 'first-head' },
          ui.el('h2', { className: 'first-title', text: '이것부터 해 볼까?' }),
          ui.el('span', { className: 'first-count', text: count + ' / ' + STEPS.length })),
        ui.el('ul', { className: 'first-list' }, ...STEPS.map(row)),
        ui.el('div', { className: 'first-foot' },
          ui.el('button', { type: 'button', className: 'link-btn', text: '화면 둘러보기', onClick: () => opts.onTour() }),
          ui.el('button', { type: 'button', className: 'link-btn', text: '이제 그만 볼래', onClick: async () => { await guide.mark('first:off'); draw(); } }))));
    }

    // 하나 해 봤다. 마지막 하나였으면 축하하고 카드를 치운다.
    async function did(id) {
      if (!active() || done(id)) return;
      await guide.mark('first:' + id);
      if (STEPS.every((s) => done(s.id))) { await guide.mark('first:off'); opts.onToast('첫걸음 끝! 이제 편하게 뭐든 시켜 봐.'); }
      draw();
      if (opts.list && active()) setTimeout(() => { under = opts.list.childElementCount; place(); }, 300); // 답의 아래 단추까지 다 그려진 뒤
    }

    async function look(kind) {
      if (!active()) return;
      const has = async (read) => { const r = await read(); return Boolean(r && r.items && r.items.length); };
      try {
        if ((kind === 'all' || kind === 'todo') && !done('todo') && await has(() => api.todo.list())) await did('todo');
        if ((kind === 'all' || kind === 'feed') && !done('feed') && await has(() => api.feed.list())) await did('feed');
      } catch { /* 목록을 못 읽으면 다음에 다시 본다 */ }
    }

    if (api && api.on) {
      api.on('chat:event', (e) => { if (e && e.type === 'final') did('talk'); });
      api.on('data:changed', (p) => look((p && p.kind) || 'all'));
      api.on('settings:changed', draw); // 처음 안내를 막 마쳤을 때
    }
    if (opts.list && root.MutationObserver) new root.MutationObserver(place).observe(opts.list, { childList: true });
    const ready = Promise.resolve(guide.ready).then(() => { draw(); return look('all'); });
    return { ready: ready, did: did, place: place, isShown: active };
  }

  const exported = { createFirstController: createFirstController, STEPS: STEPS, TOUR: TOUR };
  if (root && typeof root === 'object') root.CEmongChatFirst = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
