'use strict';
const recent = (box) => box.list().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
const gone = (ctx) => ({ text: ctx.speak('그 답은 이제 없어.|그 답은 이제 없어요.') });
function listCard(ctx) {
  const all = recent(ctx.box('replies'));
  return all.length ? { title: '자주 쓰는 답', items: all.map((r) => ({ text: r.title, sub: r.words.join(', '), buttons: [{ id: 'show', label: '보기', value: r.id }, { id: 'remove', label: '지우기', value: r.id }] })) } : null;
}
module.exports = {
  id: 'replies', label: '자주 쓰는 답', on: true, needs: ['feed'],
  about: '자주 쓰는 답을 저장해 두면 비슷한 메일이 왔을 때 꺼내 줘.',
  tools: [{
    name: 'reply_save', label: '자주 쓰는 답 저장', risk: 'personal', confirmAfterReading: true,
    description: '다음에도 쓸 답장을 저장한다("이 답장 저장해 두고 비슷한 거 오면 꺼내 줘"). words에는 그런 메일에 들어 있을 낱말을 적는다.',
    parameters: { type: 'object', required: ['title', 'text', 'words'], properties: { title: { type: 'string', description: '짧은 이름. 예: 샘플 일정 안내' }, text: { type: 'string', description: '저장할 답장 글 전체' }, words: { type: 'array', items: { type: 'string' }, description: '이런 메일을 알아볼 낱말 2~5개. 예: 샘플, 입고일' } } },
    async run(args, ctx) {
      const words = [...new Set(args.words.map((w) => w.trim()).filter((w) => w.length >= 2))].slice(0, 5);
      if (words.length < 2) return { ok: false, verified: false, summary: '이런 메일을 알아볼 두 글자 이상 낱말을 두 개 넘게 알려줘.' };
      const box = ctx.box('replies');
      const title = args.title.trim();
      const old = box.list().find((r) => r.title === title);
      if (!old && box.list().length >= 30) return { ok: false, verified: false, summary: '30개가 다 찼어. 안 쓰는 것을 지우고 다시 하자.' };
      const made = box.put({ ...(old ? { id: old.id } : {}), title, text: args.text, words });
      const saved = box.get(made.id);
      const ok = saved?.text === args.text;
      return { ok, verified: ok, summary: ok ? `"${title}" 답을 저장했어.` : '저장하지 못했어.' };
    }
  }, {
    name: 'reply_find', label: '자주 쓰는 답 찾기', risk: 'read',
    description: '저장해 둔 답장을 찾는다("지난번 샘플 일정 답장 어떻게 썼지?").',
    parameters: { type: 'object', properties: { query: { type: 'string', description: '제목이나 글의 낱말. 비우면 전부' } } },
    async run(args, ctx) {
      const q = (args.query || '').trim().toLowerCase();
      const found = recent(ctx.box('replies')).filter((r) => [r.title, r.text, ...r.words].some((x) => x.toLowerCase().includes(q))).slice(0, 3);
      return { ok: true, verified: true, summary: found.length ? `저장한 답 ${found.length}개를 찾았어.` : '저장한 답이 없어.', data: found.map((r) => ({ 제목: r.title, 글: r.text })) };
    }
  }],
  rules: [{
    id: 'arrived', when: { event: 'feed_added' },
    async run(ctx, { feed }) {
      if (feed.kind !== 'mail') return null;
      const body = `${feed.title}\n${String(feed.text).slice(0, 1000)}`.toLowerCase();
      const [best] = ctx.box('replies').list().map((r) => ({ r, n: r.words.filter((w) => body.includes(w.toLowerCase())).length })).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n);
      if (!best) return null;
      const { title, text } = best.r;
      const preview = text.length > 1000 ? `${text.slice(0, 1000)}\n… 모두 ${text.length}자(복사하면 전체)` : text;
      return { text: ctx.speak('저장해 둔 "{t}" 답을 쓸 수 있을 것 같아.|저장해 둔 "{t}" 답을 쓸 수 있을 것 같아요.', { t: best.r.title }),
        card: { title, text: preview, copy: text, note: ctx.speak('고객 이름과 날짜를 확인하고 써 줘.|고객 이름과 날짜를 확인하고 써 주세요.') } };
    }
  }],
  cards: [{ id: 'list', order: 80, build: listCard }],
  actions: {
    async show(ctx, value) { const r = ctx.box('replies').get(value); return r ? { text: '', card: { title: r.title, text: r.text, copy: r.text } } : gone(ctx); },
    async remove(ctx, value) {
      if (!ctx.box('replies').remove(value)) return gone(ctx);
      const card = listCard(ctx);
      return { text: ctx.speak('지웠어.|지웠어요.'), ...(card ? { card } : {}) };
    }
  }
};
