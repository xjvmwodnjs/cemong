/* 대화창 도움말("?") 패널: 누르면 입력창에 들어가는 예시 말. 하는 일이 다른 묶음으로 나눈다. */
(function (root) {
  'use strict';
  const seek = (typeof require === 'function' && require('../shared/seek')) || root.CEmongSeek;
  const MOST = 6;

  // instant: AI 없이 바로 답하는 말. 이 표시와 실제가 다르면 tests/instant.test.js가 알려 준다.
  // peers: 동료 기능을 켠 사람에게만 보이는 예시. folder, web, papers: 폴더 맡기기, 웹 대신 보기, 문서 만들기가 꺼져 있으면(false) 뺀다
  function getHelpGroups(issueTerm, screen, peers, folder, web, papers) {
    const issue = issueTerm || '이슈';
    const groups = [
      { title: '바로 답해 줘', instant: true, items: [
        { title: '오늘 할 일 보기', prompt: '오늘 할 일 보여줘' },
        { title: '할 일 추가', prompt: '내일까지 고객A 로그 회신 할 일로 추가해줘' },
        { title: '집중 시간', prompt: '25분 집중 시작' },
        { title: '되돌리기', prompt: '방금 거 되돌려 줘' },
        { title: '다른 나라 시각', prompt: '미국 서부 지금 몇 시야?' },
        { title: '근무일 세기', prompt: '근무일로 5일 뒤 며칠이야?' }
      ] },
      { title: '웹에서 대신 찾아 줘', web: true, desc: '주소를 한 번 말해 주면 창을 띄우지 않고 뒤에서 다녀와. 다음부터는 이름만 말해도 돼.', items: [
        { title: '사이트에서 찾기', prompt: '(사이트 주소) 열어서 새 공지 있는지 봐 줘' },
        { title: '보고 있는 페이지 정리', prompt: '지금 브라우저에서 보고 있는 페이지 3줄로 정리해 줘' },
        { title: '로그인 기억해 두기', prompt: '포털 로그인 기억해 줘' },
        { title: '기억한 로그인 보기', prompt: '저장한 로그인 보여 줘' }
      ] },
      { title: '설치된 프로그램에서 대신 해 줘', screen: true, desc: '웹도 사내 연결도 안 되는 프로그램에서. 보내기, 결재, 삭제는 내가 누르지 않고 어디인지만 알려줘.', items: [
        { title: '열고 적기', prompt: '메모장 열고 "회의 메모" 적어 줘' },
        { title: '여러 창 오가기', prompt: '엑셀 표에서 고객A 줄을 찾아서 신청 화면에 옮겨 적어 줘' },
        { title: '순서 외워 두기', prompt: '방금 한 거 "주간 신청"으로 외워 줘' },
        { title: '외운 일 보기', prompt: '외운 일 보여 줘' }
      ] },
      { title: '읽고 써 줘', desc: '끌어다 놓거나 Ctrl+V로 붙여넣어. 워드·엑셀·파워포인트·한글·PDF, 메일, 사진과 스캔, 압축 파일까지 웬만한 형식은 다 읽어.', items: [
        { title: '3줄 요약', prompt: '방금 먹인 자료 핵심만 3줄로 요약해 줘' },
        { title: '답장 초안', prompt: '고객A 문의에 보낼 답장 초안 써줘' },
        { title: '그림 속 표 옮기기', prompt: '방금 먹인 그림 속 표를 글로 옮겨 줘' },
        { title: '자료끼리 비교', prompt: '방금 먹인 자료들에서 서로 다른 점만 표로 정리해 줘' },
        { title: '영어로 옮기기', prompt: '다음 문장을 자연스러운 영어로 옮겨줘: ' },
        { title: '팀 공유 ' + issue, prompt: '방금 먹인 자료로 팀 공유 ' + issue + ' 초안 만들어줘' },
        { title: '동료에게 묻기', peers: true, prompt: '공정 담당한테 알파 수율 물어봐 줘' }
      ] },
      { title: '문서 만들어 줘', papers: true, desc: '오피스 창을 띄우지 않고 뒤에서 써. 쓰는 동안에도 입력칸 위의 "보기"로 들여다볼 수 있어.', items: [
        { title: '보고서', prompt: '이번 주에 남긴 과제 기록으로 주간 보고서를 워드로 만들어 줘' },
        { title: '엑셀 표', prompt: '방금 먹인 자료의 숫자를 엑셀 표로 정리해서 저장해 줘' },
        { title: '발표 자료', prompt: '방금 먹인 자료로 발표 자료 5쪽을 파워포인트로 만들어 줘' },
        { title: '있던 문서 고치기', prompt: '방금 먹인 문서에서 (이 말)을 (이 말)로 바꿔서 저장해 줘' }
      ] },
      { title: '폴더 맡길게', folder: true, desc: '입력칸 옆 +에서 고른 폴더나 설정의 "내 PC 폴더"에서 허락한 폴더에서 일해.', items: [
        { title: '스크립트 만들기', prompt: '이 폴더의 로그에서 실패한 줄만 모으는 파이썬 스크립트 만들고 돌려 줘' },
        { title: '고치고 시험하기', prompt: '시험 돌려 보고 실패한 것 고쳐 줘' }
      ] },
      { title: '말로 설정 바꾸기', desc: '설정 화면에 있는 것은 거의 다 말로도 바꿀 수 있어. 바꾸기 전에 보여 줄게.', items: [
        { title: '덜 물어보기', prompt: '앞으로 중요한 일만 나한테 물어보게 바꿔 줘' },
        { title: '폴더 허락하기', prompt: '(폴더 위치) 폴더는 하위 폴더까지 읽기만 하게 허락할게' },
        { title: '설정 묻기', prompt: '지금 어떤 것들을 허락해 뒀는지 알려 줘' }
      ] },
      { title: '쉬어 가자', instant: true, items: [
        { title: '마음 엽서', prompt: '고마워 엽서 만들어 줘' },
        { title: '옷장', prompt: '옷장 열어 줘' },
        { title: '점심 고르기', prompt: '점심 뭐 먹지?' },
        { title: '1분 쉬기', prompt: '같이 쉬자' },
        { title: '재주 부리기', prompt: '춤춰 줘' },
        { title: '꽃 키우기', prompt: '우리 얼마나 자랐어?' }
      ] }
    ];
    if (peers !== true) for (const g of groups) g.items = g.items.filter((i) => !i.peers);
    return groups.filter((g) => (screen !== false || !g.screen) && (folder !== false || !g.folder) && (web !== false || !g.web) && (papers !== false || !g.papers));
  }

  // 도움말 다이얼로그 열기/닫기와 카드 렌더링을 관리한다.
  function createHelpController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const overlay = opts.overlay;
    const triggerBtn = opts.triggerBtn;
    let issueTerm = '이슈'; let screen = true; let peers = false; let folder = true; let web = true; let papers = true;
    // 회사에서 붙인 기능이 앞에, 틀의 비서 기능이 뒤에 온다(chat-own.js).
    const groupsNow = () => { const own = opts.ownGroups ? opts.ownGroups() : []; return own.filter((g) => g.title === '우리 팀 기능').concat(opts.forms ? opts.forms.groups() : [], getHelpGroups(issueTerm, screen, peers, folder, web, papers), own.filter((g) => g.title !== '우리 팀 기능')); };
    let isOpen = false;
    let word = ''; const wide = new Set(); // 찾는 말, 펼친 묶음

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

      const card = (item) => { const node = face(item); return item.drop ? ui.el('div', { className: 'help-own' }, node, ui.el('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '빼기: ' + item.prompt, title: '빼기', onClick: () => item.drop() }, ui.icon('close', 12))) : node; };
      const face = (item) => ui.el('button', {
        type: 'button',
        className: 'help-card',
        onClick: () => {
          close(false);
          if (opts.onPick) opts.onPick(item.prompt);
        }
      },
        item.from || item.title ? ui.el('span', { className: 'help-card-title', text: item.from || item.title }) : null,
        ui.el('span', { className: 'help-card-prompt', text: item.prompt })
      );
      // 묶음이 길면 앞의 몇 개만 보이고 눌러서 편다. 회사 기능이 수십 개로 늘어도 한눈에 훑을 수 있다.
      const body = ui.el('div', { className: 'help-body' });
      const group = (g) => {
        const items = g.items.filter((i) => seek.hits([g.title, i.from, i.title, i.prompt], word));
        if (!items.length && (word || !g.foot)) return null;
        const all = word || wide.has(g.title) || items.length <= MOST + 1;
        return ui.el('section', { className: 'help-group' },
          ui.el('h3', { className: 'help-group-title', text: g.title }),
          g.desc && !word ? ui.el('p', { className: 'help-sub', text: g.desc }) : null,
          !items.length ? null : ui.el('div', { className: 'help-grid' }, ...(all ? items : items.slice(0, MOST)).map(card)),
          all ? null : ui.el('button', { type: 'button', className: 'link-btn help-more', text: (items.length - MOST) + '개 더 보기', onClick: () => { wide.add(g.title); fill(); } }),
          g.foot && !word ? g.foot() : null);
      };
      const fill = () => {
        const groups = groupsNow().map(group).filter(Boolean);
        ui.clear(body);
        for (const node of groups.length ? groups : [ui.el('p', { className: 'sub-empty', text: '"' + word + '"에 맞는 예시가 없어. 그냥 말로 물어봐도 돼.' })]) body.appendChild(node);
      };
      fill();
      const find = ui.el('input', { type: 'text', className: 'input help-find', placeholder: '하고 싶은 일로 찾기', 'aria-label': '할 수 있는 일 찾기', autocomplete: 'off', maxlength: '40', value: word, onInput: () => { word = find.value.trim(); fill(); } });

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
            ui.el('p', { className: 'help-sub', text: '누르면 입력창에 들어가. 고쳐서 보내도 돼.' }),
            opts.onTour ? ui.el('button', { type: 'button', className: 'link-btn help-tour', text: '어디에 무엇이 있는지 둘러보기', onClick: () => opts.onTour() }) : null
          ),
          closeBtn
        ),
        find, body
      );

      overlay.appendChild(dialog);
      return closeBtn;
    }

    // 도움말 패널을 연다.
    function open() {
      if (!overlay) return;
      isOpen = true; word = ''; wide.clear();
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
      redraw: () => { if (isOpen) { const at = overlay.querySelector('.help-body'); const top = at ? at.scrollTop : 0; render(); const now = overlay.querySelector('.help-body'); if (now) now.scrollTop = top; } },
      prompts: () => groupsNow().flatMap((g) => g.items.map((i) => i.prompt)),
      examples: () => groupsNow().flatMap((g) => g.items),
      set: (next) => {
        issueTerm = next.issueTerm || '이슈'; screen = next.screen !== false; peers = next.peers === true; folder = next.folder !== false; web = next.web !== false; papers = next.papers !== false;
        if (isOpen) render();
      }
    };
  }

  const exported = {
    getHelpGroups: getHelpGroups,
    createHelpController: createHelpController
  };

  if (root && typeof root === 'object') root.CEmongChatHelp = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
