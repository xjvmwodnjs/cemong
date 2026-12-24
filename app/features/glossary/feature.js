'use strict';
// 줄임말과 사내 용어를 매번 다시 설명하거나 물어보게 된다.
// 상자 ctx.box('terms'): { id: 소문자 용어, term, meaning }

// 용어가 글 안에 나오는지. 영문 용어는 낱말 경계를 지킨다("STRONG"에서 "STR"을 찾지 않고, "STR은"은 찾는다).
function appearsIn(text, term) {
  if (!term) return false;
  if (/[A-Za-z]/.test(term)) {
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Za-z0-9])${esc}([^A-Za-z0-9]|$)`, 'i').test(text);
  }
  return text.toLowerCase().includes(term.toLowerCase());
}

module.exports = {
  id: 'glossary', label: '사내 용어 사전', on: true, needs: [],
  about: '사내 줄임말을 알려주면 기억해 뒀다가 뜻을 알려줘.',
  tools: [
    {
      name: 'term_save', label: '용어 적기', risk: 'personal', confirmAfterReading: true,
      description: '사내 용어나 줄임말의 뜻을 적어 둔다("STR은 샘플 요청서야, 기억해 둬"). 용어의 뜻이면 memory_save 대신 이것을 쓴다.',
      parameters: { type: 'object', required: ['term','meaning'], properties: { term: { type: 'string' }, meaning: { type: 'string', description: '200자 안쪽 뜻' } } },
      async run(args, ctx) {
        // 상자 terms에 적는다. 이미 있으면 뜻을 바꾸고, 예전 뜻이 다르면 summary에 무엇에서 무엇으로 바꿨는지 적는다.
        const no = (text) => ({ ok: false, verified: false, summary: text });
        const term = String(args.term || '').trim().slice(0, 40);
        const meaning = String(args.meaning || '').trim().slice(0, 200);
        if (!term || !meaning) return no('용어와 뜻을 함께 넣어 다시 불러 줘.');
        const box = ctx.box('terms');
        const old = box.get(term.toLowerCase());
        box.put({ id: term.toLowerCase(), term, meaning });
        const saved = box.get(term.toLowerCase());
        const summary = old && old.meaning !== meaning
          ? `"${term}"의 뜻을 "${old.meaning}"에서 "${meaning}"(으)로 바꿨어.`
          : `"${term}"은(는) "${meaning}"이야. 적어 뒀어.`;
        return { ok: true, verified: Boolean(saved && saved.meaning === meaning), summary, data: { term, meaning } };
      }
    },
    {
      name: 'term_find', label: '용어 찾기', risk: 'read',
      description: '모르는 줄임말이나 사내 용어가 나오면 뜻을 찾는다. text에 문장을 통째로 넣으면 그 안의 아는 용어를 모두 찾아 준다.',
      parameters: { type: 'object', required: ['text'], properties: { text: { type: 'string', description: '용어 하나 또는 문장' } } },
      async run(args, ctx) {
        // 적어 둔 용어 가운데 text에 들어 있는 것을 모두 돌려준다(긴 용어부터). 없으면 팀 지식에서 text로 찾아본 것을 세 건까지. 그래도 없으면 ok: true와 "적어 둔 뜻이 없어. 사용자에게 물어볼 것".
        const text = String(args.text || '');
        const hits = ctx.box('terms').list()
          .filter((x) => appearsIn(text, x.term))
          .sort((a, b) => b.term.length - a.term.length);
        if (hits.length) {
          return {
            ok: true, verified: true,
            summary: hits.map((x) => `${x.term}: ${x.meaning}`).join(' | '),
            data: hits.map((x) => ({ term: x.term, meaning: x.meaning }))
          };
        }
        const known = (await ctx.team.knowledge(text) || []).slice(0, 3);
        if (known.length) {
          return {
            ok: true, verified: true,
            summary: `적어 둔 용어는 없지만 팀 지식에 있어: ${known.map((k) => `${k.title} — ${String(k.body || '').slice(0, 120)}`).join(' | ')}`,
            data: known.map((k) => ({ title: k.title, body: String(k.body || '').slice(0, 300) }))
          };
        }
        return { ok: true, verified: true, summary: `"${text.slice(0, 40)}"은(는) 적어 둔 뜻이 없어. 사용자에게 물어볼 것.`, data: [] };
      }
    }
  ]
};
