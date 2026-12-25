'use strict';

module.exports = {
  id: 'general',
  label: '일반 사무',
  description: '자료 요약, 회의 후속 작업, 업무 문서 초안을 도와줘.',
  prompt: '일반 사무를 돕는다. 회의 내용을 정리할 때는 결정한 일과 남은 일을 나눈다. 담당자나 기한은 근거가 있을 때만 적는다.',
  starters: [
    { label: '자료를 3줄로 요약해 줘', text: '방금 먹인 자료의 핵심을 3줄로 요약해 줘.', needs: 'feed' },
    { label: '회의 후속 작업을 정리해 줘', text: '먹인 회의 기록에서 결정 사항과 남은 할 일을 정리해 줘.', needs: 'feed' }
  ],
  terms: { customer: '거래처', issue: '업무 안건' }
};
