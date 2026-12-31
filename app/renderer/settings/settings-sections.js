/* 전체 설정 카드 1~5: 나와 말투, 사내 AI, 캐릭터, 먼저 말 걸기, 볼 수 있는 것 */
(function (root) {
  'use strict';

  const ui = root && root.CEmongUI;
  const f = root && root.CEmongSettingsFields;
  const oc = root && root.CEmongSettingsOpenCode;
  const conn = root && root.CEmongSettingsConnections;
  const feat = root && root.CEmongSettingsFeatures;
  const sync = root && root.CEmongSettingsSync;
  const diag = root && root.CEmongSettingsDiagnose;

  const SHORTCUT_OPTIONS = [
    { value: 'Control+Alt+M', label: 'Ctrl + Alt + M' },
    { value: 'Control+Alt+Space', label: 'Ctrl + Alt + Space' },
    { value: 'Control+Shift+Space', label: 'Ctrl + Shift + Space' },
    { value: 'Alt+Q', label: 'Alt + Q' }
  ];
  // 단축키 등록 실패 안내를 다시 그릴 때도 유지한다.
  let shortcutFailNotice = '';

  const SECTION_LIST = [
    { id: 'profile', label: '나와 말투' },
    { id: 'llm', label: '사내 AI' },
    { id: 'connections', label: '사내 연결' },
    { id: 'packs', label: '업무 묶음' },
    { id: 'features', label: '비서 기능' },
    { id: 'pet', label: '캐릭터' },
    { id: 'proactive', label: '먼저 말 걸기' },
    { id: 'capabilities', label: '볼 수 있는 것' },
    { id: 'mail', label: '메일 폴더' },
    { id: 'team', label: '팀 보관함' },
    { id: 'computer', label: '화면 대신 하기' },
    { id: 'update', label: '새 버전' },
    { id: 'diagnose', label: '진단' },
    { id: 'data', label: '내 데이터' }
  ];

  // 공통 설정 섹션 카드 틀을 만든다.
  function makeCard(id, title, desc, ...children) {
    const u = ui || root.CEmongUI;
    return u.el('section', { id: 'sec-' + id, className: 'set-card', 'aria-labelledby': 'title-' + id },
      u.el('div', { className: 'set-card-head' },
        u.el('h2', { id: 'title-' + id, className: 'set-card-title', text: title }),
        u.el('p', { className: 'set-card-desc', text: desc })
      ),
      u.el('div', { className: 'field-list' }, ...children)
    );
  }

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

  // 1) 나와 말투 카드
  function buildProfile(ctx) {
    const u = ctx.ui || ui;
    const fields = ctx.fields || f;
    return makeCard('profile', '나와 말투', '부를 이름, 말투, 화면 색과 빠른 창 단축키를 정해.',
      u.el('div', { className: 'field-grid-2' },
        fields.textField(ctx, { path: 'user.name', label: '이름', placeholder: '예: 홍길동' }),
        fields.textField(ctx, { path: 'user.nickname', label: '별명', placeholder: '예: 동료A' })
      ),
      fields.radioCardsField(ctx, {
        path: 'persona.speech',
        label: '말투',
        options: [
          { value: 'banmal', label: '친근한 반말', desc: '편한 친구처럼 짧게 말해.' },
          { value: 'jondaemal', label: '부드러운 존댓말', desc: '부드럽고 다정하게 존댓말로 말해.' }
        ]
      }),
      fields.radioCardsField(ctx, {
        path: 'app.theme',
        label: '화면 색',
        options: [
          { value: 'light', label: '밝게', desc: '캐릭터랑 제일 잘 어울려.' },
          { value: 'dark', label: '어둡게', desc: '눈이 편한 어두운 색이야.' },
          { value: 'system', label: 'Windows처럼', desc: 'Windows 설정을 따라가.' }
        ]
      }),
      fields.toggleField(ctx, {
        path: 'app.autostart',
        label: 'Windows 켜질 때 함께 시작',
        desc: 'PC를 켜면 바탕화면에 CE몽이 먼저 나와 인사해.'
      }),
      buildShortcutBlock(ctx)
    );
  }

  // 2) 사내 AI 카드: 맨 위는 OpenCode 연결, 아래는 접어 둔 사내 API 직접 연결(예비)
  function buildLlm(ctx) {
    // engine.kind가 'api'일 때만 고급 구역을 펼쳐 둔다.
    const isApi = f.getPath(ctx.settings, 'engine.kind', 'opencode') === 'api';

    const advanced = ui.el('details', { className: 'adv-box', open: isApi },
      ui.el('summary', { className: 'adv-summary' },
        ui.icon('settings', 14),
        ui.el('span', { text: '고급: 사내 API로 직접 잇기, 모델에 맞추기' })
      ),
      ui.el('div', { className: 'adv-body' },
        f.radioCardsField(ctx, {
          path: 'engine.kind',
          label: 'AI 연결 방식',
          options: [
            { value: 'opencode', label: 'OpenCode (기본)', desc: '이 PC의 OpenCode를 통해 사내 AI를 써.' },
            { value: 'api', label: '사내 API 직접', desc: '공용 API를 직접 불러. 여럿이 함께 쓰면 분당 제한에 걸릴 수 있어.', warn: true }
          ]
        }),
        f.llmLinkNote(ctx),
        f.textField(ctx, { path: 'llm.baseUrl', label: '사내 AI 주소', placeholder: 'https://llm.example.internal/v1' }),
        f.textField(ctx, { path: 'llm.model', label: '모델 이름', placeholder: '예: internal-chat-v1' }),
        f.apiKeyField(ctx),
        f.llmTestControl(ctx),
        f.radioCardsField(ctx, {
          path: 'engine.level',
          label: '모델에 맞추기',
          options: [
            { value: 'auto', label: '저절로 (추천)', desc: '연결할 때 한 번 재서 맞춰.' },
            { value: 'full', label: '그대로', desc: '모든 도구와 지시를 줘. 잘하는 모델용이야.' },
            { value: 'simple', label: '간단히', desc: '자주 쓰는 도구와 짧은 지시만 줘.' },
            { value: 'text', label: '글로', desc: '도구를 바로 못 부르는 모델용이야.' }
          ]
        }),
        f.radioCardsField(ctx, {
          path: 'llm.toolMode',
          label: '도구 호출 방식',
          options: [
            { value: 'auto', label: '자동 (추천)', desc: '서버가 도구 호출을 거절하면 글 방식으로 자동 전환해.' },
            { value: 'native', label: '표준 도구 호출', desc: 'OpenAI tools 규격으로만 호출해.' },
            { value: 'text', label: '글 방식 호출', desc: 'tools를 안 받는 사내 모델에서 써.' }
          ]
        }),
        ui.el('div', { className: 'field-grid-2' },
          f.textField(ctx, { path: 'llm.temperature', label: '창의성 (temperature)', type: 'number', min: 0, max: 2, step: 0.1 }),
          f.textField(ctx, { path: 'llm.maxTokens', label: '최대 답변 토큰', type: 'number', min: 128, max: 32000, step: 128 }),
          f.textField(ctx, { path: 'llm.timeoutSec', label: '응답 기다림(초)', type: 'number', min: 10, max: 300, step: 5 }),
          f.textField(ctx, { path: 'llm.maxContextChars', label: '최대 문맥 글자 수', type: 'number', min: 4000, max: 200000, step: 1000 })
        )
      )
    );

    const byHand = ui.el('details', { className: 'adv-box' }, ui.el('summary', { className: 'adv-summary' }, ui.icon('settings', 14), ui.el('span', { text: '직접 고르기: 위치, 모델, 연결 방식, 횟수' })));
    byHand.appendChild(ui.el('div', { className: 'adv-body' }, oc.buildOpenCodeBlock(ctx),
      f.radioCardsField(ctx, {
        path: 'opencode.transport',
        label: 'OpenCode 연결 방식',
        options: [
          { value: 'auto', label: '자동 (추천)', desc: '버전에 맞춰 실시간 서버나 명령줄을 골라.' },
          { value: 'server', label: '실시간 서버', desc: 'OpenCode 서버 방식으로 대화를 이어가.' },
          { value: 'cli', label: '명령줄', desc: '서버 방식이 안 될 때 쓰는 예비 방식이야.' }
        ]
      }),
      f.textField(ctx, { path: 'opencode.imageModel', label: '그림을 보는 모델 (제공자/모델)', help: '회사의 이미지 모델이 따로 있으면 그 이름을 적어 줘. 비워 두면 지금 쓰는 AI가 그림도 보는지 스스로 확인해.' }),
      f.textField(ctx, {
        path: 'opencode.maxCallsPerMinute',
        label: '1분 최대 호출 횟수',
        type: 'number', min: 0, max: 600, step: 1,
        help: '0이면 제한 없어. 낮추면 사내 AI를 팀이 골고루 쓸 수 있어.'
      })));
    return makeCard('llm', '사내 AI', '이 PC에 로그인해 둔 OpenCode로 이야기해. 보통은 아래 단추 하나면 끝나.', root.CEmongSettingsAi.buildEasyAi(ctx, true), root.CEmongSettingsSight.buildSight(ctx), byHand, advanced);
  }

  // 3) 캐릭터 카드
  function buildPet(ctx) {
    const u = ctx.ui || ui || root.CEmongUI;
    const fields = ctx.fields || f || root.CEmongSettingsFields;
    const lockedSize = fields.isLocked(ctx.policy, 'pet.size');
    const curSize = Number(fields.getPath(ctx.settings, 'pet.size', 150));
    const sizeVal = u.el('span', { className: 'badge', text: curSize + 'px' });
    const range = u.el('input', {
      id: 'range-pet-size',
      type: 'range',
      className: 'range-input',
      min: '90',
      max: '220',
      step: '5',
      value: String(curSize),
      disabled: lockedSize,
      onInput: () => { sizeVal.textContent = range.value + 'px'; },
      onChange: () => ctx.savePatch({ pet: { size: Number(range.value) } })
    });

    const sizeRow = u.el('div', { className: 'field-row' },
      u.el('div', { className: 'field-label-bar' },
        u.el('label', { className: 'field-label', for: 'range-pet-size', text: '캐릭터 크기' }),
        sizeVal,
        lockedSize ? fields.lockBadge(u) : null
      ),
      u.el('div', { className: 'range-row' }, range)
    );

    return makeCard('pet', '캐릭터', '같이 지낼 친구와 모자를 고르고, 크기와 움직임을 맞춰.',
      root.CEmongSettingsCast ? root.CEmongSettingsCast.buildCastPicker(ctx, { size: 96, wardrobe: true }) : null,
      sizeRow,
      fields.toggleField(ctx, { path: 'pet.visible', label: '바탕화면에 보이기', desc: '꺼도 트레이 아이콘에서 다시 부를 수 있어.' }),
      fields.toggleField(ctx, { path: 'pet.alwaysOnTop', label: '항상 위에 두기', desc: '다른 창 앞쪽에 머물러 있어.' }),
      fields.toggleField(ctx, { path: 'pet.reactions', defaultValue: true, label: '심심할 때 움직이기', desc: '가만히 있을 때 하품·기지개·콧노래를 하고, 오랜만에 다가가면 먼저 손을 흔들어.' }),
      fields.toggleField(ctx, { path: 'care.enabled', defaultValue: true, label: '꽃 키우기 보이기', desc: '같이 일한 만큼 머리 위에 봉오리가 맺히고 꽃이 펴. 기록은 내 PC에만 남아.' }),
      fields.toggleField(ctx, { path: 'pet.lowPower', label: '저전력 모드', desc: '움직임을 멈추고 상태가 바뀔 때만 다시 그려.' }),
      fields.toggleField(ctx, { path: 'pet.dnd', label: '방해 금지 (쉬는 중)', desc: '먼저 말 걸지 않고 잠옷 모자 쓰고 쉬고 있어.' })
    );
  }

  // 4) 먼저 말 걸기 카드
  function buildProactive(ctx) {
    return makeCard('proactive', '먼저 말 걸기', '아침 인사, 마감 알림, 퇴근 인사를 언제 할지 정해.',
      f.toggleField(ctx, { path: 'proactive.enabled', label: '먼저 말 걸기 켜기', desc: '끄면 내가 먼저 말을 걸지 않아.' }),
      ui.el('div', { className: 'field-grid-2' },
        f.textField(ctx, { path: 'proactive.morning', label: '아침 인사 시각', type: 'time' }),
        f.textField(ctx, { path: 'proactive.evening', label: '퇴근 인사 시각', type: 'time' }),
        f.textField(ctx, { path: 'proactive.quietStart', label: '조용한 시간 시작', type: 'time' }),
        f.textField(ctx, { path: 'proactive.quietEnd', label: '조용한 시간 끝', type: 'time' })
      ),
      f.toggleField(ctx, { path: 'proactive.habits', defaultValue: true, label: '되풀이하는 일 알아채기', desc: '같은 요일이나 시각에 세 번 이상 시킨 일은 "오늘도 해 둘까?" 하고 물어봐. 세 번이 되기 전에는 무슨 말이었는지 알아볼 수 없게 적고, 끄면 적어 둔 것도 지워.' }),
      f.textField(ctx, { path: 'proactive.maxPerHour', label: '시간당 최대 말 걸기 횟수', type: 'number', min: 0, max: 10, step: 1 })
    );
  }

  // 5) 볼 수 있는 것 카드
  function buildCapabilities(ctx) {
    const lockedDirs = f.isLocked(ctx.policy, 'files.allowedDirs');
    const rawDirs = f.getPath(ctx.settings, 'files.allowedDirs', []);
    const dirs = Array.isArray(rawDirs) ? rawDirs : [];

    const dirList = ui.el('div', { className: 'dir-list' });
    if (dirs.length === 0) {
      dirList.appendChild(ui.el('p', { className: 'field-help', text: '아직 지정한 폴더가 없어. 아래 버튼으로 읽기 허용할 폴더를 골라봐.' }));
    } else {
      dirs.forEach((dirPath, idx) => {
        dirList.appendChild(ui.el('div', { className: 'dir-item' },
          ui.el('span', { text: dirPath }),
          ui.el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            text: '빼기',
            disabled: lockedDirs,
            onClick: () => ctx.savePatch({ files: { allowedDirs: dirs.filter((_, i) => i !== idx) } }, true)
          })
        ));
      });
    }

    const addDirBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      disabled: lockedDirs,
      onClick: async () => {
        const picked = await ctx.pickFolder('allowedDir');
        if (picked && !dirs.includes(picked)) ctx.savePatch({ files: { allowedDirs: dirs.concat(picked) } }, true);
      }
    }, ui.icon('folder', 14), ui.el('span', { text: '읽기 허용 폴더 추가' }));

    const dirsBlock = ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('span', { className: 'field-label', text: '읽어도 되는 폴더' }),
        lockedDirs ? f.lockBadge() : null
      ),
      dirList,
      ui.el('div', { className: 'input-row' }, addDirBtn)
    );

    const toggles = f.CAPABILITY_ITEMS.map((cap) => f.toggleField(ctx, {
      path: 'capabilities.' + cap.key,
      label: cap.label,
      desc: cap.key === 'team' && ctx.packs?.terms.issue && ctx.packs.terms.issue !== '이슈'
        ? `가리기 확인 뒤 팀에 올려. 공유할 항목은 ${ctx.packs.terms.issue} 보드에서 볼 수 있어.` : cap.desc
    }));

    return makeCard('capabilities', '볼 수 있는 것', '먹인 자료와 직접 허락한 기능만 써. 화면 녹화나 몰래 수집은 안 해.', ...toggles, dirsBlock);
  }

  function buildPacks(ctx) {
    const { items = [], issues = [], active = [] } = ctx.packs || {};
    const enabled = ctx.settings.packs?.enabled || [];
    const locked = f.isLocked(ctx.policy, 'packs.enabled');
    const choices = [...items, ...enabled.filter((id) => !items.some((p) => p.id === id)).map((id) => ({ id, label: id }))];
    const fields = choices.map(({ id, label, description, version }) => {
      const input = ui.el('input', { id: 'pack-' + id, type: 'checkbox', className: 'switch-input',
        checked: enabled.includes(id), disabled: locked,
        onChange: async () => {
          const checked = input.checked;
          const next = checked ? [...enabled, id] : enabled.filter((entry) => entry !== id);
          for (const toggle of input.closest('.field-list').querySelectorAll('input')) toggle.disabled = true;
          try { if (!await ctx.savePatch({ packs: { enabled: next } }, true)) input.checked = !checked; }
          finally { for (const toggle of input.closest('.field-list').querySelectorAll('input')) toggle.disabled = false; }
        } });
      return ui.el('div', { className: 'field-row-inline' },
        ui.el('div', null, ui.el('label', { for: input.id, className: 'field-label', text: label }),
          ui.el('p', { className: 'field-help', text: [description, version].filter(Boolean).join(' · ') })),
        ui.el('span', { className: 'switch' }, input));
    });
    return makeCard('packs', '업무 묶음', 'CE몽을 다시 켜면 선택한 묶음이 적용돼.',
      locked ? f.lockBadge() : null,
      ui.el('p', { className: 'field-help', text: active.length ? `지금 사용 중 · ${active.join(', ')}` : '지금은 공통 기능만 켜져 있어.' }),
      ...fields,
      ...issues.map(({ id, reason }) => ui.el('p', { className: 'field-help', text: [id, reason].filter(Boolean).join(' · ') })));
  }

  // 고른 묶음 하나만 그린다. 모르는 이름이면 첫 화면을 보여 준다.
  function renderSection(container, ctx, id, goTo) {
    ui.clear(container);
    const extra = root.CEmongSettingsSectionsExtra;
    const builders = {
      profile: [() => buildProfile(ctx)],
      update: [() => root.CEmongSettingsUpdate.buildUpdate(ctx, makeCard)],
      llm: [() => buildLlm(ctx)],
      connections: [() => conn.buildConnectionsCard(ctx, makeCard), () => sync.buildSyncCard(ctx, makeCard)],
      packs: [() => buildPacks(ctx)],
      features: [() => feat.buildFeaturesCard(ctx, makeCard)],
      pet: [() => buildPet(ctx)],
      proactive: [() => buildProactive(ctx)],
      capabilities: [() => buildCapabilities(ctx)],
      mail: [() => extra.buildMail(ctx, makeCard)],
      team: [() => root.CEmongSettingsTeam.buildTeam(ctx, makeCard), () => root.CEmongSettingsPeers.buildPeers(ctx, makeCard)],
      computer: [() => extra.buildComputer(ctx, makeCard)],
      diagnose: [() => diag.buildDiagnoseCard(ctx, makeCard)],
      data: [() => extra.buildData(ctx, makeCard)]
    };
    for (const build of builders[id] || [() => root.CEmongSettingsHome.buildHome(ctx, goTo)]) container.appendChild(build());
  }

  const exported = {
    SECTION_LIST: SECTION_LIST,
    SHORTCUT_OPTIONS: SHORTCUT_OPTIONS,
    buildShortcutBlock: buildShortcutBlock,
    buildPet: buildPet,
    renderSection: renderSection,
    resetShortcutNotice: () => { shortcutFailNotice = ''; }
  };

  if (root && typeof root === 'object') root.CEmongSettingsSections = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
