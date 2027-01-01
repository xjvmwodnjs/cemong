(function (root) {
  'use strict';
  const api = root.cemong;
  const button = document.getElementById('btnChatTeam');
  const badge = document.getElementById('badgeChatTeam');
  const label = '팀 창에서 동료 대화 열기';
  let turn = 0;

  async function refresh() {
    const read = ++turn;
    let status;
    try { status = await api.peers?.status(); } catch { status = null; }
    if (read !== turn) return;
    const n = (status?.waiting || 0) + (status?.fresh || 0);
    badge.textContent = n ? String(n) : '';
    badge.classList.toggle('hidden', !n);
    button.setAttribute('aria-label', n ? `${label}, 새 소식 ${n}개` : label);
  }
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    const failed = (message) => root.CEmongUI.showToast(document.getElementById('toastSlot'), message || '팀 창을 열지 못했어. 다시 눌러 줘.', 'error');
    try {
      const r = await api.peers?.open({});
      if (!r?.ok) failed(r?.error);
    } catch { failed(); } finally { button.disabled = false; }
  });
  api.on('data:changed', (e) => { if (e?.kind === 'peers') void refresh(); });
  void refresh();
})(window);
