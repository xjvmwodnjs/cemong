/* OpenCode 연결 블록: 설치 확인 → 모델 불러오기 → 고르기 → 확인 체크 → 연결 확인(+사용량).
   전체 설정의 '사내 AI' 카드와 첫 실행 안내 2단계가 같이 쓴다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;

  // 'provider/model'에서 제공자(첫 / 앞)만 뽑는다. allowedProviders에는 이 값을 저장한다.
  function providerOf(model) {
    const s = String(model || '');
    const i = s.indexOf('/');
    return i > 0 ? s.slice(0, i) : '';
  }

  // OpenCode 연결 한 구역을 만든다. 모델 저장은 확인 체크를 지나서만 일어난다.
  function buildOpenCodeBlock(ctx) {
    const oc = ctx.opencode;
    const lockedProviders = f.isLocked(ctx.policy, 'opencode.allowedProviders');
    const lockedModel = f.isLocked(ctx.policy, 'opencode.model');
    let savedModel = String(f.getPath(ctx.settings, 'opencode.model', '') || '');
    let savedProviders = f.getPath(ctx.settings, 'opencode.allowedProviders', []);
    if (!Array.isArray(savedProviders)) savedProviders = [];
    const initialChecked = Boolean(savedModel) && savedProviders.includes(providerOf(savedModel));
    const isApi = f.getPath(ctx.settings, 'engine.kind', 'opencode') === 'api';

    const statusDot = ui.el('span', { className: 'oc-dot', 'aria-hidden': 'true' });
    const statusText = ui.el('span', { className: 'oc-status-text', text: '이 PC에서 OpenCode를 찾아보는 중...' });
    const pickBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: '위치 고르기',
      onClick: async () => {
        const res = await oc.pick();
        if (res && res.ok && res.path) {
          await ctx.savePatch({ opencode: { path: res.path } });
          refreshInspect();
        }
      }
    });
    const statusHelp = ui.el('p', { className: 'field-help' });

    const modelHelp = ui.el('p', { className: 'field-help' });
    const modelSelect = ui.el('select', { className: 'select', disabled: true, onChange: () => onSelect() });
    const loadLabel = ui.el('span', { text: '모델 불러오기' });
    const loadBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      disabled: lockedModel,
      onClick: () => loadModels()
    }, ui.icon('refresh', 14), loadLabel);
    renderSelectOptions([]);

    const confirmCheck = ui.el('input', {
      type: 'checkbox',
      className: 'oc-check',
      checked: initialChecked,
      disabled: lockedModel,
      onChange: () => onConfirm()
    });
    const confirmRow = ui.el('label', { className: 'oc-confirm-row' },
      confirmCheck,
      ui.el('span', { text: '회사에서 쓰라고 허용한 AI가 맞아' })
    );
    const confirmHelp = ui.el('p', {
      className: 'field-help',
      text: initialChecked ? '이 모델로 저장돼 있어. 확인을 풀면 연습 모드로 돌아가.' : '체크해야 고른 모델과 제공자를 함께 저장해.'
    });

    const resultBox = ui.el('div', { className: 'status-box hidden', role: 'status', 'aria-live': 'polite' });
    const testBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      text: '연결 확인',
      onClick: async () => {
        testBtn.disabled = true;
        resultBox.className = 'status-box';
        resultBox.textContent = '사내 AI에 인사해 보는 중... (AI를 1번 불러)';
        const res = await ctx.testLlm();
        testBtn.disabled = false;
        if (res && res.ok) {
          resultBox.className = 'status-box is-ok';
          resultBox.textContent = res.message || '연결 잘 됐어! 이제 바로 대화할 수 있어.';
        } else {
          resultBox.className = 'status-box is-error';
          resultBox.textContent = (res && res.error) || '연결이 안 됐어. OpenCode 로그인과 고른 모델을 확인해 줘.';
          showDiagHint();
        }
        renderStats();
      }
    });

    const statsLine = ui.el('p', { className: 'oc-stats' });

    // OpenCode가 안 될 때만 진단 안내를 보여준다. 필수 단계가 아니라 그냥 지나가도 돼.
    const diagSlot = ui.el('div', { className: 'diag-list' });
    const diagBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm hidden',
      onClick: async () => {
        diagBtn.disabled = true;
        ui.clear(diagSlot);
        diagSlot.appendChild(ui.el('p', { className: 'field-help', text: '이 PC를 점검하는 중이야... 금방 끝나!' }));
        const res = await ctx.diagnose();
        diagBtn.disabled = false;
        root.CEmongSettingsDiagnose.renderResult(diagSlot, res, { compact: true });
      }
    }, ui.icon('sparkles', 14), ui.el('span', { text: '진단으로 원인 찾기' }));
    function showDiagHint() { diagBtn.classList.remove('hidden'); }

    // 설치 위치와 버전만 본다. AI를 부르지 않는다.
    async function refreshInspect() {
      const res = await oc.inspect();
      if (res && res.ok) {
        statusDot.className = 'oc-dot is-ok';
        statusText.textContent = 'OpenCode 찾았어 · v' + (res.version || '?');
        statusHelp.textContent = res.path ? '위치: ' + res.path : '';
      } else {
        statusDot.className = 'oc-dot is-bad';
        statusText.textContent = 'OpenCode를 못 찾았어';
        statusHelp.textContent = (res && res.error) || '이 PC에서 OpenCode를 못 찾았어.';
        showDiagHint();
      }
    }

    // 저장해 둔 모델은 목록에 없어도 그대로 보여준다. 정책이 다른 제공자로 굳어졌으면 감춘다.
    function renderSelectOptions(items) {
      ui.clear(modelSelect);
      const opts = items.slice();
      const savedAllowed = !lockedProviders || savedProviders.includes(providerOf(savedModel));
      if (savedModel && savedAllowed && !opts.includes(savedModel)) opts.unshift(savedModel);
      if (!opts.length) {
        modelSelect.appendChild(ui.el('option', { value: '', text: '먼저 "모델 불러오기"를 눌러줘' }));
        modelSelect.disabled = true;
        return;
      }
      const useSaved = Boolean(savedModel) && savedAllowed && opts.includes(savedModel);
      if (!useSaved) modelSelect.appendChild(ui.el('option', { value: '', text: '모델을 골라줘' }));
      for (const m of opts) modelSelect.appendChild(ui.el('option', { value: m, text: m }));
      modelSelect.disabled = lockedModel;
      modelSelect.value = useSaved ? savedModel : '';
    }

    // 로그인된 모델 이름만 OpenCode에 묻는다. AI를 부르지 않지만 몇 초 걸린다.
    async function loadModels() {
      loadBtn.disabled = true;
      loadLabel.textContent = '불러오는 중...';
      modelHelp.textContent = 'OpenCode에 로그인된 모델을 묻는 중... 몇 초 걸릴 수 있어.';
      const res = await oc.models();
      loadBtn.disabled = false;
      loadLabel.textContent = '모델 불러오기';
      if (!res || res.ok === false) {
        modelHelp.textContent = (res && res.error) || '모델 목록을 못 가져왔어. OpenCode를 한 번 직접 열어봐 줄래?';
        return;
      }
      const all = (Array.isArray(res.items) ? res.items : []).filter((x) => typeof x === 'string' && x);
      let items = all;
      modelHelp.textContent = '';
      if (lockedProviders) {
        items = all.filter((x) => savedProviders.includes(providerOf(x)));
        if (savedModel && !savedProviders.includes(providerOf(savedModel))) {
          modelHelp.textContent = '지난 모델이 팀 정책과 달라. 다시 골라줘.';
        } else if (!items.length) {
          modelHelp.textContent = savedProviders.length
            ? '팀 정책이 허용한 제공자(' + savedProviders.join(', ') + ')의 모델이 안 보여. OpenCode 로그인을 확인해 줘.'
            : '팀 정책에 허용된 제공자가 없어. 팀장에게 문의해 줘.';
        }
      } else if (!all.length) {
        modelHelp.textContent = '쓸 수 있는 모델이 안 보여. OpenCode에 로그인했는지 확인해 줘.';
      }
      renderSelectOptions(items);
    }

    // 고른 모델을 저장한다. 다른 제공자로 바꾸면 확인 체크를 다시 받는다.
    async function onSelect() {
      const m = modelSelect.value;
      if (!m || lockedModel) return;
      const provider = providerOf(m);
      if (lockedProviders) {
        // 정책으로 제공자가 정해져 있으니 확인 체크 없이 바로 쓴다.
        if (await ctx.savePatch({ opencode: { model: m } })) savedModel = m;
        return;
      }
      if (confirmCheck.checked && savedProviders.includes(provider)) {
        // 이미 확인해 둔 제공자 안에서 모델만 바꿨어. 확인은 그대로 이어 쓴다.
        if (await ctx.savePatch({ opencode: { model: m, allowedProviders: [provider] } })) {
          savedModel = m;
          savedProviders = [provider];
        }
        return;
      }
      // 아직 확인받지 않은 모델이야. 옛 값이 남아 화면과 실제가 어긋나지 않게 비운다.
      const hadConfirmed = Boolean(savedModel) && savedProviders.includes(providerOf(savedModel));
      confirmCheck.checked = false;
      await ctx.savePatch({ opencode: { model: '', allowedProviders: [] } });
      savedModel = '';
      savedProviders = [];
      confirmHelp.textContent = hadConfirmed
        ? '다른 AI 제공자야! 회사에서 쓰라고 허용한 AI가 맞는지 보고 체크해 줘.'
        : '체크해야 고른 모델과 제공자를 함께 저장해.';
    }

    // 확인 체크: 체크하면 모델과 allowedProviders를 함께 저장하고, 풀면 연결을 비운다.
    async function onConfirm() {
      if (lockedProviders || lockedModel) return;
      if (confirmCheck.checked) {
        const m = modelSelect.value;
        const provider = providerOf(m);
        if (!m || !provider) {
          confirmCheck.checked = false;
          ctx.toast('먼저 모델을 골라줘.', 'warn');
          return;
        }
        const ok = await ctx.savePatch({ opencode: { model: m, allowedProviders: [provider] } });
        if (!ok) {
          confirmCheck.checked = false;
          return;
        }
        savedModel = m;
        savedProviders = [provider];
        confirmHelp.textContent = '좋아! "' + m + '"로 저장했어. 연결 확인을 눌러봐.';
      } else {
        await ctx.savePatch({ opencode: { model: '', allowedProviders: [] } });
        savedModel = '';
        savedProviders = [];
        confirmHelp.textContent = '확인을 풀었어. 다시 골라서 체크하면 연결돼.';
      }
    }

    // 사용량을 작게 보여준다. 못 얻으면 조용히 둔다.
    async function renderStats() {
      const res = await oc.stats();
      if (!res || res.ok === false) {
        statsLine.textContent = '';
        return;
      }
      let text = '오늘 ' + (res.today || 0) + '회 · 최근 1분 ' + (res.lastMinute || 0) + '회';
      if (res.coolMs > 0) text += ' · 한도라서 ' + Math.ceil(res.coolMs / 1000) + '초 쉬는 중';
      if (res.via === 'server') text += ' · 실시간 방식';
      else if (res.via === 'cli') text += ' · 명령줄 방식';
      statsLine.textContent = text;
    }

    refreshInspect();
    renderStats();

    return ui.el('div', { className: 'oc-block' },
      isApi ? ui.el('div', {
        className: 'status-box',
        role: 'note',
        text: '지금은 사내 API 직접 연결(예비) 모드야. OpenCode로 쓰려면 "고급"에서 방식을 바꿔줘.'
      }) : null,
      ui.el('div', { className: 'field-label-bar' },
        ui.el('span', { className: 'field-label', text: 'OpenCode 연결' }),
        lockedProviders || lockedModel ? f.lockBadge() : null
      ),
      ui.el('div', { className: 'oc-status-row' }, statusDot, statusText, pickBtn),
      statusHelp,
      ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' },
          ui.el('span', { className: 'field-label', text: '쓸 모델' })
        ),
        ui.el('div', { className: 'input-row' }, loadBtn, modelSelect),
        modelHelp
      ),
      lockedProviders ? null : confirmRow,
      lockedProviders ? null : confirmHelp,
      ui.el('div', { className: 'input-row' }, testBtn),
      resultBox,
      statsLine,
      ui.el('div', { className: 'input-row' }, diagBtn),
      diagSlot
    );
  }

  root.CEmongSettingsOpenCode = { buildOpenCodeBlock: buildOpenCodeBlock, providerOf: providerOf };
})(window);
