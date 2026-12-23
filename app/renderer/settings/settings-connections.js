/* 설정 "사내 연결 (API · MCP)" 카드: 연결 파일 목록, 개인 연결 동의하고 켜기, 비밀 칸, 연결 확인, 도구 위험 배지 */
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
    off: { dot: 'conn-dot', text: '꺼짐' },
    checking: { dot: 'conn-dot is-checking', text: '확인하는 중' },
    ok: { dot: 'conn-dot is-ok', text: '연결됨' },
    error: { dot: 'conn-dot is-bad', text: '오류 있음' }
  };

  // 카드를 다시 그려도 접힌 도구 목록과 "연결 확인" 결과가 사라지지 않게 화면 밖에 남긴다.
  const openTools = new Set();
  const testNotes = {};
  let activeRefresh = null;

  // data:changed(kind: connections)가 오면 지금 떠 있는 연결 카드만 다시 그린다.
  if (root.cemong && root.cemong.on) {
    root.cemong.on('data:changed', (p) => {
      if (p && p.kind === 'connections' && activeRefresh) activeRefresh();
    });
  }

  // 대상이 주소인지 명령인지에 맞는 접두어를 붙인다.
  function targetLabel(target) {
    return (/^https?:\/\//.test(target) ? '대상: ' : '명령: ') + (target || '(대상 없음)');
  }

  // 도구 한 줄. 분류 안 됨이면 안전 쪽(매번 물어봄)으로 알려준다.
  function toolRow(tool) {
    const t = tool || {};
    let badge;
    if (t.classified === false) {
      badge = ui.el('span', { className: 'badge badge-warn', text: '분류 안 됨 · 매번 물어봄' });
    } else {
      const meta = RISK[t.risk] || RISK.external;
      badge = ui.el('span', { className: meta.cls, text: meta.text });
    }
    const desc = [t.label, t.description].filter(Boolean).join(' · ');
    return ui.el('div', { className: 'conn-tool' },
      ui.el('div', { className: 'conn-tool-head' },
        ui.el('span', { className: 'conn-tool-name', text: t.name || '?' }),
        badge
      ),
      desc ? ui.el('p', { className: 'conn-tool-desc', text: desc }) : null,
      t.classified === false ? ui.el('p', { className: 'conn-tool-note', text: '분류 안 됨: 안전하게 매번 물어봐.' }) : null
    );
  }

  // 비밀 칸. 값은 다시 보여주지 않고 "저장됨" 상태와 지우기만 보여 준다.
  function secretBlock(ctx, item, refresh) {
    const id = 'conn-secret-' + item.id;
    const input = ui.el('input', {
      id: id,
      type: 'password',
      className: 'input',
      autocomplete: 'new-password',
      placeholder: item.hasSecret ? '새 값을 넣으면 바뀌어' : '비밀값(키·암호) 입력'
    });
    const savedBadge = ui.el('span', { className: 'badge' + (item.hasSecret ? '' : ' hidden'), text: '저장됨' });

    const saveBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      text: '비밀 저장',
      onClick: async () => {
        const val = input.value.trim();
        if (!val) { ctx.toast('저장할 비밀값을 먼저 적어줘.', 'warn'); return; }
        const res = await ctx.connections.setSecret(item.id, val);
        if (res && res.ok === false) { ctx.toast(res.error || '비밀을 저장하지 못했어.', 'error'); return; }
        input.value = '';
        ctx.toast('비밀을 안전하게 저장했어! 연결 파일에는 절대 남지 않아.');
        refresh();
      }
    });

    const delBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      text: '지우기',
      onClick: async () => {
        const res = await ctx.connections.setSecret(item.id, '');
        if (res && res.ok === false) { ctx.toast(res.error || '비밀을 지우지 못했어.', 'error'); return; }
        ctx.toast('비밀을 지웠어.');
        refresh();
      }
    });

    return ui.el('div', { className: 'field-row' },
      ui.el('div', { className: 'field-label-bar' },
        ui.el('label', { className: 'field-label', for: id, text: '비밀값' }),
        item.needsSecret && !item.hasSecret ? ui.el('span', { className: 'badge badge-warn', text: '비밀 필요' }) : null,
        savedBadge
      ),
      ui.el('div', { className: 'input-row' }, input, saveBtn, item.hasSecret ? delBtn : null),
      ui.el('p', { className: 'field-help', text: '연결 파일에는 {secret}만 적혀 있어. 진짜 값은 이 칸으로만 넣고, Windows 암호화 저장소에만 저장돼.' })
    );
  }

  // 개인 연결을 켜기 전에 대상(또는 명령 전체)을 보여주고 페이지 안에서 동의를 받는다.
  function consentBox(ctx, item, refresh) {
    const slot = ui.el('div');
    let open = false;

    function render() {
      ui.clear(slot);
      if (!open) return;
      slot.appendChild(ui.el('div', { className: 'consent-box', role: 'alert' },
        ui.el('p', { text: '이 연결을 켤까? CE몽이 아래 대상에 도구를 쓸 수 있게 돼.' }),
        ui.el('p', { className: 'consent-target', text: targetLabel(item.target) }),
        ui.el('div', { className: 'danger-actions' },
          ui.el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            text: '네, 켤래',
            onClick: async () => {
              const res = await ctx.connections.setEnabled(item.id, true);
              if (res && res.ok === false) ctx.toast(res.error || '켜지지 않았어.', 'error');
              refresh();
            }
          }),
          ui.el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: '아니요',
            onClick: () => { open = false; render(); }
          })
        )
      ));
    }

    return { slot: slot, ask: () => { open = true; render(); } };
  }

  // 연결 하나 칸: 상태 점·이름·스위치, 대상, 오류, 비밀, 연결 확인, 접히는 도구 목록.
  function connItem(ctx, item, refresh) {
    const st = STATUS[item.status] || STATUS.off;
    const consent = consentBox(ctx, item, refresh);

    const toggle = ui.el('input', {
      id: 'conn-toggle-' + item.id,
      type: 'checkbox',
      className: 'switch-input',
      checked: Boolean(item.enabled),
      'aria-label': '연결 켜기: ' + (item.label || item.id),
      onChange: async () => {
        if (!toggle.checked) {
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

    const testBox = ui.el('div', { className: 'status-box hidden', role: 'status', 'aria-live': 'polite' });
    const note = testNotes[item.id];
    if (note) {
      testBox.className = 'status-box ' + (note.ok ? 'is-ok' : 'is-error');
      testBox.textContent = note.text;
    }

    const testBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: '연결 확인',
      onClick: async () => {
        testBtn.disabled = true;
        testBox.className = 'status-box';
        testBox.textContent = '연결에 인사해 보는 중...';
        const res = await ctx.connections.test(item.id);
        testBtn.disabled = false;
        const ok = Boolean(res && res.ok);
        testNotes[item.id] = { ok: ok, text: ok ? (res.message || '연결 잘 됐어!') : ((res && res.error) || '연결이 안 됐어.') };
        // test()가 data:changed를 보내 카드가 이미 다시 그려졌을 수 있어, 저장한 결과를 반영해 한 번 더 그린다.
        refresh();
      }
    });

    const tools = Array.isArray(item.tools) ? item.tools : [];
    const unclassified = tools.filter((t) => t && t.classified === false).length;
    let toolsEl;
    if (tools.length) {
      toolsEl = ui.el('details', { className: 'conn-tools', open: openTools.has(item.id) },
        ui.el('summary', { className: 'conn-tools-summary' },
          ui.el('span', { text: '도구 ' + tools.length + '개' + (unclassified ? ' · 분류 안 됨 ' + unclassified + '개' : '') })
        ),
        ...tools.map(toolRow)
      );
      toolsEl.addEventListener('toggle', () => {
        if (toolsEl.open) openTools.add(item.id);
        else openTools.delete(item.id);
      });
    } else {
      toolsEl = ui.el('p', { className: 'field-help', text: '아직 도구 목록이 없어. 연결을 켜고 "연결 확인"을 눌러봐.' });
    }

    return ui.el('div', { className: 'conn-item' },
      ui.el('div', { className: 'conn-head' },
        ui.el('span', { className: st.dot, 'aria-hidden': 'true' }),
        ui.el('span', { className: 'conn-status', text: st.text }),
        ui.el('span', { className: 'conn-title', text: item.label || item.id }),
        ui.el('span', { className: 'badge badge-cream', text: item.kind === 'api' ? 'REST API' : 'MCP' }),
        ui.el('span', { className: 'badge', text: item.source === 'team' ? '팀' : '내 것' }),
        ui.el('span', { className: 'switch' }, toggle)
      ),
      ui.el('p', { className: 'conn-target', text: targetLabel(item.target) }),
      item.error ? ui.el('p', { className: 'conn-error', role: 'alert', text: item.error }) : null,
      consent.slot,
      item.needsSecret ? secretBlock(ctx, item, refresh) : null,
      ui.el('div', { className: 'input-row' }, testBtn),
      testBox,
      toolsEl
    );
  }

  // "사내 연결 (API · MCP)" 카드 전체. 목록 다시 읽기는 카드 안쪽만 다시 그린다.
  function buildConnectionsCard(ctx, makeCard) {
    const errSlot = ui.el('div');
    const listBox = ui.el('div', { className: 'conn-list' });
    const fileHelp = ui.el('p', { className: 'field-help' });
    const loadNote = ui.el('p', { className: 'field-help', text: '연결 목록을 불러오는 중...' });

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

    // 목록을 다시 읽어 카드 안쪽만 그린다. 접힘·확인 결과는 module 변수에 남아 있다.
    async function refresh() {
      const res = await ctx.connections.list();
      loadNote.classList.add('hidden');
      ui.clear(errSlot);
      ui.clear(listBox);
      fileHelp.textContent = '';

      if (!res || res.ok === false) {
        listBox.appendChild(ui.el('div', {
          className: 'status-box', role: 'note',
          text: (res && res.error) || '연결 목록을 불러오지 못했어. 잠시 뒤 "다시 읽기"를 눌러줘.'
        }));
        return;
      }

      const errors = Array.isArray(res.errors) ? res.errors.filter(Boolean) : [];
      if (errors.length) {
        errSlot.appendChild(ui.el('div', { className: 'status-box is-error', role: 'alert' },
          ui.el('p', { text: '연결 파일을 읽다가 문제를 찾았어. 이 항목들은 건너뛰고 나머지를 불러왔어.' }),
          ...errors.map((e) => ui.el('p', { className: 'conn-err-line', text: '· ' + e }))
        ));
      }

      const items = Array.isArray(res.items) ? res.items : [];
      if (!items.length) {
        listBox.appendChild(ui.el('p', {
          className: 'field-help',
          text: '아직 연결이 없어. "연결 파일 열기"를 누르면 예시와 함께 내 연결 파일이 만들어져. 거기에 사내 API나 MCP 주소를 적고 "다시 읽기"를 누르면 바로 떠!'
        }));
      } else {
        for (const item of items) listBox.appendChild(connItem(ctx, item, refresh));
      }

      fileHelp.textContent = res.file ? '내 연결 파일: ' + res.file : '';
    }

    activeRefresh = refresh;
    refresh();

    return makeCard('connections', '사내 연결 (API · MCP)',
      '연결 파일(connections.json)에 적은 사내 API·MCP 도구를 승인 규칙에 따라 써. 비밀값은 파일에 넣지 말고 각 연결의 비밀 칸에!',
      ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' },
          ui.el('span', { className: 'field-label', text: '연결 파일' })
        ),
        ui.el('div', { className: 'input-row' }, openBtn, reloadBtn),
        ui.el('p', { className: 'field-help', text: '팀 연결은 policy.json 옆 파일, 내 연결은 앱 데이터 폴더의 connections.json에 적어. 만드는 법은 docs/INTEGRATIONS.md.' })
      ),
      errSlot,
      loadNote,
      listBox,
      fileHelp
    );
  }

  root.CEmongSettingsConnections = { buildConnectionsCard: buildConnectionsCard };
})(window);
