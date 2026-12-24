'use strict';
const when = (f) => new Date(f.meta?.date || f.createdAt).getTime();
const english = (text) => { const s = String(text).slice(0, 500); const en = (s.match(/[a-z]/gi) || []).length; const ko = (s.match(/[가-힣]/g) || []).length; return en > ko; };
module.exports = {
  id: 'daily-phrase', label: '오늘의 영어 표현', on: false, needs: ['feed'],
  about: '받은 영문 메일에서 쓸 만한 표현을 하루 하나 알려줘.',
  rules: [{
    id: 'pick', when: { at: '13:10', days: 'weekday' }, ai: true,
    async run(ctx) {
      const now = ctx.now().getTime();
      const mails = ctx.feeds.list({ limit: 200 }).filter((f) => f.kind === 'mail' && now - when(f) <= 3 * 86400000 && english(f.text)).sort((a, b) => when(b) - when(a)).slice(0, 3);
      if (!mails.length) return null;
      const said = ctx.box('said');
      const known = said.list().map((x) => x.id).slice(-30);
      const r = await ctx.ai.json({
        ask: `자료의 메일에 그대로 나온 업무 영어 표현을 하나 골라 뜻과 예문을 적어 줘. 고객 이름, 숫자, 회사 이름이 든 문장은 예문에 넣지 않는다.${known.length ? ` 이미 알려준 표현은 뺀다: ${known.join(', ')}` : ''}`,
        materials: mails.map((m) => ({ title: m.title, text: String(m.text).slice(0, 3000) })),
        schema: { type: 'object', required: ['phrase', 'meaning', 'example'], properties: { phrase: { type: 'string' }, meaning: { type: 'string' }, example: { type: 'string' } } } });
      if (!r.ok) return null;
      const { phrase, meaning, example } = r.value;
      const id = phrase.trim().toLowerCase();
      if (!id || said.get(id) || !mails.some((m) => String(m.text).toLowerCase().includes(id))) return null;
      said.put({ id });
      return { text: phrase, card: { title: '오늘의 영어 표현', text: `${phrase}\n${meaning}`, items: [example], copy: example } };
    }
  }]
};
