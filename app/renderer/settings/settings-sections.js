/* 전체 설정 카드 1~5: 나와 말투, 사내 AI, 캐릭터, 먼저 말 걸기, 볼 수 있는 것 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;

  const SECTION_LIST = [
    { id: 'profile', label: '나와 말투' },
    { id: 'llm', label: '사내 AI' },
    { id: 'pet', label: '캐릭터' },
    { id: 'proactive', label: '먼저 말 걸기' },
    { id: 'capabilities', label: '볼 수 있는 것' },
    { id: 'mail', label: '메일 폴더' },
    { id: 'team', label: '팀 공유 폴더' },
    { id: 'computer', label: 'PC 도와주기' },
    { id: 'data', label: '내 데이터' }
  ];

  // 공통 설정 섹션 카드 틀을 만든다.
  function makeCard(id, title, desc, ...children) {
    return ui.el('section', { id: 'sec-' + id, className: 'set-card', 'aria-labelledby': 'title-' + id },
      ui.el('div', { className: 'set-card-head' },
        ui.el('h2', { id: 'title-' + id, className: 'set-card-title', text: title }),
        ui.el('p', { className: 'set-card-desc', text: desc })
      ),
      ui.el('div', { className: 'field-list' }, ...children)
    );
  }

  // 1) 나와 말투 카드
  function buildProfile(ctx) {
    return makeCard('profile', '나와 말투', 'CE몽이 부를 이름과 대화 말투를 정해.',
      ui.el('div', { className: 'field-grid-2' },
        f.textField(ctx, { path: 'user.name', label: '이름', placeholder: '예: 나' }),
        f.textField(ctx, { path: 'user.nickname', label: '별명', placeholder: '예: 동료A' })
      ),
      f.radioCardsField(ctx, {
        path: 'persona.speech',
        label: '말투',
        options: [
          { value: 'banmal', label: '친근한 반말', desc: '편한 친구처럼 짧게 말해.' },
          { value: 'jondaemal', label: '부드러운 존댓말', desc: '부드럽고 다정하게 존댓말로 말해.' }
        ]
      }),
      f.radioCardsField(ctx, {
        path: 'app.theme',
        label: '화면 색',
        options: [
          { value: 'light', label: '밝게', desc: 'CE몽이랑 제일 잘 어울려.' },
          { value: 'dark', label: '어둡게', desc: '눈이 편한 어두운 색이야.' },
          { value: 'system', label: 'Windows처럼', desc: 'Windows 설정을 따라가.' }
        ]
      }),
      f.toggleField(ctx, {
        path: 'app.autostart',
        label: 'Windows 켜질 때 함께 시작',
        desc: 'PC를 켜면 바탕화면에 CE몽이 먼저 나와 인사해.'
      })
    );
  }

  // 2) 사내 AI 카드
  function buildLlm(ctx) {
    return makeCard('llm', '사내 AI', '외부 인터넷 없이 사내 LLM 주소로만 연결해.',
      f.textField(ctx, { path: 'llm.baseUrl', label: '사내 AI 주소', placeholder: 'https://llm.example.internal/v1' }),
      f.textField(ctx, { path: 'llm.model', label: '모델 이름', placeholder: '예: internal-chat-v1' }),
      f.apiKeyField(ctx),
      f.llmTestControl(ctx),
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
    );
  }

  // 3) 캐릭터 카드
  function buildPet(ctx) {
    const lockedSize = f.isLocked(ctx.policy, 'pet.size');
    const curSize = Number(f.getPath(ctx.settings, 'pet.size', 150));
    const sizeVal = ui.el('span', { className: 'badge', text: curSize + 'px' });
    const range = ui.el('input', {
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

    const sizeRow = ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('label', { className: 'field-label', for: 'range-pet-size', text: '캐릭터 크기' }),
        sizeVal,
        lockedSize ? f.lockBadge() : null
      ),
      ui.el('div', { className: 'range-row' }, range)
    );

    return makeCard('pet', '캐릭터', '바탕화면 CE몽의 크기와 움직임을 맞춰.',
      sizeRow,
      f.toggleField(ctx, { path: 'pet.visible', label: '바탕화면에 CE몽 보이기', desc: '꺼도 트레이 아이콘에서 다시 부를 수 있어.' }),
      f.toggleField(ctx, { path: 'pet.alwaysOnTop', label: '항상 위에 두기', desc: '다른 창 앞쪽에 머물러 있어.' }),
      f.toggleField(ctx, { path: 'pet.lowPower', label: '저전력 모드', desc: '움직임을 멈추고 상태가 바뀔 때만 다시 그려.' }),
      f.toggleField(ctx, { path: 'pet.dnd', label: '방해 금지 (쉬는 중)', desc: '먼저 말 걸지 않고 담요 덮고 쉬고 있어.' })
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
      desc: cap.desc
    }));

    return makeCard('capabilities', '볼 수 있는 것', '먹인 자료와 직접 허락한 기능만 써. 화면 녹화나 몰래 수집은 안 해.', ...toggles, dirsBlock);
  }

  // 9개 설정 섹션 카드를 모두 순서대로 조립해 넣는다.
  function renderAllSections(container, ctx) {
    ui.clear(container);
    const extra = root.CEmongSettingsSectionsExtra;
    const cards = [
      buildProfile(ctx),
      buildLlm(ctx),
      buildPet(ctx),
      buildProactive(ctx),
      buildCapabilities(ctx),
      extra.buildMail(ctx, makeCard),
      extra.buildTeam(ctx, makeCard),
      extra.buildComputer(ctx, makeCard),
      extra.buildData(ctx, makeCard)
    ];
    for (const card of cards) container.appendChild(card);
  }

  root.CEmongSettingsSections = {
    SECTION_LIST: SECTION_LIST,
    renderAllSections: renderAllSections
  };
})(window);
