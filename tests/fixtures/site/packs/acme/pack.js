'use strict';
// 사내 업무 묶음의 고정 견본. 고치지 않는다.
module.exports = {
  id: 'acme', label: '점검 업무', description: '점검 순서를 도와줘.', version: '1.0.0', prompt: '점검은 표, 사진, 확인 순서로 한다.',
  starters: [{ label: '점검 순서 알려줘', text: '점검 순서를 알려줘.' }], terms: { customer: '의뢰처' }, categories: ['점검'], jobs: [{ id: 'morning', at: '09:30', text: '점검표 볼까?' }],
  tools: [{ name: 'acme_order', label: '점검 순서', risk: 'read', capability: 'feed', description: '점검 순서를 읽는다.', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true, verified: true, summary: '표, 사진, 확인' }) }]
};
