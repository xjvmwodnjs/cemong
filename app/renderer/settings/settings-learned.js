/* 설정의 "외운 일": 이름과 순서를 보고, 팀에 나눌 글로 복사하고, 잊게 한다. 하는 것은 채팅에서 한다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  let draw = null;
  if (root.cemong && typeof root.cemong.on === 'function') root.cemong.on('data:changed', (p) => { if (draw && p && (p.kind === 'learned' || p.kind === 'all')) draw(); });

  function line(item, api, onToast) {
    const drop = ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '잊기' });
    let sure = false;
    drop.addEventListener('click', async () => {
      if (!sure) { sure = true; drop.textContent = '정말 잊을래?'; setTimeout(() => { sure = false; drop.textContent = '잊기'; }, 4000); return; }
      const r = await api.remove(item.name);
      if (r && r.ok === false) onToast(r.error, 'error');
    });
    const copy = ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '팀에 나눌 글로 복사', onClick: async () => {
      const r = await api.copy(item.name);
      onToast(r && r.ok ? '복사했어. 팀에서 site/learned.json에 넣으면 모두 쓸 수 있어.' : (r && r.error) || '복사하지 못했어.', r && r.ok ? undefined : 'error');
    } });
    return ui.el('details', { className: 'learned-row' },
      ui.el('summary', null, ui.el('strong', { text: item.name }), ui.el('span', { className: 'field-help', text: ' ' + item.steps.length + '단계' + (item.team ? ' · 팀이 넣어 줌' : '') })),
      ui.el('ol', null, ...item.steps.map((s) => ui.el('li', { text: s }))),
      item.team ? null : ui.el('div', { className: 'home-links' }, copy, drop));
  }

  function buildLearned(onToast) {
    const api = root.cemong && root.cemong.learned;
    const box = ui.el('div', { className: 'learned-list' });
    if (!api) return box;
    draw = async () => {
      const r = await api.list(); const items = (r && r.items) || [];
      ui.clear(box);
      box.appendChild(ui.el('p', { className: 'field-help', text: items.length ? '외운 일 ' + items.length + '개. 채팅에서 "' + items[0].name + ' 해 줘"처럼 부르면 AI 없이 바로 해.' : '자주 하는 일은 한 번 시킨 다음 채팅에 "방금 한 거 외워 줘"라고 해 봐. 다음부터 이름만 부르면 바로 해.' }));
      for (const item of items) box.appendChild(line(item, api, onToast));
    };
    draw();
    return box;
  }
  root.CEmongSettingsLearned = { buildLearned: buildLearned };
})(window);
