/* 전체 설정 카드 6~9: 메일 폴더, 팀 공유 폴더, PC 도와주기, 내 데이터(2단계 삭제 확인) */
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

  // 7) 팀 공유 폴더 카드
  function buildTeam(ctx, makeCard) {
    const lockedDir = f.isLocked(ctx.policy, 'team.dir');
    const curDir = f.getPath(ctx.settings, 'team.dir', '');
    const dirInput = ui.el('input', {
      id: 'field-team-dir',
      type: 'text',
      className: 'input',
      value: curDir || '',
      placeholder: '예: \\\\share.example.internal\\ce-team',
      readOnly: true,
      disabled: lockedDir
    });

    const statusBox = ui.el('div', { className: 'status-box', text: '공유 폴더 상태를 확인하는 중...' });
    ctx.loadTeamStatus().then((st) => {
      if (st && st.connected) {
        statusBox.className = 'status-box is-ok';
        statusBox.textContent = (st.name || '팀 폴더') + '에 연결돼 있어.' + (st.broken ? ' (깨진 파일 ' + st.broken + '건 건너뜀)' : '');
      } else {
        statusBox.className = 'status-box';
        statusBox.textContent = '아직 팀 공유 폴더가 연결되지 않았어. 폴더를 고르면 팀 보드를 쓸 수 있어.';
      }
    });

    const pickBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: '폴더 고르기',
      disabled: lockedDir,
      onClick: async () => {
        const picked = await ctx.pickFolder('team');
        if (picked) {
          dirInput.value = picked;
          ctx.savePatch({ team: { dir: picked } }, true);
        }
      }
    });

    const openBoardBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-primary btn-sm',
      text: '팀 보드 열기',
      onClick: () => ctx.openScreen('team')
    });

    return makeCard('team', '팀 공유 폴더', `서버 없이 사내 공유 폴더로 팀원들과 같은 ${ctx.packs?.terms.issue || '이슈'} 보드를 봐.`,
      ui.el('div', { className: 'field-row' },
        ui.el('div', { className: 'field-label-bar' },
          ui.el('label', { className: 'field-label', for: 'field-team-dir', text: '팀 공유 폴더 경로' }),
          lockedDir ? f.lockBadge() : null
        ),
        ui.el('div', { className: 'input-row' }, dirInput, pickBtn)
      ),
      statusBox,
      ui.el('div', { className: 'input-row' }, openBoardBtn)
    );
  }

  // 8) PC 도와주기 카드
  function buildComputer(ctx, makeCard) {
    return makeCard('computer', 'PC 도와주기', '기본은 꺼져 있어. 동작을 실행할 때는 매번 실제 내용을 보여주고 승인받아.',
      f.radioCardsField(ctx, {
        path: 'computer.mode',
        label: 'PC 도움 수준',
        options: [
          { value: 'off', label: '끔 (기본)', desc: 'PC 창이나 앱을 조작하지 않아.' },
          { value: 'guide', label: '말로 안내만', desc: '어디를 누르면 되는지 말로만 알려줘.' },
          { value: 'background', label: '앱 열기·창 전환', desc: '승인받고 앱을 열거나 창을 전환해.' },
          { value: 'drive', label: '클릭·입력까지', desc: '동작마다 매번 승인받고 직접 도와줘.', warn: true }
        ]
      }),
      f.radioCardsField(ctx, {
        path: 'computer.adapter',
        label: '연결 어댑터',
        options: [
          { value: 'windows', label: 'Windows 기본', desc: '설치 없이 바로 쓰는 내장 어댑터야.' },
          { value: 'opendive', label: 'OpenDive 호환', desc: 'OpenDive 규격 어댑터와 연결해.' }
        ]
      })
    );
  }

  // 9) 내 데이터 카드 (내보내기 + alert/confirm 없는 화면 내 2단계 전부 지우기 확인)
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
          ui.el('p', { text: '1단계 확인: 먹인 자료, 할 일, 개인 기억, 대화 기록이 전부 지워져. 정말 계속할까?' }),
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
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '백업 내보내기' }),
        ui.el('div', { className: 'input-row' }, exportBtn),
        ui.el('p', { className: 'field-help', text: '할 일, 먹인 자료, 기억, 대화 기록을 JSON 파일로 저장해.' })
      ),
      ui.el('div', { className: 'field-row' },
        ui.el('span', { className: 'field-label', text: '초기화' }),
        wipeSlot
      )
    );
  }

  root.CEmongSettingsSectionsExtra = {
    buildMail: buildMail,
    buildTeam: buildTeam,
    buildComputer: buildComputer,
    buildData: buildData
  };
})(window);
