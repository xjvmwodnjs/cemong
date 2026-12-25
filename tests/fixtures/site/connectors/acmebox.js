'use strict';
// 사내 파일 형식 읽기의 고정 견본. 고치지 않는다.
module.exports = {
  id: 'acmebox', label: '점검 기록함', description: '점검 기록을 읽어.', isConfigured: (config) => config?.acmebox?.enabled === true,
  async poll({ feeder, signal }) { signal?.throwIfAborted(); const r = await feeder.addText({ text: '점검 끝', title: '점검', source: 'acmebox', kind: 'text' }); return { added: r.ok && r.feed ? [r.feed] : [], skipped: r.duplicate ? 1 : 0, errors: [] }; }
};
