(function (root) {
  'use strict';

  const OPTIONS = [
    { value: 'ask', label: '바꾸는 일마다 묻기', desc: '파일을 고칠 때마다 물어봐.\n새 파일을 저장할 때도 물어봐.' },
    { value: 'smart', label: '중요한 것만 묻기', desc: '이 PC 안에서 되돌릴 수 있는 일은 바로 해.\n팀에 올리거나, 명령을 돌리거나, 화면을 대신 맡을 땐 물어봐.' },
    { value: 'auto', label: '알아서 하기', desc: '시킨 일은 묻지 않고 끝까지 해.\n지우기처럼 되돌리기 어려운 일이나, 메일처럼 남이 쓴 글을 읽은 뒤 밖으로 나가는 일은 물어봐.' }
  ];

  function buildApproval(ctx, makeCard) {
    const ui = ctx.ui || root.CEmongUI;
    return makeCard('approval', '물어보는 정도', '일을 맡겼을 때 언제 먼저 물어볼지 골라.',
      root.CEmongSettingsFields.radioCardsField(ctx, { path: 'approval.mode', label: '언제 물어볼까?', options: OPTIONS }),
      ui.el('p', { className: 'field-help', text: '보내기·결재·삭제 단추는 언제나 직접 눌러.' }),
      ui.el('p', { className: 'field-help', text: "말로도 바꿀 수 있어. '중요한 것만 물어봐'라고 해 봐." }));
  }

  root.CEmongSettingsApproval = { buildApproval, OPTIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.CEmongSettingsApproval;
})(typeof window !== 'undefined' ? window : globalThis);
