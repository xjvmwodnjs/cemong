'use strict';

// needs: 그것이 하나라도 있어야 보여 줄 말(feed 먹인 자료, todo 남은 할 일)
const starters = [
  { text: '오늘 마감인 할 일부터 정리해 줘', needs: 'todo' },
  { text: '방금 먹인 자료 핵심만 3줄로 요약해 줘', needs: 'feed' },
  { text: '고객A 문의에 보낼 답변 초안 같이 써볼래?' },
  { text: '이번 주 팀에 공유할 만한 이슈를 골라줘', needs: 'feed' }
];

module.exports = {
  id: 'ce',
  label: 'CE 업무',
  description: '고객 문의에 답하고 팀에 공유할 이슈를 정리하도록 도와줘.',
  // 분리 전 지시문과 같은 자리에 CE 문구를 끼워 넣는다.
  legacyPersona: {
    desktop: 'CE(Customer Engineer)의 바탕화면',
    documents: '메일, 보고서, 고객 답변',
    facts: '날짜, 수치, 고객 이름'
  },
  tools: require('./team-tools'),
  starters: starters.map((s) => ({ label: s.text, ...s })),
  terms: { customer: '고객', issue: '이슈' },
  categories: ['기술문의', '일정', '품질', '요청', '기타']
};
