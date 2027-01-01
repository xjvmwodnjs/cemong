/* 설정 화면 공통 필드 빌더 및 정책 잠금 도우미 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;

  // 허락하는 것을 사람이 걱정하는 차례로 묶는다.
  const CAPABILITY_GROUPS = [
    { id: 'mine', label: '내가 준 것 챙기기', desc: '네가 적거나 넣어 준 것만 써.' },
    { id: 'look', label: '내 PC 들여다보기', desc: '꼭 필요할 때만 켜. 켜 둬도 볼 때마다 네가 시킨 일에만 써.' },
    { id: 'act', label: '대신 해 주기', desc: '보내기, 결재, 삭제는 켜 둬도 늘 네가 눌러.' },
    { id: 'share', label: '회사와 팀', desc: '바꾸거나 올리는 일은 먼저 보여 주고 물어봐.' }
  ];
  const CAPABILITY_ITEMS = [
    { key: 'todo', group: 'mine', label: '할 일 적고 알려 주기', desc: '할 일을 적어 두고 때가 되면 알려 줘.' },
    { key: 'memory', group: 'mine', label: '내가 한 말 기억하기', desc: '기억해 달라고 한 것과 자주 쓰는 일을 기억해.' },
    { key: 'feed', group: 'mine', label: '먹인 자료 찾아보기', desc: '끌어다 놓거나 붙여넣은 자료에서 답을 찾아.' },
    { key: 'files', group: 'look', label: '파일 찾고 읽고 저장하기', desc: '허락한 폴더에서 파일을 찾고 열고 저장해.' },
    { key: 'clipboard', group: 'look', label: '복사해 둔 글 읽기', desc: '물어보고 나서 읽어.' },
    { key: 'window', group: 'look', label: '열려 있는 창의 글 읽기', desc: '물어보고 나서 읽어.' },
    { key: 'apps', group: 'act', label: '앱 열기', desc: '물어보고 나서 필요한 프로그램을 열어.' },
    { key: 'computer', group: 'act', label: '화면 대신 하기', desc: '"화면 대신 하기"에서 고른 만큼만 해. 거기서 고르면 함께 켜져.' },
    { key: 'web', group: 'act', label: '웹 대신 보기', desc: '내가 말한 주소를 뒤에서 열어 찾아와. 보내기와 결재는 직접 하게 창을 보여 줘.' },
    { key: 'papers', group: 'act', label: '문서 만들고 고치기', desc: '워드·엑셀·파워포인트를 뒤에서 쓰고, 저장하기 전에 물어봐.' },
    { key: 'folder', group: 'act', label: '폴더 맡기기', desc: '대화창에서 맡긴 폴더의 파일을 고쳐. 명령은 늘 물어보고 돌려.' },
    { key: 'features', group: 'act', label: '비서 기능', desc: '아침 정리나 마감 챙기기처럼 때맞춰 도와.' },
    { key: 'connections', group: 'share', label: '회사 시스템 쓰기', desc: '"사내 연결"에서 이어 둔 시스템에서 찾아보고 적어.' },
    { key: 'team', group: 'share', label: '팀 보드에 올리기', desc: '개인정보를 가린 글을 보여 주고, 좋다고 하면 올려.' }
  ];

  // 점 표기 경로(예: 'llm.baseUrl')로 중첩 객체 값을 안전하게 읽는다.
  function getPath(obj, dotPath, fallback) {
    if (!obj) return fallback;
    let cur = obj;
    for (const part of dotPath.split('.')) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return fallback;
      cur = cur[part];
    }
    return cur === undefined ? fallback : cur;
  }

  // 점 표기 경로와 값으로 cemong.settings.set에 넘길 중첩 패치 객체를 만든다.
  function makePatch(dotPath, value) {
    const parts = dotPath.split('.');
    const rootObj = {};
    let cur = rootObj;
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
    return rootObj;
  }

  // policy().locked가 중첩 객체·점 경로·배열 어떤 형태든 잠금 여부를 판별한다.
  function isLocked(policy, dotPath) {
    if (!policy || !policy.locked) return false;
    const locked = policy.locked;
    if (Array.isArray(locked)) return locked.includes(dotPath);
    if (Object.prototype.hasOwnProperty.call(locked, dotPath)) return true;
    const nested = getPath(locked, dotPath, undefined);
    return nested !== undefined;
  }

  // 잠금 배지('팀에서 정한 값이야') 요소를 만든다.
  function lockBadge(uiOverride) {
    const u = uiOverride || ui || root.CEmongUI;
    return u.el('span', { className: 'lock-badge' },
      u.icon('lock', 12),
      u.el('span', { text: '팀에서 정한 값이야' })
    );
  }

  // 글자/숫자/시간 입력 필드를 만들고 즉시 저장(짧은 디바운스)을 연결한다.
  function textField(ctx, opts) {
    const u = ctx.ui || ui || root.CEmongUI;
    const locked = isLocked(ctx.policy, opts.path);
    const id = 'field-' + opts.path.replace(/\./g, '-');
    const val = getPath(ctx.settings, opts.path, '');
    let timer = null;

    const input = u.el('input', {
      id: id,
      type: opts.type || 'text',
      className: 'input',
      value: val === null || val === undefined ? '' : String(val),
      placeholder: opts.placeholder || '',
      min: opts.min !== undefined ? String(opts.min) : null,
      max: opts.max !== undefined ? String(opts.max) : null,
      step: opts.step !== undefined ? String(opts.step) : null,
      disabled: locked,
      onInput: () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const parsed = opts.type === 'number' ? Number(input.value) : input.value;
          if (opts.type === 'number' && Number.isNaN(parsed)) return;
          ctx.savePatch(makePatch(opts.path, parsed));
        }, 320);
      }
    });

    const labelBar = u.el('div', { className: 'field-label-bar' },
      u.el('label', { className: 'field-label', for: id, text: opts.label }),
      locked ? lockBadge(u) : null
    );

    return u.el('div', { className: 'field-row' },
      labelBar,
      input,
      opts.help ? u.el('p', { className: 'field-help', text: opts.help }) : null
    );
  }

  // 켜기/끄기 스위치 행을 만든다.
  function toggleField(ctx, opts) {
    const ui = ctx.ui || root.CEmongUI;
    const locked = isLocked(ctx.policy, opts.path);
    const id = 'toggle-' + opts.path.replace(/\./g, '-');
    const fallback = opts.defaultValue === true;
    const checked = Boolean(getPath(ctx.settings, opts.path, fallback));

    const input = ui.el('input', {
      id: id,
      type: 'checkbox',
      className: 'switch-input',
      checked: checked,
      disabled: locked,
      onChange: async () => {
        const nextVal = input.checked;
        if (typeof opts.onChange === 'function') {
          await opts.onChange(nextVal, input);
        } else {
          await ctx.savePatch(makePatch(opts.path, nextVal));
        }
      }
    });

    return ui.el('div', { className: 'field-row-inline' },
      ui.el('div', null,
        ui.el('div', { className: 'field-label-bar' },
          ui.el('label', { className: 'field-label', for: id, text: opts.label }),
          locked ? lockBadge(ui) : null
        ),
        opts.desc ? ui.el('p', { className: 'field-help', text: opts.desc }) : null
      ),
      ui.el('span', { className: 'switch' }, input)
    );
  }

  // 드롭다운 선택 행을 만든다(정책 잠금 배지와 비활성화 규칙 준수).
  function selectField(ctx, opts) {
    const ui = ctx.ui || root.CEmongUI;
    const locked = isLocked(ctx.policy, opts.path);
    const id = 'select-' + opts.path.replace(/\./g, '-');
    const current = String(getPath(ctx.settings, opts.path, opts.defaultValue || (opts.options[0] && opts.options[0].value) || ''));
    const select = ui.el('select', {
      id: id,
      className: 'select',
      disabled: locked || Boolean(opts.disabled),
      onChange: async () => {
        const nextVal = select.value;
        if (typeof opts.onChange === 'function') {
          await opts.onChange(nextVal, select);
        } else {
          await ctx.savePatch(makePatch(opts.path, nextVal));
        }
      }
    }, ...opts.options.map((opt) => ui.el('option', {
      value: opt.value,
      text: opt.label,
      selected: current === opt.value
    })));
    select.value = current;

    return ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('label', { className: 'field-label', for: id, text: opts.label }),
        locked ? lockBadge(ui) : null
      ),
      select,
      opts.help ? ui.el('p', { className: 'field-help', text: opts.help }) : null
    );
  }

  // 카드형 라디오 선택 그룹을 만든다.
  // near: 숫자를 말로 고르게 할 때, 목록에 없는 값이면 가장 가까운 칸이 골라진 것으로 보인다. now(값)를 함께 주면 지금 값을 한 칸으로 보여 준다. compact: 설명 없는 짧은 칸을 한 줄에
  function radioCardsField(ctx, opts) {
    const ui = ctx.ui || root.CEmongUI;
    const locked = isLocked(ctx.policy, opts.path);
    const value = getPath(ctx.settings, opts.path, opts.options[0].value);
    if (opts.now && typeof value === 'number' && !opts.options.some((o) => o.value === value)) opts = { ...opts, options: [...opts.options, { value, label: opts.now(value) }].sort((a, b) => a.value - b.value) };
    const current = opts.near ? opts.options.reduce((a, b) => (Math.abs(b.value - value) < Math.abs(a.value - value) ? b : a)).value : value;
    const name = 'radio-' + opts.path.replace(/\./g, '-');
    const cards = [];
    let kept = current;
    const mark = (v) => { kept = v; for (const c of cards) { c.el.classList.toggle('is-selected', c.value === v); c.radio.checked = c.value === v; } };

    const grid = ui.el('div', { className: 'radio-grid' + (opts.compact ? ' is-compact' : ''), role: 'radiogroup', 'aria-label': opts.label });

    for (const item of opts.options) {
      const selected = current === item.value;
      const radio = ui.el('input', {
        type: 'radio',
        name: name,
        value: item.value,
        checked: selected,
        disabled: locked,
        onChange: async () => {
          const was = kept;
          mark(item.value);
          if (opts.onPick) opts.onPick(item.value);
          if (await ctx.savePatch(makePatch(opts.path, item.value)) !== false) return;
          mark(was); // 저장하지 못했으면 고르기 전으로
          if (opts.onPick) opts.onPick(was);
        }
      });

      const cardEl = ui.el(
        'label',
        { className: 'radio-card' + (selected ? ' is-selected' : '') + (item.warn ? ' is-warn' : '') },
        radio,
        ui.el('span', null,
          ui.el('span', { className: 'radio-title', text: item.label }),
          item.desc ? ui.el('span', { className: 'radio-desc', text: item.desc }) : null
        )
      );
      cards.push({ value: item.value, el: cardEl, radio: radio });
      grid.appendChild(cardEl);
    }

    return ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('span', { className: 'field-label', text: opts.label }),
        locked ? lockBadge(ui) : null
      ),
      grid,
      opts.help ? ui.el('p', { className: 'field-help', text: opts.help }) : null
    );
  }

  // 몰라도 되는 것은 접어 둔다. admin이면 팀에서 CE몽을 맡은 사람이 보는 칸이라고 적는다.
  function foldBox(title, children, admin, open) {
    const ui = root.CEmongUI;
    return ui.el('details', { className: 'adv-box', open: open === true },
      ui.el('summary', { className: 'adv-summary' }, ui.icon('settings', 14), ui.el('span', { text: title }), admin ? ui.el('em', { className: 'adv-who', text: '담당자용' }) : null),
      ui.el('div', { className: 'adv-body' }, ...children));
  }
  const moreBox = (title, ...children) => foldBox(title, children, false);
  const adminBox = (title, ...children) => foldBox(title, children, true);

  // 잘못 만진 것 같을 때 이 화면만 처음 값으로. 바꾼 뒤에는 위의 "되돌리기"로 물릴 수 있다.
  function resetRow(ctx, paths) {
    const ui = ctx.ui || root.CEmongUI;
    if (!ctx.defaults) return null;
    const open = paths.filter((p) => !isLocked(ctx.policy, p));
    return ui.el('div', { className: 'reset-row' }, ui.el('button', { type: 'button', className: 'link-btn', text: '이 화면을 처음 값으로', onClick: async () => {
      const start = await ctx.defaults();
      if (!start) { ctx.toast('지금은 처음 값을 읽지 못했어.', 'error'); return; }
      const patch = {};
      for (const p of open) { const [a, b] = p.split('.'); const v = getPath(start, p, undefined); if (v !== undefined) (patch[a] = patch[a] || {})[b] = v; }
      await ctx.savePatch(patch, true);
    } }));
  }

  // 비밀번호 형식 API 키 칸을 만든다(저장 후 값은 다시 보여주지 않고 '저장돼 있어'만 표시).
  function apiKeyField(ctx) {
    const locked = isLocked(ctx.policy, 'llm.apiKey');
    const id = 'field-llm-apikey-' + (ctx.keySuffix || 'main');
    const input = ui.el('input', {
      id: id,
      type: 'password',
      className: 'input',
      autocomplete: 'off',
      placeholder: ctx.hasApiKey ? '새 키를 넣으면 바뀌어 (비워두면 유지)' : '사내 AI API 키 입력',
      disabled: locked
    });

    const savedBadge = ui.el('span', {
      className: 'badge' + (ctx.hasApiKey ? '' : ' hidden'),
      text: '저장돼 있어'
    });

    const saveBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      text: '키 저장',
      disabled: locked,
      onClick: async () => {
        const val = input.value.trim();
        if (!val) {
          ctx.toast('저장할 API 키를 먼저 적어줘.', 'warn');
          return;
        }
        const ok = await ctx.saveApiKey(val);
        if (ok) {
          input.value = '';
          input.placeholder = '새 키를 넣으면 바뀌어 (비워두면 유지)';
          savedBadge.classList.remove('hidden');
        }
      }
    });

    return ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('label', { className: 'field-label', for: id, text: 'API 키' }),
        savedBadge,
        locked ? lockBadge() : null
      ),
      ui.el('div', { className: 'input-row' }, input, saveBtn),
      ui.el('p', { className: 'field-help', text: '키는 Windows 암호화 저장소에 따로 보관하고 화면에 다시 보여주지 않아.' })
    );
  }

  // 사내 AI 연결 확인 버튼과 결과 박스를 만든다.
  function llmTestControl(ctx) {
    const resultBox = ui.el('div', { className: 'status-box hidden', role: 'status', 'aria-live': 'polite' });
    const testBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: '연결 확인',
      onClick: async () => {
        testBtn.disabled = true;
        resultBox.className = 'status-box';
        resultBox.textContent = '사내 AI랑 인사해 보는 중...';
        const res = await ctx.testLlm();
        testBtn.disabled = false;
        if (res && res.ok) {
          resultBox.className = 'status-box is-ok';
          resultBox.textContent = res.message || '연결 잘 됐어! 이제 바로 대화할 수 있어.';
        } else {
          resultBox.className = 'status-box is-error';
          resultBox.textContent = (res && res.error) || '연결이 안 됐어. 주소랑 모델 이름, API 키를 한 번 더 확인해 봐.';
        }
      }
    });

    return ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'input-row' }, testBtn),
      resultBox
    );
  }

  // 팀이 연결 파일에 대화용 API를 넣어 두었으면 아래 주소와 키 칸은 쓰지 않는다.
  function llmLinkNote(ctx) {
    const note = ui.el('p', { className: 'status-box hidden', role: 'note' });
    Promise.resolve(ctx.connections?.list()).then((res) => {
      const link = (res?.items || []).find((x) => x.purpose === 'llm' && x.enabled);
      if (!link) return;
      note.className = 'status-box';
      note.textContent = `팀이 정한 "${link.label}" 연결로 대화해. 아래 주소, 모델, 키 칸은 비워 둬도 돼.${link.hasSecret || !link.needsSecret ? '' : ' 키는 "사내 연결"의 그 카드에 넣어 줘.'}`;
    }).catch(() => {});
    return note;
  }

  const exported = {
    CAPABILITY_ITEMS: CAPABILITY_ITEMS,
    CAPABILITY_GROUPS: CAPABILITY_GROUPS,
    getPath: getPath,
    makePatch: makePatch,
    isLocked: isLocked,
    lockBadge: lockBadge,
    textField: textField,
    toggleField: toggleField,
    selectField: selectField,
    radioCardsField: radioCardsField,
    moreBox: moreBox,
    adminBox: adminBox,
    foldBox: foldBox,
    resetRow: resetRow,
    apiKeyField: apiKeyField,
    llmTestControl: llmTestControl,
    llmLinkNote: llmLinkNote
  };

  if (root && typeof root === 'object') root.CEmongSettingsFields = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
