/* 설정 "자동으로 가져오기" 카드: 연결 파일의 sync 목록을 사용자가 하나씩 켜고 끈다. 목록이 없으면 보이지 않는다. */
(function (root) {
  'use strict';

  let activeRefresh = null;
  if (root && root.cemong && typeof root.cemong.on === 'function') {
    root.cemong.on('data:changed', (p) => {
      if (activeRefresh && p && ['connections', 'feed', 'all'].includes(p.kind)) activeRefresh();
    });
  }

  // 마지막으로 가져온 때와 막힌 까닭을 한 줄로 만든다.
  function statusText(item, ui) {
    if (item.note) return item.note;
    if (!item.enabled) return item.everyMin + '분마다 새로 온 것을 가져와.';
    if (!item.lastAt) return '곧 처음으로 가져올 거야.';
    return item.everyMin + '분마다 · 마지막 ' + ui.formatShortDate(item.lastAt) + ' ' + ui.formatTime(item.lastAt);
  }

  function buildSyncCard(ctx, makeCard) {
    const ui = ctx.ui || root.CEmongUI;
    const api = ctx.sync || (root.cemong && root.cemong.connections) || {};
    const listSlot = ui.el('div', { className: 'feat-set-list' });
    const errSlot = ui.el('div', { className: 'feat-errors hidden' });
    const card = makeCard('sync', '자동으로 가져오기',
      '사내 메일이나 일정을 정해진 간격으로 읽어 내 자료로 넣어 줘. 켠 것만 가져오고, 원래 메일은 건드리지 않아.', listSlot, errSlot);
    card.classList.add('hidden');

    function row(item) {
      const id = 'sync-toggle-' + item.id;
      const toggle = ui.el('input', {
        id: id, type: 'checkbox', className: 'switch-input', checked: Boolean(item.enabled), disabled: !item.allowed,
        onChange: async () => {
          const next = toggle.checked;
          toggle.disabled = true;
          const res = await Promise.resolve(api.setSync(item.id, next)).catch(() => null);
          if (!res || res.ok === false) {
            toggle.checked = !next;
            toggle.disabled = false;
            if (ctx.toast) ctx.toast((res && res.error) || '바꾸지 못했어. 다시 해줄래?', 'error');
            return;
          }
          load();
        }
      });
      return ui.el('div', { className: 'feat-set-item' },
        ui.el('div', { className: 'feat-set-main' },
          ui.el('div', { className: 'field-label-bar' },
            ui.el('label', { className: 'field-label', for: id, text: item.label }),
            ui.el('span', { className: 'badge badge-cream', text: item.kindLabel || '자료' })),
          ui.el('p', { className: item.note ? 'feat-need-note' : 'field-help feat-set-about', text: statusText(item, ui) })),
        ui.el('span', { className: 'switch' }, toggle));
    }

    async function load() {
      if (typeof api.syncList !== 'function') return;
      const res = await Promise.resolve(api.syncList()).catch(() => null);
      if (!res || res.ok === false) return;
      const items = Array.isArray(res.items) ? res.items : [];
      const errors = Array.isArray(res.errors) ? res.errors : [];
      card.classList.toggle('hidden', items.length + errors.length === 0);
      ui.clear(listSlot);
      ui.clear(errSlot);
      for (const item of items) listSlot.appendChild(row(item));
      errSlot.classList.toggle('hidden', errors.length === 0);
      if (errors.length) errSlot.appendChild(ui.el('p', { className: 'feat-errors-title', text: '읽지 못한 항목' }));
      for (const e of errors) errSlot.appendChild(ui.el('p', { className: 'feat-error-line', text: e.id + ' · ' + e.reason }));
    }

    activeRefresh = load;
    load();
    return card;
  }

  const exported = { buildSyncCard: buildSyncCard, statusText: statusText };
  if (root && typeof root === 'object') root.CEmongSettingsSync = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
