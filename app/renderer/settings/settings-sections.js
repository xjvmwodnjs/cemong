/* 설정 자리의 카드: 사내 AI, 허락한 것, 업무 묶음. 그리고 고른 자리를 그리는 곳(renderSection). 나에게 맞추기 네 자리는 settings-me.js */
(function (root) {
  'use strict';

  const ui = root && root.CEmongUI;
  const f = root && root.CEmongSettingsFields;
  const oc = root && root.CEmongSettingsOpenCode;
  const conn = root && root.CEmongSettingsConnections;
  const feat = root && root.CEmongSettingsFeatures;
  const sync = root && root.CEmongSettingsSync;
  const diag = root && root.CEmongSettingsDiagnose;

  // 공통 설정 섹션 카드 틀을 만든다.
  function makeCard(id, title, desc, ...children) {
    const u = ui || root.CEmongUI;
    const place = root.CEmongPlaces && root.CEmongPlaces.of(id);
    return u.el('section', { id: 'sec-' + id, className: 'set-card', 'aria-labelledby': 'title-' + id },
      u.el('div', { className: 'set-card-head' },
        place ? u.el('span', { className: 'place-icon', 'aria-hidden': 'true' }, u.icon(place.icon, 20)) : null,
        u.el('div', null,
          u.el('h2', { id: 'title-' + id, className: 'set-card-title', text: title }),
          u.el('p', { className: 'set-card-desc', text: desc }))
      ),
      u.el('div', { className: 'field-list' }, ...children)
    );
  }

  // 2) 사내 AI 카드: 맨 위는 OpenCode 연결, 아래는 접어 둔 사내 API 직접 연결(예비)
  function buildLlm(ctx) {
    // engine.kind가 'api'일 때만 고급 구역을 펼쳐 둔다.
    const isApi = f.getPath(ctx.settings, 'engine.kind', 'opencode') === 'api';

    const advanced = f.foldBox('고급: 사내 API로 직접 잇기, 모델에 맞추기', [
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
    ], true, isApi);

    const byHand = f.adminBox('직접 고르기: 위치, 모델, 연결 방식, 횟수', oc.buildOpenCodeBlock(ctx),
      f.radioCardsField(ctx, {
        path: 'opencode.transport',
        label: 'OpenCode 연결 방식',
        options: [
          { value: 'auto', label: '자동 (추천)', desc: '버전에 맞춰 실시간 서버나 명령줄을 골라.' },
          { value: 'server', label: '실시간 서버', desc: 'OpenCode 서버 방식으로 대화를 이어가.' },
          { value: 'cli', label: '명령줄', desc: '서버 방식이 안 될 때 쓰는 예비 방식이야.' }
        ]
      }),
      f.textField(ctx, {
        path: 'opencode.maxCallsPerMinute',
        label: '1분 최대 호출 횟수',
        type: 'number', min: 0, max: 600, step: 1,
        help: '0이면 제한 없어. 낮추면 사내 AI를 팀이 골고루 쓸 수 있어.'
      }));
    return makeCard('llm', '사내 AI', '내 말에 답하는 AI야. 보통은 아래 단추 하나면 끝나.', root.CEmongSettingsAi.buildEasyAi(ctx, true), root.CEmongSettingsSight.buildSight(ctx), root.CEmongSettingsModels.buildRoles(ctx), byHand, advanced);
  }

  // 허락한 것 카드. 무엇을 보고 무엇을 하는지에 따라 묶어 보여 준다
  function buildCapabilities(ctx) {
    const lockedDirs = f.isLocked(ctx.policy, 'files.allowedDirs');
    const rawDirs = f.getPath(ctx.settings, 'files.allowedDirs', []);
    const dirs = Array.isArray(rawDirs) ? rawDirs : [];

    const dirList = ui.el('div', { className: 'dir-list' });
    if (dirs.length === 0) {
      dirList.appendChild(ui.el('p', { className: 'field-help', text: '아직 고른 폴더가 없어. 고르면 그 안의 파일을 찾아볼 수 있어.' }));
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
    }, ui.icon('folder', 14), ui.el('span', { text: '폴더 고르기' }));

    const dirsBlock = ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('span', { className: 'field-label', text: '읽어도 되는 폴더' }),
        lockedDirs ? f.lockBadge() : null
      ),
      dirList,
      ui.el('div', { className: 'input-row' }, addDirBtn)
    );

    const toggle = (cap) => f.toggleField(ctx, {
      path: 'capabilities.' + cap.key,
      label: cap.label,
      desc: cap.key === 'team' && ctx.packs?.terms.issue && ctx.packs.terms.issue !== '이슈'
        ? `가리기 확인 뒤 팀에 올려. 공유할 항목은 ${ctx.packs.terms.issue} 보드에서 볼 수 있어.` : cap.desc
    });
    const groups = f.CAPABILITY_GROUPS.map((g) => ui.el('section', { className: 'cap-group' },
      ui.el('h3', { className: 'cap-title', text: g.label }), ui.el('p', { className: 'field-help', text: g.desc }),
      ...f.CAPABILITY_ITEMS.filter((c) => c.group === g.id).map(toggle), g.id === 'look' ? dirsBlock : null));

    return makeCard('capabilities', '허락한 것', '여기서 켠 것만 봐. 화면 녹화나 몰래 모으기는 켜는 칸도 없어.', ...groups,
      f.resetRow(ctx, f.CAPABILITY_ITEMS.map((c) => 'capabilities.' + c.key)));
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
    return makeCard('packs', '업무 묶음', '하는 일에 맞는 말과 양식을 골라. CE몽을 껐다 켜면 바뀌어.',
      locked ? f.lockBadge() : null,
      ui.el('p', { className: 'field-help', text: active.length ? `지금 쓰는 중 · ${active.map((id) => items.find((p) => p.id === id)?.label || id).join(', ')}` : '지금은 공통 기능만 켜져 있어.' }),
      ...fields,
      ...issues.map(({ id, reason }) => ui.el('p', { className: 'field-help', text: [id, reason].filter(Boolean).join(' · ') })));
  }

  // 고른 자리 하나만 그린다. 모르는 이름이면 첫 화면을 보여 준다. 자리를 늘리면 shared/places.js에도 한 줄 적는다.
  function renderSection(container, ctx, id, goTo) {
    ui.clear(container);
    const extra = root.CEmongSettingsSectionsExtra;
    const me = root.CEmongSettingsMe;
    const builders = {
      profile: [() => me.buildProfile(ctx, makeCard)],
      look: [() => me.buildLook(ctx, makeCard)],
      update: [() => root.CEmongSettingsUpdate.buildUpdate(ctx, makeCard)],
      llm: [() => buildLlm(ctx)],
      connections: [() => conn.buildConnectionsCard(ctx, makeCard), () => sync.buildSyncCard(ctx, makeCard)],
      packs: [() => buildPacks(ctx)],
      features: [() => feat.buildFeaturesCard(ctx, makeCard)],
      memory: [() => root.CEmongSettingsMemory.buildMemory(ctx, makeCard)],
      pet: [() => me.buildPet(ctx, makeCard)],
      proactive: [() => me.buildProactive(ctx, makeCard)],
      approval: [() => root.CEmongSettingsApproval.buildApproval(ctx, makeCard)],
      capabilities: [() => buildCapabilities(ctx)],
      mail: [() => extra.buildMail(ctx, makeCard)],
      team: [() => root.CEmongSettingsTeam.buildTeam(ctx, makeCard), () => root.CEmongSettingsPeers.buildPeers(ctx, makeCard)],
      computer: [() => extra.buildComputer(ctx, makeCard)],
      web: [() => root.CEmongSettingsWeb.buildWeb(ctx, makeCard)],
      diagnose: [() => diag.buildDiagnoseCard(ctx, makeCard)],
      data: [() => extra.buildData(ctx, makeCard)]
    };
    for (const build of builders[id] || [() => root.CEmongSettingsHome.buildHome(ctx, goTo)]) container.appendChild(build());
  }

  const exported = {
    makeCard: makeCard,
    renderSection: renderSection
  };

  if (root && typeof root === 'object') root.CEmongSettingsSections = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
