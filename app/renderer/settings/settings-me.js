/* 설정 "나에게 맞추기" 네 자리: 이름과 말투, 캐릭터, 화면과 글자, 알림과 인사. 숫자 대신 말로 고르게 한다 */
(function (root) {
  'use strict';

  const ui = root && root.CEmongUI;
  const f = root && root.CEmongSettingsFields;

  const SHORTCUT_OPTIONS = [
    { value: 'Control+Alt+M', label: 'Ctrl + Alt + M' },
    { value: 'Control+Alt+Space', label: 'Ctrl + Alt + Space' },
    { value: 'Control+Shift+Space', label: 'Ctrl + Shift + Space' },
    { value: 'Alt+Q', label: 'Alt + Q' }
  ];
  // 단축키 등록 실패 안내를 다시 그릴 때도 유지한다.
  let shortcutFailNotice = '';

  // 빠른 창 단축키 켜기·고르기 칸과 등록 실패 안내를 만든다.
  function buildShortcutBlock(ctx) {
    const u = ctx.ui || ui;
    const fields = ctx.fields || f;
    const enabled = Boolean(fields.getPath(ctx.settings, 'shortcut.enabled', true));
    const shortcutObj = fields.getPath(ctx.settings, 'shortcut', {}) || {};
    const statusBox = u.el('div', { className: 'status-box is-error hidden', role: 'alert', 'aria-live': 'polite' });

    // 설정 값이나 직전 저장 실패로 등록 실패 안내를 표시하거나 숨긴다.
    function syncShortcutStatus(extraErr) {
      const msg = extraErr || shortcutFailNotice || (shortcutObj.registered === false
        ? (shortcutObj.error || '이 단축키는 다른 프로그램이 쓰고 있어서 등록하지 못했어. 아래에서 다른 키를 골라줘.')
        : (shortcutObj.error || ''));
      if (enabled && msg) {
        statusBox.textContent = msg;
        statusBox.classList.remove('hidden');
      } else {
        statusBox.textContent = '';
        statusBox.classList.add('hidden');
      }
    }

    const enabledField = fields.toggleField(ctx, {
      path: 'shortcut.enabled',
      defaultValue: true,
      label: '빠른 창 단축키 켜기',
      desc: '어느 화면에서나 단축키로 빠른 창을 바로 열어.',
      onChange: async (nextOn, inputEl) => {
        const ok = await ctx.savePatch({ shortcut: { enabled: nextOn } }, true);
        if (!ok) {
          inputEl.checked = !nextOn;
          shortcutFailNotice = '단축키를 등록하지 못했어. 다른 프로그램이 쓰고 있을 수 있으니 아래에서 다른 키를 골라줘.';
          syncShortcutStatus();
        } else {
          shortcutFailNotice = '';
        }
      }
    });

    const keyField = fields.selectField(ctx, {
      path: 'shortcut.quick',
      defaultValue: 'Control+Alt+M',
      label: '빠른 창 단축키 고르기',
      options: SHORTCUT_OPTIONS,
      disabled: !enabled,
      help: '다른 프로그램이 같은 키를 쓰고 있으면 등록이 안 될 수 있어. 그때는 다른 키를 골라줘.',
      onChange: async (nextKey) => {
        const ok = await ctx.savePatch({ shortcut: { quick: nextKey } });
        if (!ok) {
          shortcutFailNotice = '이 단축키는 다른 프로그램이 쓰고 있어서 등록하지 못했어. 다른 키를 골라줘.';
          syncShortcutStatus();
        } else {
          shortcutFailNotice = '';
          const fresh = fields.getPath(ctx.settings, 'shortcut', {}) || {};
          syncShortcutStatus(fresh.registered === false ? (fresh.error || '이 단축키는 등록하지 못했어. 다른 키를 골라줘.') : '');
        }
      }
    });

    syncShortcutStatus();
    return u.el('div', { className: 'field-list' }, enabledField, keyField, statusBox);
  }

  function buildProfile(ctx, makeCard) {
    return makeCard('profile', '이름과 말투', '나를 뭐라고 부를지, 어떤 말투가 편한지 알려 줘.',
      f.textField(ctx, { path: 'user.nickname', label: ui.petText('{이름}{이/가} 부를 이름'), placeholder: '예: 동료A', help: '비워 두면 아래 이름으로 불러.' }),
      f.textField(ctx, { path: 'user.name', label: '내 이름', placeholder: '예: 홍길동', help: '메일과 메신저 글에서 너를 알아볼 때 써. 비워도 돼.' }),
      f.radioCardsField(ctx, {
        path: 'persona.speech',
        label: '말투',
        options: [
          { value: 'banmal', label: '친근한 반말', desc: '"왔어?! 오늘도 같이 해보자!"' },
          { value: 'jondaemal', label: '부드러운 존댓말', desc: '"오셨어요? 오늘도 같이 해봐요!"' }
        ]
      })
    );
  }

  function buildLook(ctx, makeCard) {
    return makeCard('look', '화면과 글자', '글자 크기와 화면 색, 나를 부르는 단축키를 골라.',
      f.radioCardsField(ctx, {
        path: 'app.textSize', label: '글자 크기', compact: true,
        options: [{ value: 'normal', label: '보통' }, { value: 'large', label: '크게' }, { value: 'xlarge', label: '아주 크게' }]
      }),
      f.radioCardsField(ctx, {
        path: 'app.theme', label: '화면 색', compact: true,
        options: [{ value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }, { value: 'system', label: 'Windows처럼' }]
      }),
      f.toggleField(ctx, { path: 'app.autostart', label: 'Windows 켜질 때 함께 시작', desc: 'PC를 켜면 바탕화면에 먼저 나와서 인사해.' }),
      buildShortcutBlock(ctx),
      f.resetRow(ctx, ['app.textSize', 'app.theme', 'app.autostart', 'shortcut.enabled', 'shortcut.quick'])
    );
  }

  // 시험에서는 화면 도구를 ctx로 받는다
  function buildPet(ctx, makeCard) {
    const u = ctx.ui || ui || root.CEmongUI;
    const fields = ctx.fields || f || root.CEmongSettingsFields;
    const range = u.el('input', {
      id: 'range-pet-size', type: 'range', className: 'range-input', min: '90', max: '220', step: '5', 'aria-label': '캐릭터 크기 직접 맞추기',
      value: String(Number(fields.getPath(ctx.settings, 'pet.size', 150))), disabled: fields.isLocked(ctx.policy, 'pet.size'),
      onChange: () => ctx.savePatch({ pet: { size: Number(range.value) } })
    });
    return makeCard('pet', '캐릭터', '같이 지낼 친구와 모자를 골라. 바탕화면에서 바로 바뀌어.',
      root.CEmongSettingsCast ? root.CEmongSettingsCast.buildCastPicker(ctx, { size: 96, wardrobe: true }) : null,
      fields.radioCardsField(ctx, {
        path: 'pet.size', label: '크기', compact: true, near: true,
        options: [{ value: 110, label: '작게' }, { value: 150, label: '보통' }, { value: 200, label: '크게' }],
        onPick: (size) => { range.value = String(size); }
      }),
      fields.toggleField(ctx, { path: 'pet.visible', label: '바탕화면에 보이기', desc: '꺼도 화면 오른쪽 아래 작은 아이콘을 눌러 다시 부를 수 있어.' }),
      fields.toggleField(ctx, { path: 'pet.dnd', label: '조용히 쉬기 (방해 금지)', desc: '먼저 말 걸지 않고 잠옷 모자 쓰고 쉬고 있어.' }),
      fields.moreBox('더 고르기: 크기 직접 맞추기, 움직임',
        u.el('div', { className: 'range-row' }, u.el('span', { className: 'field-help', text: '작게' }), range, u.el('span', { className: 'field-help', text: '크게' })),
        fields.toggleField(ctx, { path: 'pet.alwaysOnTop', label: '다른 창보다 앞에 두기', desc: '끄면 다른 창 뒤로 들어가.' }),
        fields.toggleField(ctx, { path: 'pet.reactions', defaultValue: true, label: '심심할 때 움직이기', desc: '가만히 있을 때 하품·기지개·콧노래를 하고, 오랜만에 다가가면 먼저 손을 흔들어.' }),
        fields.toggleField(ctx, { path: 'care.enabled', defaultValue: true, label: '꽃 키우기 보이기', desc: '같이 일한 만큼 머리 위에 봉오리가 맺히고 꽃이 펴. 기록은 내 PC에만 남아.' }),
        fields.toggleField(ctx, { path: 'pet.lowPower', label: '가만히 있기 (저전력)', desc: '움직임을 멈춰서 배터리를 아껴.' })),
      fields.resetRow(ctx, ['pet.size', 'pet.visible', 'pet.dnd', 'pet.alwaysOnTop', 'pet.reactions', 'care.enabled', 'pet.lowPower'])
    );
  }

  function buildProactive(ctx, makeCard) {
    return makeCard('proactive', '알림과 인사', '언제 말을 걸지, 언제 조용히 할지 정해.',
      f.toggleField(ctx, { path: 'proactive.enabled', label: '먼저 말 걸기', desc: '아침 인사, 마감 알림, 퇴근 인사를 해. 끄면 네가 부를 때만 대답해.' }),
      ui.el('div', { className: 'field-grid-2' },
        f.textField(ctx, { path: 'proactive.morning', label: '아침 인사', type: 'time' }),
        f.textField(ctx, { path: 'proactive.evening', label: '퇴근 인사', type: 'time' })),
      f.radioCardsField(ctx, {
        path: 'proactive.maxPerHour', label: '얼마나 자주', compact: true, near: true, now: (n) => (n ? `지금 ${n}번` : '안 걸기'),
        options: [{ value: 1, label: '가끔' }, { value: 3, label: '보통' }, { value: 6, label: '자주' }],
        help: '한 시간에 많아야 한 번, 세 번, 여섯 번까지만 말을 걸어.'
      }),
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '조용한 시간' }),
        ui.el('div', { className: 'field-grid-2' },
          f.textField(ctx, { path: 'proactive.quietStart', label: '이때부터', type: 'time' }),
          f.textField(ctx, { path: 'proactive.quietEnd', label: '이때까지', type: 'time' })),
        ui.el('p', { className: 'field-help', text: '이 사이에는 먼저 말을 걸지 않아.' })),
      f.toggleField(ctx, { path: 'proactive.habits', defaultValue: true, label: '되풀이하는 일 알아채기', desc: '같은 요일이나 시각에 세 번 넘게 시킨 일은 "오늘도 해 둘까?" 하고 물어봐. 끄면 적어 둔 것도 지워.' }),
      f.resetRow(ctx, ['proactive.enabled', 'proactive.morning', 'proactive.evening', 'proactive.quietStart', 'proactive.quietEnd', 'proactive.maxPerHour', 'proactive.habits'])
    );
  }

  const exported = {
    SHORTCUT_OPTIONS: SHORTCUT_OPTIONS,
    buildShortcutBlock: buildShortcutBlock,
    buildProfile: buildProfile,
    buildLook: buildLook,
    buildPet: buildPet,
    buildProactive: buildProactive,
    resetShortcutNotice: () => { shortcutFailNotice = ''; }
  };
  if (root && typeof root === 'object') root.CEmongSettingsMe = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
