/* 설정 "사내 연결" 카드: 연결 파일 목록, 개인 연결 동의하고 켜기, 비밀 칸, 연결 확인, 도구 위험 배지 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;

  const RISK = {
    read: { cls: 'badge', text: '읽기 · 묻지 않음' },
    write: { cls: 'badge badge-warn', text: '쓰기 · 매번 물어봄' },
    external: { cls: 'badge badge-danger', text: '외부 · 매번 물어봄' },
    off: { cls: 'badge badge-off', text: '꺼짐' }
  };
  const STATUS = {
    off: { dot: 'conn-dot', text: '꺼 둠' },
    checking: { dot: 'conn-dot is-checking', text: '확인하는 중' },
    login: { dot: 'conn-dot is-checking', text: '로그인해 줘' },
    ok: { dot: 'conn-dot is-ok', text: '잘 이어져 있어' },
    error: { dot: 'conn-dot is-bad', text: '안 되고 있어' }
  };

  // 카드를 다시 그려도 접힌 도구 목록, 열려 있는 동의 상자, 입력 중인 비밀값, 확인·로그인 상태가 사라지지 않게 남긴다.
  const openTools = new Set();
  const openConsents = new Set();
  const openAuthConsents = new Map();
  const testingIds = new Set();
  const loggingIds = new Set();
  const secretDrafts = new Map();
  const testNotes = {};
  let activeRefresh = null;

  function callLogin(ctx, id, confirm) {
    const fn = (ctx.connections && ctx.connections.login) || (root.cemong && root.cemong.connections && root.cemong.connections.login);
    return fn ? fn(id, confirm) : Promise.resolve({ ok: false, error: '이 실행에서는 회사 계정 로그인을 아직 지원하지 않아.' });
  }

  function callLogout(ctx, id) {
    const fn = (ctx.connections && ctx.connections.logout) || (root.cemong && root.cemong.connections && root.cemong.connections.logout);
    return fn ? fn(id) : Promise.resolve({ ok: false, error: '이 실행에서는 로그아웃을 아직 지원하지 않아.' });
  }

  // data:changed(kind: connections)가 오면 지금 떠 있는 연결 카드만 다시 그린다.
  if (root.cemong && root.cemong.on) {
    root.cemong.on('data:changed', (p) => {
      if (p && p.kind === 'connections' && activeRefresh) activeRefresh();
    });
  }

  function secretKey(itemId, name) {
    return String(itemId || '') + '\u0000' + String(name || '');
  }

  function domId(prefix, itemId, name) {
    return prefix + encodeURIComponent(String(itemId || '')) + (name ? '--' + encodeURIComponent(String(name)) : '');
  }

  // 대상이 주소인지 명령인지에 맞는 접두어를 붙인다.
  function targetLabel(item) {
    const target = item && item.target ? String(item.target) : '';
    if (!target) return '대상: (대상 없음)';
    if ((item && item.kind === 'api') || /^https?:\/\//.test(target)) return '대상: ' + target;
    return (/[\s"\\]/.test(target) || /\.exe$/i.test(target) ? '명령: ' : '대상: ') + target;
  }

  // 마지막 확인 시각을 짧은 한국어 시각(오늘이 아니면 월/일 포함)으로 바꾼다.
  function formatLastTestTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    const t = ui.formatTime(iso);
    return sameDay ? t : ui.formatShortDate(iso) + ' ' + t;
  }

  // 비밀값 슬롯 목록을 꺼낸다. 구형 응답(secrets 없음)도 한 칸으로 받아 준다.
  function secretSpecsOf(item) {
    if (Array.isArray(item.secrets) && item.secrets.length > 0) return item.secrets;
    if (item.needsSecret) return [{ name: '', label: '비밀값', set: Boolean(item.hasSecret) }];
    return [];
  }

  // 도구 한 줄. 이름·설명은 모두 textContent로만 넣고, 분류 안 됨이면 안전 쪽으로 알린다.
  function toolRow(tool) {
    const t = tool || {};
    let badge;
    if (t.classified === false) {
      badge = ui.el('span', { className: 'badge badge-warn', text: '분류 안 됨 · 매번 물어봄' });
    } else {
      const meta = RISK[t.risk] || RISK.external;
      badge = ui.el('span', { className: meta.cls, text: meta.text });
    }
    const labelPart = t.label && t.label !== t.name ? t.label : '';
    const desc = [labelPart, t.description].filter(Boolean).join(' · ');
    return ui.el('div', { className: 'conn-tool' },
      ui.el('div', { className: 'conn-tool-head' },
        ui.el('span', { className: 'conn-tool-name', text: t.name || '?' }),
        badge
      ),
      desc ? ui.el('p', { className: 'conn-tool-desc', text: desc }) : null,
      t.classified === false ? ui.el('p', { className: 'conn-tool-note', text: '분류 안 됨: 안전하게 매번 물어봐.' }) : null
    );
  }

  // 비밀값 슬롯 한 줄. 값은 다시 보여주지 않고 저장 뒤 칸에서 비운다.
  function secretSlotRow(ctx, item, spec, refresh) {
    const slotName = typeof spec.name === 'string' ? spec.name : '';
    const slotLabel = spec.label || slotName || '비밀값';
    const plain = /^[\x20-\x7e]+$/.test(slotLabel); // 팀이 붙인 우리말 이름이 없으면 영어 칸 이름은 괄호로 물린다
    const isSet = Boolean(spec.set);
    const key = secretKey(item.id, slotName);
    const id = domId('conn-secret-', item.id, slotName);
    const isBasic = /\(Basic\)/i.test(slotLabel);

    const input = ui.el('input', {
      id: id,
      type: 'password',
      className: 'input',
      autocomplete: 'new-password',
      value: secretDrafts.get(key) || '',
      dataset: { secretKey: key, focusKey: 'secret:' + key },
      placeholder: isSet ? '새 값을 넣으면 바뀌어' : (isBasic ? '아이디:비밀번호 형식으로 입력' : '담당자에게 받은 값을 붙여넣어 줘'),
      onInput: () => {
        if (input.value) secretDrafts.set(key, input.value);
        else secretDrafts.delete(key);
      },
      onKeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveBtn.click();
        }
      }
    });

    const saveBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      text: '저장',
      dataset: { focusKey: 'secret-save:' + key },
      onClick: async () => {
        const val = input.value.trim();
        if (!val) { ctx.toast('저장할 비밀값을 먼저 적어줘.', 'warn'); return; }
        saveBtn.disabled = true;
        const res = await ctx.connections.setSecret(item.id, val, slotName || undefined);
        if (res && res.ok === false) {
          saveBtn.disabled = false;
          ctx.toast(res.error || '비밀을 저장하지 못했어.', 'error');
          return;
        }
        secretDrafts.delete(key);
        input.value = '';
        for (const el of document.querySelectorAll('input[data-secret-key]')) {
          if (el.dataset.secretKey === key) el.value = '';
        }
        ctx.toast('비밀을 안전하게 저장했어! 연결 파일에는 절대 남지 않아.');
        refresh();
      }
    });

    const delBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      text: '지우기',
      dataset: { focusKey: 'secret-del:' + key },
      onClick: async () => {
        delBtn.disabled = true;
        const res = await ctx.connections.setSecret(item.id, '', slotName || undefined);
        if (res && res.ok === false) {
          delBtn.disabled = false;
          ctx.toast(res.error || '비밀을 지우지 못했어.', 'error');
          return;
        }
        secretDrafts.delete(key);
        input.value = '';
        for (const el of document.querySelectorAll('input[data-secret-key]')) {
          if (el.dataset.secretKey === key) el.value = '';
        }
        ctx.toast('비밀을 지웠어.');
        refresh();
      }
    });

    return ui.el('div', { className: 'conn-secret-slot' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('label', { className: 'field-label', for: id, text: plain ? '받은 키 (' + slotLabel + ')' : slotLabel }),
        isSet
          ? ui.el('span', { className: 'badge', text: '저장됨' })
          : ui.el('span', { className: 'badge badge-warn', text: '아직 없음' })
      ),
      ui.el('div', { className: 'input-row' }, input, saveBtn, isSet ? delBtn : null)
    );
  }

  // 연결의 비밀값 입력 구역 전체. 슬롯이 여러 개면 각각 따로 입력·저장한다.
  function secretBlock(ctx, item, refresh) {
    const specs = secretSpecsOf(item);
    if (!specs.length) return null;
    return ui.el('div', { className: 'field-row conn-secrets' },
      ...specs.map((spec) => secretSlotRow(ctx, item, spec, refresh)),
      ui.el('p', { className: 'field-help', text: '값은 이 PC에만 잠가서 보관하고, 다시 보여 주지 않아.' })
    );
  }

  // 개인 연결을 켜기 전에 대상(또는 명령 전체)을 보여주고 페이지 안에서 동의를 받는다.
  function consentBox(ctx, item, refresh) {
    const slot = ui.el('div');

    function render() {
      ui.clear(slot);
      if (!openConsents.has(item.id) || item.enabled) return;
      slot.appendChild(ui.el('div', { className: 'consent-box', role: 'alert' },
        ui.el('p', { text: '이 연결을 켤까? CE몽이 아래 대상에 도구를 쓸 수 있게 돼.' }),
        ui.el('p', { className: 'consent-target', text: targetLabel(item) }),
        ui.el('div', { className: 'danger-actions' },
          ui.el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            text: '네, 켤래',
            dataset: { focusKey: 'consent-yes:' + item.id },
            onClick: async () => {
              openConsents.delete(item.id);
              const res = await ctx.connections.setEnabled(item.id, true);
              if (res && res.ok === false) ctx.toast(res.error || '켜지지 않았어.', 'error');
              refresh();
            }
          }),
          ui.el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: '아니요',
            dataset: { focusKey: 'consent-no:' + item.id },
            onClick: () => { openConsents.delete(item.id); render(); }
          })
        )
      ));
    }

    render();
    return { slot: slot, ask: () => { openConsents.add(item.id); render(); } };
  }

  // 연결 서버와 다른 주소에서 회사 계정 로그인할 때 주소를 보여 주고 동의를 받는다.
  function authConsentBox(item, startLogin) {
    const info = openAuthConsents.get(item.id);
    if (!info || !item.enabled || (item.login && item.login.signedIn)) return null;
    const addr = info.origin || info.host || '';
    return ui.el('div', { className: 'consent-box', role: 'alert' },
      ui.el('p', { text: '로그인은 연결 서버와 다른 주소에서 진행돼. 사내 인증 주소가 맞는지 확인해 줘.' }),
      ui.el('p', { className: 'consent-target', text: '인증 주소: ' + addr }),
      ui.el('div', { className: 'danger-actions' },
        ui.el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          text: '네, 브라우저에서 로그인',
          dataset: { focusKey: 'auth-consent-yes:' + item.id },
          onClick: () => startLogin(addr)
        }),
        ui.el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: '취소',
          dataset: { focusKey: 'auth-consent-no:' + item.id },
          onClick: () => {
            openAuthConsents.delete(item.id);
            if (activeRefresh) activeRefresh();
          }
        })
      )
    );
  }

  // 마지막 확인 결과 상자를 만든다. 진행 중·lastTest·구형 폴백 순으로 보여 준다.
  function buildTestBox(item) {
    const box = ui.el('div', { className: 'status-box hidden', role: 'status', 'aria-live': 'polite' });
    if (testingIds.has(item.id)) {
      box.className = 'status-box';
      box.textContent = '연결에 인사해 보는 중...';
      return box;
    }
    if (item.lastTest && typeof item.lastTest === 'object') {
      const ok = Boolean(item.lastTest.ok);
      const when = formatLastTestTime(item.lastTest.at);
      const prefix = when ? '마지막 확인 (' + when + '): ' : '마지막 확인: ';
      const msg = item.lastTest.message || (ok ? '연결됐어.' : '연결이 안 됐어.');
      box.className = 'status-box ' + (ok ? 'is-ok' : 'is-error');
      box.textContent = prefix + msg;
      return box;
    }
    if (!Object.prototype.hasOwnProperty.call(item, 'lastTest') && testNotes[item.id]) {
      const note = testNotes[item.id];
      box.className = 'status-box ' + (note.ok ? 'is-ok' : 'is-error');
      box.textContent = note.text;
    }
    return box;
  }

  // 연결 하나 칸: 상태 점·이름·스위치, 대상, 오류·안내(note), 비밀, 로그인/로그아웃·연결 확인, 접히는 도구 목록.
  function connItem(ctx, item, refresh) {
    // 아직 넣지 않은 키는 고장이 아니라 할 일이다.
    const lacksKey = item.status === 'error' && secretSpecsOf(item).some((s) => !s.set);
    const st = lacksKey ? { dot: STATUS.login.dot, text: '받은 키를 넣어 줘' } : STATUS[item.status] || STATUS.off;
    const consent = consentBox(ctx, item, refresh);
    const login = item.login && typeof item.login === 'object' ? item.login : null;
    const loginBusy = Boolean(login && (login.busy || loggingIds.has(item.id)));

    const toggle = ui.el('input', {
      id: domId('conn-toggle-', item.id),
      type: 'checkbox',
      className: 'switch-input',
      checked: Boolean(item.enabled),
      dataset: { focusKey: 'toggle:' + item.id },
      'aria-label': '연결 켜기: ' + (item.label || item.id),
      onChange: async () => {
        if (!toggle.checked) {
          openConsents.delete(item.id);
          openAuthConsents.delete(item.id);
          const res = await ctx.connections.setEnabled(item.id, false);
          if (res && res.ok === false) ctx.toast(res.error || '끄지 못했어.', 'error');
          refresh();
          return;
        }
        if (item.source === 'mine') {
          // 내 연결은 대상을 먼저 보여주고 동의를 받는다. 체크는 동의한 뒤에 진짜로 붙는다.
          toggle.checked = false;
          consent.ask();
          return;
        }
        const res = await ctx.connections.setEnabled(item.id, true);
        if (res && res.ok === false) ctx.toast(res.error || '켜지 못했어.', 'error');
        refresh();
      }
    });

    async function startLogin(confirm) {
      openAuthConsents.delete(item.id);
      loggingIds.add(item.id);
      refresh();
      let res;
      try {
        res = await callLogin(ctx, item.id, confirm);
      } finally {
        loggingIds.delete(item.id);
      }
      if (res && res.needsConsent) {
        openAuthConsents.set(item.id, { origin: res.origin || '', host: res.host || '', error: res.error || '' });
        refresh();
        return;
      }
      if (res && res.ok) {
        ctx.toast(res.message || '로그인했어! 이제 이 연결을 쓸 수 있어.');
      } else {
        ctx.toast((res && res.error) || '로그인을 마치지 못했어.', 'error');
      }
      refresh();
    }

    const actionButtons = [];
    if (login) {
      if (loginBusy) {
        actionButtons.push(ui.el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          text: item.authType === 'web' ? '로그인 창에서 로그인 중...' : '브라우저에서 로그인 중...',
          disabled: true
        }));
        actionButtons.push(ui.el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          text: '취소',
          dataset: { focusKey: 'login-cancel:' + item.id },
          onClick: async () => {
            openAuthConsents.delete(item.id);
            await callLogout(ctx, item.id);
            ctx.toast('로그인을 취소했어.');
            refresh();
          }
        }));
      } else if (login.signedIn) {
        actionButtons.push(ui.el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: '로그아웃',
          dataset: { focusKey: 'logout:' + item.id },
          onClick: async () => {
            openAuthConsents.delete(item.id);
            const res = await callLogout(ctx, item.id);
            if (res && res.ok === false) ctx.toast(res.error || '로그아웃하지 못했어.', 'error');
            else ctx.toast((res && res.message) || '로그아웃했어. 다시 쓰려면 로그인해 줘.');
            refresh();
          }
        }));
      } else {
        actionButtons.push(ui.el('button', {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          text: '로그인',
          disabled: !item.enabled,
          dataset: { focusKey: 'login:' + item.id },
          onClick: () => startLogin()
        }));
      }
    }

    const testBox = buildTestBox(item);
    const testBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: '연결 확인',
      disabled: testingIds.has(item.id) || loginBusy,
      dataset: { focusKey: 'test:' + item.id },
      onClick: async () => {
        testingIds.add(item.id);
        testBtn.disabled = true;
        testBox.className = 'status-box';
        testBox.textContent = '연결에 인사해 보는 중...';
        let res;
        try {
          res = await ctx.connections.test(item.id);
        } finally {
          testingIds.delete(item.id);
        }
        const ok = Boolean(res && res.ok);
        testNotes[item.id] = { ok: ok, text: ok ? (res.message || '연결 잘 됐어!') : ((res && res.error) || '연결이 안 됐어.') };
        // test()가 data:changed를 보내 카드가 이미 다시 그려졌을 수 있어, 결과를 반영해 한 번 더 그린다.
        refresh();
      }
    });
    if (!ctx.hideTest) actionButtons.push(testBtn);

    const isWinAuth = item.authType === 'windows';
    const loginBadge = login
      ? (login.signedIn ? ui.el('span', { className: 'badge', text: '로그인됨' })
        : (loginBusy ? ui.el('span', { className: 'badge badge-warn', text: '로그인 중' }) : null))
      : (isWinAuth ? ui.el('span', { className: 'badge', text: 'Windows 자동 로그인' }) : null);

    const loginHint = login && !login.signedIn
      ? ui.el('p', { className: 'field-help conn-login-hint',
        text: !item.enabled ? '위 스위치를 먼저 켜면 회사 계정으로 로그인할 수 있어.'
          : item.authType === 'web' ? '로그인을 누르면 회사 로그인 창이 따로 열려. 창 제목의 주소가 회사 것인지 꼭 봐 줘. 앱을 끄면 로그인도 지워져.'
            : '로그인을 누르면 기본 브라우저가 열려. CE몽 안에서는 비밀번호를 입력하지 않아.' })
      : (isWinAuth ? ui.el('p', { className: 'field-help conn-login-hint',
        text: '현재 Windows 로그인으로 자동 인증돼. 아이디·비밀번호는 묻거나 저장하지 않아.' }) : null);

    const tools = Array.isArray(item.tools) ? item.tools : [];
    const unclassified = tools.filter((t) => t && t.classified === false).length;
    // 주소, 종류, 도구 목록은 몰라도 쓸 수 있다. 궁금한 사람만 펼친다
    const more = ui.el('details', { className: 'conn-tools', open: openTools.has(item.id) },
      ui.el('summary', { className: 'conn-tools-summary', dataset: { focusKey: 'tools:' + item.id } },
        ui.el('span', { text: '자세히' + (tools.length ? ' · 도구 ' + tools.length + '개' : '') + (unclassified ? ' · 분류 안 됨 ' + unclassified + '개' : '') })
      ),
      ui.el('div', { className: 'conn-kinds' },
        ui.el('span', { className: 'badge badge-cream', text: item.kind === 'api' ? 'REST API' : item.kind === 'db' ? '데이터베이스' : 'MCP' }),
        ui.el('span', { className: 'badge', text: item.relay ? '서버가 이어 줌' : item.source === 'team' ? '팀이 정한 것' : '내가 더한 것' }),
        item.purpose ? ui.el('span', { className: 'badge badge-cream', text: { llm: '대화용 AI', vision: '그림 보는 AI' }[item.purpose] || '팀 보관함용' }) : null),
      ui.el('p', { className: 'conn-target', text: targetLabel(item) }),
      ...tools.map(toolRow)
    );
    more.addEventListener('toggle', () => {
      if (more.open) openTools.add(item.id);
      else openTools.delete(item.id);
    });
    if (!tools.length) {
      more.appendChild(ui.el('p', {
        className: 'field-help',
        text: item.purpose === 'vision' ? '그림을 보는 데 쓰는 연결이라 도구는 없어. 잘 되는지는 사내 AI의 "그림 시험"으로 볼 수 있어.' : item.purpose === 'llm' ? '대화에 쓰는 연결이라 도구는 없어. ' + (ctx.settings?.engine?.kind === 'api' ? '지금 이 연결로 대화해.' : '이걸로 대화하려면 사내 AI → 고급에서 "사내 API 직접"을 골라.')
          : login && !login.signedIn ? '회사 계정으로 로그인하면 도구 목록을 불러올 수 있어.'
          : '아직 도구 목록이 없어. 연결을 켜고 "연결 확인"을 눌러봐.'
      }));
    }

    // 로그인 단추나 키 칸이 바로 아래에 있으면 같은 말을 두 번 하지 않는다
    const errorEl = item.error && !(item.enabled && ((login && !login.signedIn && item.status === 'login') || lacksKey))
      ? ui.el('p', {
        className: item.status === 'login' || lacksKey ? 'conn-note' : 'conn-error',
        role: item.status === 'login' || lacksKey ? 'status' : 'alert',
        text: item.error
      })
      : null;

    return ui.el('div', { className: 'conn-item' },
      ui.el('div', { className: 'conn-head' },
        ui.el('span', { className: st.dot, 'aria-hidden': 'true' }),
        ui.el('span', { className: 'conn-title', text: item.label || item.id }),
        ui.el('span', { className: 'conn-status', text: st.text }),
        loginBadge,
        ui.el('span', { className: 'switch' }, toggle)
      ),
      errorEl,
      item.note ? ui.el('p', { className: 'conn-note', role: 'note', text: item.note }) : null,
      consent.slot,
      authConsentBox(item, startLogin),
      item.enabled ? secretBlock(ctx, item, refresh) : null,
      item.enabled ? ui.el('div', { className: 'input-row conn-actions' }, ...actionButtons) : null,
      item.enabled ? loginHint : null,
      testBox,
      more
    );
  }

  // "사내 연결" 카드 전체. 목록 다시 읽기는 카드 안쪽만 다시 그린다.
  function buildConnectionsCard(ctx, makeCard) {
    const errSlot = ui.el('div');
    const broken = ui.el('p', { className: 'field-help', role: 'status' });
    const listBox = ui.el('div', { className: 'conn-list' });
    const fileHelp = ui.el('p', { className: 'field-help' });
    const loadNote = ui.el('p', { className: 'field-help', text: '연결 목록을 불러오는 중...' });

    let refreshing = false;
    let refreshQueued = false;

    const openBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      onClick: async () => {
        const res = await ctx.connections.openFile();
        if (res && res.ok === false) { ctx.toast(res.error || '연결 파일을 열지 못했어.', 'error'); return; }
        ctx.toast(res && res.path ? '연결 파일을 열었어: ' + res.path : '연결 파일을 열었어! 고친 뒤 "다시 읽기"를 눌러줘.');
      }
    }, ui.icon('file', 14), ui.el('span', { text: '연결 파일 열기' }));

    const reloadBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      onClick: async () => {
        const res = await ctx.connections.reload();
        if (res && res.ok === false) ctx.toast(res.error || '다시 읽지 못했어.', 'error');
        await refresh();
      }
    }, ui.icon('refresh', 14), ui.el('span', { text: '다시 읽기' }));

    // 다시 그리기 직전 입력 중인 비밀값과 포커스·커서 위치를 잡아 둔다.
    function captureViewState() {
      for (const inp of listBox.querySelectorAll('input[data-secret-key]')) {
        const k = inp.dataset.secretKey;
        if (inp.value) secretDrafts.set(k, inp.value);
        else secretDrafts.delete(k);
      }
      const active = document.activeElement;
      if (!active || !listBox.contains(active) || !active.dataset || !active.dataset.focusKey) return null;
      return {
        key: active.dataset.focusKey,
        start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
        end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
        dir: active.selectionDirection || 'none'
      };
    }

    function restoreFocus(snap) {
      if (!snap) return;
      const nodes = listBox.querySelectorAll('[data-focus-key]');
      const target = Array.from(nodes).find((n) => n.dataset.focusKey === snap.key);
      if (!target || target.disabled || typeof target.focus !== 'function') return;
      target.focus({ preventScroll: true });
      if (snap.start !== null && snap.end !== null && typeof target.setSelectionRange === 'function') {
        try { target.setSelectionRange(snap.start, snap.end, snap.dir); } catch (_) { /* 선택 불가 요소는 무시 */ }
      }
    }

    // 목록을 다시 읽어 카드 안쪽만 그린다. data:changed가 와도 입력 중인 글자와 포커스는 유지된다.
    async function refresh() {
      if (refreshing) {
        refreshQueued = true;
        return;
      }
      refreshing = true;
      try {
        do {
          refreshQueued = false;
          const res = await ctx.connections.list();
          const focusSnap = captureViewState();
          loadNote.classList.add('hidden');
          ui.clear(errSlot);
          ui.clear(listBox);
          broken.textContent = '';
          fileHelp.textContent = '';

          if (!res || res.ok === false) {
            listBox.appendChild(ui.el('div', {
              className: 'status-box', role: 'note',
              text: (res && res.error) || '연결 목록을 불러오지 못했어. 잠시 뒤 "다시 읽기"를 눌러줘.'
            }));
            continue;
          }

          const errors = Array.isArray(res.errors) ? res.errors.filter(Boolean) : [];
          if (errors.length) {
            broken.textContent = '못 읽은 연결이 ' + errors.length + '개 있어. 팀의 CE몽 담당에게 알려 줘. 나머지는 그대로 쓸 수 있어.';
            errSlot.appendChild(ui.el('div', { className: 'status-box is-error', role: 'alert' },
              ui.el('p', { text: '연결 파일을 읽다가 문제를 찾았어. 이 항목들은 건너뛰고 나머지를 불러왔어.' }),
              ...errors.map((e) => ui.el('p', { className: 'conn-err-line', text: '· ' + e }))
            ));
          }

          const items = Array.isArray(res.items) ? res.items : [];
          // 사라진 연결·슬롯의 임시 입력값과 동의 상자는 메모리에서 비운다.
          const validIds = new Set(items.map((item) => item.id));
          const validKeys = new Set();
          for (const item of items) {
            if (!item.enabled || (item.login && item.login.signedIn)) openAuthConsents.delete(item.id);
            for (const spec of secretSpecsOf(item)) validKeys.add(secretKey(item.id, spec.name || ''));
          }
          for (const id of Array.from(openAuthConsents.keys())) {
            if (!validIds.has(id)) openAuthConsents.delete(id);
          }
          for (const k of Array.from(secretDrafts.keys())) {
            if (!validKeys.has(k)) secretDrafts.delete(k);
          }

          if (!items.length) {
            listBox.appendChild(ui.el('p', {
              className: 'field-help',
              text: '아직 이어 둔 회사 시스템이 없어. 팀에서 CE몽을 맡은 사람이 넣어 주면 여기에 보여.'
            }));
          } else {
            // 할 일이 있는 것, 쓰는 것, 꺼 둔 것 차례로. 같은 것끼리는 적힌 차례를 지킨다
            const rank = (x) => (!x.enabled ? 2 : x.status === 'ok' ? 1 : 0);
            for (const item of [...items].sort((a, b) => rank(a) - rank(b))) listBox.appendChild(connItem(ctx, item, refresh));
          }

          fileHelp.textContent = res.file ? '내 연결 파일: ' + res.file : '';
          restoreFocus(focusSnap);
        } while (refreshQueued);
      } finally {
        refreshing = false;
      }
    }

    activeRefresh = refresh;
    refresh();

    return makeCard('connections', '사내 연결',
      '쓰고 싶은 회사 시스템의 스위치를 켜고 로그인해 줘. "내 과제 뭐 있어?" 같은 물음에 바로 답할 수 있어.',
      loadNote,
      listBox,
      broken,
      ui.el('p', { className: 'field-help', text: '비밀번호와 키는 이 PC에만 잠가서 보관해. 바꾸거나 보내는 일은 늘 먼저 보여 주고 물어봐.' }),
      root.CEmongSettingsFields.adminBox('연결 늘리기와 고치기 (연결 파일)',
        ui.el('div', { className: 'input-row' }, openBtn, reloadBtn),
        ui.el('p', { className: 'field-help', text: '팀 연결은 policy.json 옆 파일, 내 연결은 앱 데이터 폴더의 connections.json에 적어. connections.example.json을 참고해 사내 API나 MCP 주소를 적고 "다시 읽기"를 누르면 바로 떠. 비밀값은 파일에 넣지 말고 각 연결의 비밀 칸에 넣어 줘. 만드는 법은 docs/INTEGRATIONS.md.' }),
        errSlot,
        fileHelp)
    );
  }

  root.CEmongSettingsConnections = { buildConnectionsCard: buildConnectionsCard, connItem: connItem, setRefresh: (fn) => { activeRefresh = fn; } };
})(window);
