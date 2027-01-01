/* 팀 보관함 둘러보기: 제목줄의 "?"와 처음 한 번 묻는 띠. 지금 탭에 안 보이는 곳은 알아서 건너뛴다(shared/tour.js) */
(function (root) {
  'use strict';
  const L = root.CEmongLedger;
  const ui = root.CEmongUI;
  const words = (text) => (L.termText ? L.termText(text) : text);

  const STEPS = () => [
    { at: '#tab-projects', title: '과제', text: '과제마다 있었던 일을 차곡차곡 적어 두는 곳이야. 언제 무엇을 정했는지 여기서 다시 찾아.' },
    { at: '#pj-new', title: '과제 만들기', text: '이름만 적어도 돼. 메일이나 메모에서 그 과제 이야기를 찾아 줄게.' },
    { at: '#pj-page .rec-form', title: '있었던 일 적기', text: '한 줄이면 돼. 종류는 내가 짐작하고, 이름과 연락처는 넣기 전에 빼 줘.' },
    { at: '#pj-split', title: '회의록 나눠 담기', text: '회의록을 통째로 붙여 넣으면 결정과 할 일로 나눠 줘. 넣기 전에 네가 확인해.' },
    { at: '#tab-today', title: '오늘 챙길 것', text: '밀렸거나 곧 닥칠 일만 모아서 보여 줘.' },
    { at: '#tab-issues', title: words('전체 이슈'), text: '팀이 함께 챙기는 일의 목록이야. 지금 상태와 기한을 한눈에 봐.' },
    { at: '#tab-weekly', title: '주간 보고', text: '한 주 동안 쌓인 기록으로 보고 글을 만들어. 복사해서 쓰면 돼.' },
    { at: '#tab-peers', title: '동료', text: '동료의 CE몽에게 물어봐. 자리에 없어도 그 PC가 켜져 있으면, 허락해 둔 자료에서 찾아 줘.' },
    { at: '#tab-org', title: '조직', text: '내 파트에 가입을 요청하는 곳이야. 확인되면 그 조직의 과제가 보여. 조직장에게는 아래 조직의 과제가 한눈에 보여.' },
    { at: '#tab-manage', title: '관리', text: '관리자만 보는 곳이야. 관리자를 더하고, 넘기고, 서버가 잘 도는지 살펴봐.' }
  ];

  const guide = root.CEmongTour.createGuide(root.cemong);
  const tour = root.CEmongTour.createTour({ id: 'team', ui: ui, guide: guide, steps: STEPS });
  const button = document.getElementById('btn-guide');
  button.appendChild(ui.icon('help', 17));
  button.addEventListener('click', () => { document.getElementById('guide-offer').replaceChildren(); tour.start(); });

  // 첫 화면을 다 그린 뒤 team.js가 부른다. 보관함이 아직 없으면 그 안내가 먼저다.
  L.onReady = () => { if (!document.getElementById('pj-cols').classList.contains('hidden') || !document.getElementById('view-peers').hidden) void tour.offer(document.getElementById('guide-offer'), '팀 보관함은 처음이지? 어디에 무엇이 있는지 짚어 줄게.'); };
})(window);
