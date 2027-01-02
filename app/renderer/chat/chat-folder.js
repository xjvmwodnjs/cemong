/* 폴더 맡기기: "+" 메뉴의 "폴더 맡기기"와, 맡은 동안 입력창 위에 떠 있는 줄 */
(function (root) {
  'use strict';

  function createFolderController(opts) {
    const { api, ui, button, slot } = opts;
    let state = null; // { on, open, name, path, run, trust }
    let busy = false;

    const small = (text, onClick, title) => ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: text, title: title || '', onClick: onClick });
    function draw() {
      const open = Boolean(state && state.open);
      button.classList.toggle('hidden', !state || !state.on);
      button.classList.toggle('is-on', open);
      button.setAttribute('aria-pressed', String(open));
      const label = button.querySelector('.menu-label'); if (label) label.textContent = open ? '폴더 그만 맡기기' : '폴더 맡기기';
      ui.clear(slot);
      slot.classList.toggle('hidden', !open);
      if (!open) return;
      slot.appendChild(ui.el('span', { className: 'folder-name', title: state.path }, ui.icon('folder', 14), ui.el('span', { className: 'folder-name-text', text: state.name })));
      slot.appendChild(ui.el('span', { className: 'folder-how', text: (state.edit === false ? '읽기만 해' : state.trust ? '고치기는 묻지 않고 하는 중' : '고칠 때마다 물어볼게') + (state.deep === false ? ' · 이 폴더만' : '') }));
      const more = ui.el('span', { className: 'folder-more' });
      if (state.trust) more.appendChild(small('다시 묻기', () => act(() => api.folder.ask()), '파일을 고칠 때마다 카드로 물어봐'));
      if (state.edit !== false && state.deep !== false) more.appendChild(small('OpenCode로 열기', openOther, '이 폴더에서 사내 OpenCode 창을 열어. 그 창에서는 OpenCode의 승인 방식을 따라'));
      more.appendChild(small('그만 맡기기', () => act(() => api.folder.close())));
      slot.appendChild(more);
    }
    async function refresh() {
      const res = await api.folder.status();
      if (res && res.ok) { state = res.item; draw(); }
    }
    async function act(fn) {
      if (busy) return null;
      busy = true; button.disabled = true;
      const res = await fn();
      busy = false; button.disabled = false;
      if (res && res.ok === false && !res.canceled) opts.onToast(res.error || '지금은 할 수 없어.', 'error');
      await refresh();
      return res;
    }
    async function openOther() {
      const res = await act(() => api.folder.openCode());
      if (res && res.ok) opts.onToast('OpenCode 창을 열었어. 그 창에서 한 일은 내가 가리거나 되돌릴 수 없어.');
    }
    async function toggle() {
      if (state && state.open) { await act(() => api.folder.close()); return; }
      const res = await act(() => api.folder.pick());
      if (res && res.ok) opts.onPicked(state);
    }

    if (!api || !api.folder) return { refresh: () => {} };
    button.addEventListener('click', toggle);
    if (api.on) api.on('data:changed', (p) => { if (p && (p.kind === 'folder' || p.kind === 'all')) refresh(); });
    if (api.on) api.on('settings:changed', refresh);
    refresh();
    return { refresh: refresh };
  }

  const exported = { createFolderController: createFolderController };
  if (root && typeof root === 'object') root.CEmongChatFolder = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
