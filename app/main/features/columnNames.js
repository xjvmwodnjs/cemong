'use strict';
const { words, columnKey } = require('../site');

const labels = {
  title: '제목', name: '이름', status: '상태', state: '상태', due: '기한', duedate: '기한',
  date: '날짜', createdat: '만든 때', updatedat: '바뀐 때', owner: '담당', assignee: '담당',
  customer: '고객', project: '과제', type: '종류', kind: '종류', category: '분류', priority: '우선순위',
  severity: '중요도', count: '수', total: '합계', amount: '금액', progress: '진행', summary: '요약',
  description: '설명', result: '결과', place: '장소', location: '장소', start: '시작', end: '끝',
  version: '버전', note: '메모', memo: '메모', id: '번호'
};
function columnLabel(key, overrides = words().columns) {
  const normalized = columnKey(key);
  return overrides.get(normalized) ?? (Object.hasOwn(labels, normalized) ? labels[normalized] : key);
}
module.exports = { columnLabel };
