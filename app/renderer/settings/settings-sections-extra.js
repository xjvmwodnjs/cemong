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

    return makeCard('mail', '메일 폴더', '메일을 저장해 둔 폴더를 고르면 최근 14일 치를 읽어 둬. 메일은 옮기거나 지우지 않아.',
      ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' },
          ui.el('label', { className: 'field-label', for: 'field-mail-folder', text: '메일이 저장된 폴더' }),
          lockedFolder ? f.lockBadge() : null
        ),
        ui.el('div', { className: 'input-row' }, folderInput, pickBtn, clearBtn)
      ),
      f.radioCardsField(ctx, {
        path: 'mail.everyMin', label: '얼마나 자주 볼까', compact: true, near: true, now: (n) => `지금 ${n}분마다`,
        options: [{ value: 5, label: '5분마다' }, { value: 10, label: '10분마다' }, { value: 60, label: '1시간마다' }]
      }),
      f.adminBox('읽을 파일 종류 (메일 확장자)', ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' },
          ui.el('label', { className: 'field-label', for: 'field-mail-ext', text: '메일 확장자 (쉼표로 나눠 적기)' }),
          lockedExt ? f.lockBadge() : null
        ),
        extInput
      ))
    );
  }

  // 7) 화면 대신 하기 카드. 권한("허락한 것")이 꺼져 있으면 수준을 골라도 안 되니, 여기서 알려 주고 바로 켜게 한다.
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
      notice.appendChild(ui.el('span', { text: "'허락한 것'에서 '화면 대신 하기' 권한이 꺼져 있어서 지금은 도와줄 수 없어. " }));
      notice.appendChild(ui.el('button', { type: 'button', className: 'btn btn-sm', text: '권한 켜기', onClick: () => ctx.savePatch({ capabilities: { computer: true } }) }));
    };
    syncComputer(ctx.settings);
    return makeCard('computer', '화면 대신 하기', '웹과 사내 연결은 내가 뒤에서 알아서 해. 둘 다 안 되는 프로그램일 때만, 화면을 보고 대신 누르고 적어.',
      notice,
      root.CEmongSettingsHome.buildScreenChoice(ctx),
      f.adminBox('고급: 어디까지 할지 자세히 고르기', f.radioCardsField(ctx, {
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
      }))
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
        ui.el('p', { text: '마지막으로 물어볼게. 지우면 되돌릴 수 없어. 남겨 둘 것이 있으면 먼저 아래 "내 데이터 내보내기"를 눌러 줘.' }),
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
    return makeCard('data', '내 데이터', '이 PC에만 있는 내 자료야. 따로 저장해 두거나 깨끗하게 비울 수 있어.',
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '개인정보는 저장하지 않아' }),
        ui.el('p', { className: 'field-help', text: '이름, 연락처, 주소, 각종 번호는 빼고 업무 내용만 글자로 담아. 급여·인사·건강·가족 일 같은 사적인 자료는 아예 받지 않아. 이 보호는 끌 수 없어.' }),
        ui.el('p', { className: 'field-help', id: 'privacy-count', text: '지금까지 뺀 곳 ' + removed + ' · 받지 않은 자료 ' + (p.refused || 0) })
      ),
      f.toggleField(ctx, { path: 'chat.keepPast', defaultValue: true, label: '지난 대화 남기기', desc: '새 대화를 시작하면 하던 대화를 이 PC에만 남겨 둬. 대화창의 돋보기에서 다시 열거나 지울 수 있어. 끄면 새 대화를 시작할 때 하던 대화를 지워.' }),
      root.CEmongSettingsTeam.keepDaysRow(ctx),
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '파일로 저장해 두기' }),
        ui.el('div', { className: 'input-row' }, exportBtn),
        ui.el('p', { className: 'field-help', text: '할 일, 먹인 자료, 기억, 대화 기록을 파일 하나에 담아.' })
      ),
      f.moreBox('지우기: 되돌릴 수 없는 일',
        root.CEmongSettingsTeam.eraseMineRow(ctx),
        ui.el('div', { className: 'field-row' },
          ui.el('span', { className: 'field-label', text: '이 PC의 내 데이터' }),
          wipeSlot
        ))
    );
  }

  root.CEmongSettingsSectionsExtra = {
    buildMail: buildMail,
    buildComputer: buildComputer,
    buildData: buildData
  };
})(window);
