/* 전체 설정 카드: 메일 폴더, 화면 대신 하기, 내 데이터(2단계 삭제 확인). 팀 보관함 카드는 settings-team.js에 있다 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;

  // 6) 메일 폴더 카드
  function buildMail(ctx, makeCard) {
    const lockedFolder = f.isLocked(ctx.policy, 'mail.folder');
    const lockedExt = f.isLocked(ctx.policy, 'mail.extensions');
    const curFolder = f.getPath(ctx.settings, 'mail.folder', '');
    const exts = f.getPath(ctx.settings, 'mail.extensions', ['.eml']);
    let extTimer = null;

    const folderInput = ui.el('input', {
      id: 'field-mail-folder',
      type: 'text',
      className: 'input',
      value: curFolder || '',
      placeholder: '메일 파일이 저장되는 폴더를 골라줘',
      readOnly: true,
      disabled: lockedFolder
    });

    const pickBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: '폴더 고르기',
      disabled: lockedFolder,
      onClick: async () => {
        const picked = await ctx.pickFolder('mail');
        if (picked) {
          folderInput.value = picked;
          ctx.savePatch({ mail: { folder: picked } });
        }
      }
    });

    const clearBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-ghost btn-sm',
      text: '비우기',
      disabled: lockedFolder || !curFolder,
      onClick: () => {
        folderInput.value = '';
        ctx.savePatch({ mail: { folder: '' } }, true);
      }
    });

    const extInput = ui.el('input', {
      id: 'field-mail-ext',
      type: 'text',
      className: 'input',
      value: Array.isArray(exts) ? exts.join(', ') : String(exts || '.eml'),
      placeholder: '.eml',
      disabled: lockedExt,
      onInput: () => {
        clearTimeout(extTimer);
        extTimer = setTimeout(() => {
          const arr = extInput.value.split(',').map((s) => s.trim()).filter(Boolean);
          ctx.savePatch({ mail: { extensions: arr.length ? arr : ['.eml'] } });
        }, 350);
      }
    });

    return makeCard('mail', '메일 폴더', '고른 폴더의 최근 14일 메일만 읽기 전용으로 읽어. 원본은 절대 옮기거나 지우지 않아.',
      ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' },
          ui.el('label', { className: 'field-label', for: 'field-mail-folder', text: '메일 저장 폴더' }),
          lockedFolder ? f.lockBadge() : null
        ),
        ui.el('div', { className: 'input-row' }, folderInput, pickBtn, clearBtn)
      ),
      ui.el('div', { className: 'field-grid-2' },
        ui.el('div', { className: 'field-row' },
          ui.el('div', { className: 'field-label-bar' },
            ui.el('label', { className: 'field-label', for: 'field-mail-ext', text: '메일 확장자 (쉼표 구분)' }),
            lockedExt ? f.lockBadge() : null
          ),
          extInput
        ),
        f.textField(ctx, { path: 'mail.everyMin', label: '확인 간격 (분)', type: 'number', min: 1, max: 120, step: 1 })
      )
    );
  }

  // 7) 화면 대신 하기 카드. 권한("볼 수 있는 것")이 꺼져 있으면 수준을 골라도 안 되니, 여기서 알려 주고 바로 켜게 한다.
  let syncComputer = null;
  if (root.cemong && root.cemong.on) root.cemong.on('settings:changed', (next) => { if (syncComputer) syncComputer(next); });
  function buildComputer(ctx, makeCard) {
    const notice = ui.el('div', { className: 'status-box is-error hidden', role: 'status' });
    syncComputer = (settings) => {
      const allowed = f.getPath(settings, 'capabilities.computer', false) === true;
      const toggle = document.getElementById('toggle-capabilities-computer');
      if (toggle) toggle.checked = allowed;
      ui.clear(notice);
      notice.classList.toggle('hidden', allowed || f.getPath(settings, 'computer.mode', 'off') === 'off');
      if (f.isLocked(ctx.policy, 'capabilities.computer')) { notice.appendChild(ui.el('span', { text: '팀 정책으로 화면 대신 하기 권한이 꺼져 있어서 지금은 도와줄 수 없어.' })); return; }
      notice.appendChild(ui.el('span', { text: "'볼 수 있는 것'에서 '화면 대신 하기' 권한이 꺼져 있어서 지금은 도와줄 수 없어. " }));
      notice.appendChild(ui.el('button', { type: 'button', className: 'btn btn-sm', text: '권한 켜기', onClick: () => ctx.savePatch({ capabilities: { computer: true } }) }));
    };
    syncComputer(ctx.settings);
    return makeCard('computer', '화면 대신 하기', '채팅으로 시키면 창에서 대신 누르고 적어 줘. 기본은 꺼져 있어.',
      notice,
      root.CEmongSettingsHome.buildScreenChoice(ctx),
      ui.el('details', { className: 'adv-box' }, ui.el('summary', { className: 'adv-summary' }, ui.icon('settings', 14), ui.el('span', { text: '고급: 어디까지 할지 자세히 고르기' })),
      ui.el('div', { className: 'adv-body' }, f.radioCardsField(ctx, {
        path: 'computer.mode',
        label: '도와주는 범위',
        options: [
          { value: 'off', label: '끔 (기본)', desc: 'PC 창이나 앱을 조작하지 않아.' },
          { value: 'guide', label: '말로 안내만', desc: '어디를 누르면 되는지 말로만 알려줘.' },
          { value: 'background', label: '앱 열기·창 전환', desc: '승인받고 앱을 열거나 창을 전환해.' },
          { value: 'drive', label: '클릭·입력까지', desc: '맡긴 창 하나에서만 대신 누르고 적어 줘. Esc를 누르면 바로 멈춰.', warn: true }
        ]
      }),
      f.radioCardsField(ctx, {
        path: 'computer.adapter',
        label: '연결 어댑터',
        options: [
          { value: 'windows', label: 'Windows 기본', desc: '설치 없이 바로 쓰는 내장 어댑터야.' },
          { value: 'opendive', label: 'OpenDive 호환', desc: 'OpenDive 규격 어댑터와 연결해.' }
        ]
      })))
    );
  }

  // 8) 내 데이터 카드 (내보내기 + alert/confirm 없는 화면 내 2단계 전부 지우기 확인)
  function buildData(ctx, makeCard) {
    const wipeSlot = ui.el('div', { className: 'field-row' });
    let wipeStep = 0;

    // 전부 지우기 2단계 확인 UI를 현재 단계에 맞춰 다시 그린다.
    function renderWipeArea() {
      ui.clear(wipeSlot);
      if (wipeStep === 0) {
        wipeSlot.appendChild(ui.el('div', { className: 'input-row' },
          ui.el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: '내 데이터 전부 지우기',
            onClick: () => { wipeStep = 1; renderWipeArea(); }
          })
        ));
        return;
      }

      if (wipeStep === 1) {
        wipeSlot.appendChild(ui.el('div', { className: 'danger-box', role: 'alert' },
          ui.el('p', { text: '1단계 확인: 먹인 자료, 할 일, 개인 기억, 대화 기록이 전부 지워져. 팀 보관함에 올린 기록은 그대로 남으니, 거두려면 위에서 먼저 거둬 줘. 정말 계속할까?' }),
          ui.el('div', { className: 'danger-actions' },
            ui.el('button', { type: 'button', className: 'btn btn-danger btn-sm', text: '계속할게', onClick: () => { wipeStep = 2; renderWipeArea(); } }),
            ui.el('button', { type: 'button', className: 'btn btn-sm', text: '취소', onClick: () => { wipeStep = 0; renderWipeArea(); } })
          )
        ));
        return;
      }

      wipeSlot.appendChild(ui.el('div', { className: 'danger-box', role: 'alert' },
        ui.el('p', { text: '2단계 마지막 확인: 지우면 되돌릴 수 없어. 필요하면 먼저 내보내기를 눌러둬!' }),
        ui.el('div', { className: 'danger-actions' },
          ui.el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: '진짜 전부 지우기',
            onClick: async () => {
              const ok = await ctx.wipeData();
              wipeStep = 0;
              renderWipeArea();
              if (ok) ctx.toast('개인 데이터를 깨끗하게 비웠어.');
            }
          }),
          ui.el('button', { type: 'button', className: 'btn btn-sm', text: '안 지울래', onClick: () => { wipeStep = 0; renderWipeArea(); } })
        )
      ));
    }

    renderWipeArea();

    const exportBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      onClick: () => ctx.exportData()
    }, ui.icon('download', 14), ui.el('span', { text: '내 데이터 내보내기' }));

    const p = ctx.privacy || {};
    const removed = Object.values(p.removed || {}).reduce((a, b) => a + b, 0);
    return makeCard('data', '내 데이터', '내 PC에 저장된 업무 자료를 백업하거나 깨끗하게 비울 수 있어.',
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '개인정보는 저장하지 않아' }),
        ui.el('p', { className: 'field-help', text: '이름, 연락처, 주소, 각종 번호는 빼고 업무 내용만 글자로 담아. 급여·인사·건강·가족 일 같은 사적인 자료는 아예 받지 않아. 이 보호는 끌 수 없어.' }),
        ui.el('p', { className: 'field-help', id: 'privacy-count', text: '지금까지 뺀 곳 ' + removed + ' · 받지 않은 자료 ' + (p.refused || 0) })
      ),
      f.toggleField(ctx, { path: 'chat.keepPast', defaultValue: true, label: '지난 대화 남기기', desc: '새 대화를 시작하면 하던 대화를 이 PC에만 남겨 둬. 대화창의 돋보기에서 다시 열거나 지울 수 있어. 끄면 새 대화를 시작할 때 하던 대화를 지워.' }),
      root.CEmongSettingsTeam.keepDaysRow(ctx),
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '백업 내보내기' }),
        ui.el('div', { className: 'input-row' }, exportBtn),
        ui.el('p', { className: 'field-help', text: '할 일, 먹인 자료, 기억, 대화 기록을 JSON 파일로 저장해.' })
      ),
      root.CEmongSettingsTeam.eraseMineRow(ctx),
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '초기화' }),
        wipeSlot
      )
    );
  }

  root.CEmongSettingsSectionsExtra = {
    buildMail: buildMail,
    buildComputer: buildComputer,
    buildData: buildData
  };
})(window);
