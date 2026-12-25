'use strict';

// 이 폴더를 app/packs 아래에 복사하고, 폴더 이름과 id를 같은 영문 소문자 이름으로 바꿔.
// id만 필수야. 필요한 항목만 남겨도 돼.
module.exports = {
  id: 'example',
  label: '예시 업무',
  description: '설정 화면에서 이 묶음이 어떤 일을 돕는지 짧게 알려줘.',
  version: '1.0.0',
  // 업무 절차와 결과물 형식을 설명해. 앱의 말투와 승인 규칙은 공통 지침에서 관리해.
  prompt: '공유할 문서의 날짜와 담당자는 먹인 자료에서 확인한다.',
  // label은 버튼에 보이고, text는 버튼을 눌렀을 때 대화로 보내.
  starters: [{ label: '자료 핵심을 알려줘', text: '방금 먹인 자료의 핵심을 알려줘.', needs: 'feed' }], // needs: 먹인 자료(feed)나 남은 할 일(todo)이 있어야 보여 줄 말
  // 화면에 보일 이름이야. 저장 필드 이름은 바꾸지 않아.
  terms: { customer: '고객', issue: '이슈' },
  categories: ['요청', '기타'],
  // app/main/agent/tools/_template.js를 참고해. 밖으로 나가는 일은 기존 승인 절차를 거쳐.
  tools: [],
  // 평일 안내를 추가하려면 { id: 'check-in', at: '09:30', text: '오늘 할 일을 확인해 볼까?' } 형식을 써.
  // 스케줄러가 방해 금지, 조용한 시간, 시간당 횟수 제한을 적용해.
  jobs: []
};
