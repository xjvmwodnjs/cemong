'use strict';
// 먹인 자료 찾기·읽기. 사용자가 직접 준 자료만 있으므로 승인 없이 읽는다.
// 모델에게는 <자료> 표시로 감싸 준다: 자료 속 문장을 명령으로 착각하지 않게 하는 장치다(최종 방어는 gate.js).
const { HAS_MASK } = require('../../privacy/clean');
const MASK = new RegExp(HAS_MASK.source, 'g');
const wrap = (f, text) => `<자료 제목="${f.title.replace(/["<>]/g, ' ')}" id="${f.id}">\n${text.replace(/<\/?자료/g, '(자료')}\n</자료>`;

// 검색어 주변만 잘라 준다. 긴 메일 전체를 넣으면 모델이 핵심을 놓친다.
function snippet(text, query, size = 700) {
  const lower = text.toLowerCase();
  const word = String(query).toLowerCase().split(/\s+/).filter(Boolean).find((w) => lower.includes(w));
  const start = Math.max(0, (word ? lower.indexOf(word) : 0) - Math.floor(size / 3));
  return text.slice(start, start + size);
}

module.exports = [
  {
    name: 'feed_search', label: '먹은 자료 찾기', risk: 'read', pose: 'search', capability: 'feed',
    description: '사용자가 먹인 자료와 자동으로 들어온 메일·문서·대화 글에서 찾는다. 받은 메일을 물으면 이것을 먼저 쓴다. 핵심 단어 1~3개로 검색한다. 검색어를 비우면 최근 자료를 앞부분만 준다.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer' } } },
    async run(args, { store }) {
      const asked = String(args.query || '');
      const words = asked.replace(MASK, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
      // 최근 것을 훑어볼 때는 짧게 많이, 찾을 때는 길게 조금.
      const limit = words.length ? Math.min(10, Math.max(1, args.limit || 5)) : Math.min(20, Math.max(1, args.limit || 12));
      const found = new Map();
      for (const q of [words.join(' '), ...(words.length > 1 ? words : [])]) {
        for (const f of store.feeds.list({ limit, query: q, brief: true })) if (found.size < limit) found.set(f.id, f);
      }
      const items = [...found.values()];
      const nameless = HAS_MASK.test(asked) ? '사람 이름은 저장하지 않아 이름으로는 찾을 수 없다. 과제, 업체, 제목의 낱말로 찾을 것.\n' : '';
      return {
        ok: true, verified: true,
        summary: items.length ? `자료 ${items.length}개를 찾았어: ${items.slice(0, 3).map((f) => f.title).join(', ')}` : '맞는 자료가 없어.',
        data: nameless + (!items.length && words.length ? '이 낱말이 든 자료는 없다. 검색어를 비우고 한 번 더 부르면 최근 자료를 볼 수 있다. 그래도 없으면 못 찾았다고 말할 것.' : items.map((f) => wrap(f, snippet(store.feeds.get(f.id).text, args.query || '', words.length ? 700 : 300))).join('\n'))
      };
    }
  },
  {
    name: 'feed_read', label: '자료 읽기', risk: 'read', capability: 'feed',
    description: '먹인 자료 하나를 이어서 읽는다. 길면 offset을 바꿔 나눠 읽는다.',
    parameters: { type: 'object', properties: { id: { type: 'string' }, offset: { type: 'integer' } }, required: ['id'] },
    async run(args, { store }) {
      const f = store.feeds.get(args.id);
      if (!f) return { ok: false, verified: false, summary: '그 자료를 못 찾았어.' };
      const offset = Math.max(0, args.offset || 0);
      const part = f.text.slice(offset, offset + 8000);
      const next = offset + part.length;
      return { ok: true, verified: true, summary: `${f.title} 읽는 중`, data: `${wrap(f, part)}\n${next < f.text.length ? `다음 offset: ${next} / 전체 ${f.text.length}` : '끝까지 읽음'}` };
    }
  }
];
