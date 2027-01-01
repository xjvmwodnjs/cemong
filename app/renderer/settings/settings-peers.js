/* 설정 "동료와 묻고 답하기" 카드. 무엇을 누구에게 알려 줄지는 팀 보관함의 동료 탭에서 정하고, 여기서는 켜기와 답하는 방법만 고른다 */
(function (root) {
  'use strict';
  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const { el } = ui;
  const api = () => root.cemong?.peers;
  let refresh = null;
  if (typeof root.cemong?.on === 'function') root.cemong.on('data:changed', (p) => { if (refresh && p && ['peers', 'all'].includes(p.kind)) refresh(); });

  function lineOf(s) {
    if (!s) return ['', '이 실행에서는 동료 기능을 쓸 수 없어.'];
    if (s.left) return [' is-error', '전에 쓰던 우편함에서 내 자료를 아직 거두지 못했어. 그 우편함에 이어지면 저절로 거둘게.'];
    if (s.off) return ['', '지금은 꺼져 있어. 켜도 네가 주제를 열기 전에는 아무 자료도 나가지 않아.'];
    if (!s.on) return [' is-error', s.why || ''];
    if (s.conflict) return [' is-error', '다른 PC에서도 이 번호로 쓰고 있어. 팀 보관함의 동료 탭에서 어느 PC로 쓸지 골라 줘.'];
    if (s.error) return [' is-error', s.error];
    return [' is-ok', `우편함에 이어져 있어. 내 확인 번호 ${s.number}${s.waiting ? ` · 나를 기다리는 질문 ${s.waiting}개` : ''}`];
  }
  function buildPeers(ctx, makeCard) {
    const line = el('div', { className: 'status-box', role: 'status', text: '확인하는 중...' });
    const more = el('div', { className: 'field-list' });
    const open = el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '동료 화면 열기', onClick: () => api()?.open() });
    refresh = async () => {
      const s = api() ? await api().status() : null;
      const [cls, text] = lineOf(s);
      line.className = `status-box${cls}`;
      line.textContent = text;
      more.classList.toggle('hidden', !s || s.off === true);
    };
    const locked = f.isLocked(ctx.policy, 'peers.reply');
    const now = f.getPath(ctx.settings, 'peers.reply', 'auto');
    const ways = [['auto', '열어 둔 주제는 바로 답하기', '자리에 없어도 답해. 무엇을 알려 줬는지 목록에 남아.'], ['ask', '매번 나에게 먼저 묻기', '내가 볼 때까지 상대는 기다려야 해.']];
    const grid = el('div', { className: 'radio-grid', role: 'radiogroup', 'aria-label': '동료가 물었을 때' }, ways.map(([value, title, desc]) => el('label', { className: `radio-card${now === value ? ' is-selected' : ''}` },
      el('input', { type: 'radio', name: 'radio-peers-reply', value, checked: now === value, disabled: locked, onChange: () => ctx.savePatch({ peers: { reply: value } }, true) }),
      el('span', null, el('span', { className: 'radio-title', text: title }), el('span', { className: 'radio-desc', text: desc })))));
    more.append(
      el('div', { className: 'field-row' }, el('div', { className: 'field-label-bar' }, el('span', { className: 'field-label', text: '동료가 물었을 때' }), locked ? f.lockBadge() : null), grid),
      f.toggleField(ctx, { path: 'peers.offer', label: '모두가 알아도 될 자료를 보면 먼저 물어보기', desc: '공지나 안내처럼 보이는 자료가 들어오면 "다른 담당자들한테 보여도 될까?"라고 물어봐. 허락하기 전에는 아무에게도 안 보여.' }),
      f.toggleField(ctx, { path: 'peers.awake', label: '자리를 비운 동안 PC가 잠들지 않게 하기', desc: 'PC가 켜져 있으면 자리에 없어도 답하지만, 절전에 들어가면 깰 때까지 못 해. 켜 두면 전원이 꽂혀 있는 동안 저절로 잠들지 않아. 화면은 꺼지고, 덮개를 닫거나 전원 단추를 누르면 잠들어.' }));
    void refresh();
    return makeCard('peers', '동료와 묻고 답하기', '동료 PC에 있는 CE몽과 묻고 답해. 팀 보관함과 같은 곳을 우편함으로 쓰고, 쪽지는 받는 사람만 열 수 있게 잠가서 보내.',
      f.toggleField(ctx, { path: 'capabilities.peers', label: '동료 기능 쓰기', desc: '켜면 내 별명이 동료들에게 보여.', onChange: async (on) => { await ctx.savePatch({ capabilities: { peers: on } }); await refresh(); } }), line, more, el('div', { className: 'input-row' }, open));
  }
  root.CEmongSettingsPeers = { buildPeers };
})(window);
