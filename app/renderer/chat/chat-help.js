/* 대화창 도움말("?") 패널: 누르면 바로 입력창에 들어가는 예시 카드 8개 */
(function (root) {
  'use strict';

  // 업무 묶음 용어에 맞춘 예시 카드 8개를 돌려준다. instant는 AI 없이 바로 답하는 항목이다.
  function getHelpExamples(issueTerm) {
    const issue = issueTerm || '이슈';
    return [
      {
        title: '오늘 할 일 보기',
        desc: '밀린 일과 오늘 할 일을 바로 정리해 줘.',
        prompt: '오늘 할 일 보여줘',
        instant: true
      },
      {
        title: '할 일 바로 추가',
        desc: '말로 적으면 할 일 목록에 바로 들어가.',
        prompt: '내일까지 고객A 로그 회신 할 일로 추가해줘',
        instant: true
      },
      {
        title: '집중 타이머 시작',
        desc: '정한 시간 동안 집중 모드로 함께 있어 줘.',
        prompt: '25분 집중 시작',
        instant: true
      },
      {
        title: '꽃 키우기 보기',
        desc: '얼마나 자랐는지 바로 알려줘.',
        prompt: '우리 얼마나 자랐어?',
        instant: true
      },
      {
        title: '먹인 자료 3줄 요약',
        desc: '긴 메일이나 문서를 핵심만 추려 줘.',
        prompt: '방금 먹인 자료 핵심만 3줄로 요약해 줘',
        instant: false
      },
      {
        title: '답장 초안 쓰기',
        desc: '먹인 자료를 바탕으로 정중한 답장을 잡아 줘.',
        prompt: '고객A 문의에 보낼 답장 초안 써줘',
        instant: false
      },
      {
        title: '영어로 자연스럽게',
        desc: '메일이나 안내문을 자연스러운 영어로 옮겨 줘.',
        prompt: '다음 문장을 자연스러운 영어로 옮겨줘: ',
        instant: false
      },
      {
        title: '팀 공유 ' + issue + ' 초안',
        desc: '민감한 정보는 가리고 팀 보드 초안을 써 줘.',
        prompt: '방금 먹인 자료로 팀 공유 ' + issue + ' 초안 만들어줘',
        instant: false
      }
    ];
  }

  // 도움말 다이얼로그 열기/닫기와 카드 렌더링을 관리한다.
  function createHelpController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const overlay = opts.overlay;
    const triggerBtn = opts.triggerBtn;
    let issueTerm = '이슈';
    let isOpen = false;

    // 예시 카드 목록을 다시 그린다.
    function render() {
      if (!overlay) return;
      ui.clear(overlay);

      const closeBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-icon help-close-btn',
        'aria-label': '도움말 닫기',
        title: '닫기',
        onClick: () => close()
      }, ui.icon('close', 15));

      const cards = getHelpExamples(issueTerm).map((item) => ui.el('button', {
        type: 'button',
        className: 'help-card',
        onClick: () => {
          close(false);
          if (opts.onPick) opts.onPick(item.prompt);
        }
      },
        ui.el('div', { className: 'help-card-head' },
          ui.el('span', { className: 'help-card-title', text: item.title }),
          item.instant ? ui.el('span', { className: 'badge help-instant-badge', text: '바로 답함' }) : null
        ),
        ui.el('span', { className: 'help-card-desc', text: item.desc }),
        ui.el('span', { className: 'help-card-prompt', text: item.prompt })
      ));

      const dialog = ui.el('div', {
        className: 'help-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'helpDialogTitle',
        onClick: (e) => e.stopPropagation()
      },
        ui.el('div', { className: 'help-head' },
          ui.el('div', null,
            ui.el('h2', { id: 'helpDialogTitle', className: 'help-title', text: ui.petText('{이름}한테 이런 걸 시켜봐') }),
            ui.el('p', { className: 'help-sub', text: '카드를 누르면 입력창에 바로 들어가.' })
          ),
          closeBtn
        ),
        ui.el('div', { className: 'help-grid' }, ...cards)
      );

      overlay.appendChild(dialog);
      return closeBtn;
    }

    // 도움말 패널을 연다.
    function open() {
      if (!overlay) return;
      isOpen = true;
      const closeBtn = render();
      overlay.classList.remove('hidden');
      overlay.setAttribute('aria-hidden', 'false');
      if (triggerBtn) triggerBtn.setAttribute('aria-expanded', 'true');
      const focusClose = () => { if (closeBtn && closeBtn.focus) closeBtn.focus(); };
      if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(focusClose);
      else focusClose();
    }

    // 도움말 패널을 닫고 필요하면 트리거 버튼에 포커스를 되돌린다.
    function close(restoreFocus) {
      if (!overlay || !isOpen) return;
      isOpen = false;
      overlay.classList.add('hidden');
      overlay.setAttribute('aria-hidden', 'true');
      if (triggerBtn) {
        triggerBtn.setAttribute('aria-expanded', 'false');
        if (restoreFocus !== false) triggerBtn.focus();
      }
    }

    // 열려 있으면 닫고 닫혀 있으면 연다.
    function toggle() {
      if (isOpen) close(true);
      else open();
    }

    if (overlay) {
      overlay.addEventListener('click', () => close(true));
    }

    return {
      open: open,
      close: close,
      toggle: toggle,
      isOpen: () => isOpen,
      setIssueTerm: (term) => {
        issueTerm = term || '이슈';
        if (isOpen) render();
      }
    };
  }

  const exported = {
    getHelpExamples: getHelpExamples,
    createHelpController: createHelpController
  };

  if (root && typeof root === 'object') root.CEmongChatHelp = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
