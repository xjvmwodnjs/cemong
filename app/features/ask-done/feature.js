'use strict';
module.exports = {
  id: 'ask-done', label: '보낸 답으로 요청 닫기', on: true, needs: ['team', 'feed'], about: '내가 보낸 메일이 과제의 열린 요청에 대한 답 같으면 그 요청을 닫을지 물어봐 줘.',
  rules: [{ id: 'sent', when: { event: 'feed_added' }, run(ctx, { feed }) {
    if (feed.kind !== 'mail' || feed.meta?.mine !== true) return null;
    const told = ctx.box('told');
    const mine = new Set(ctx.ledger.projects({ follow: true }).map((p) => p.id));
    const mail = `${feed.title}\n${feed.text}`.toLowerCase();
    const r = ctx.ledger.records({ kind: 'ask', status: 'open', limit: 200 }).find((x) => { const words = x.title.toLowerCase().split(/\s+/).filter((w) => w.length >= 2); return mine.has(x.project) && words.length >= 2 && words.every((w) => mail.includes(w)) && !told.get(x.id); });
    if (!r) return null;
    told.put({ id: r.id, feedId: feed.id });
    return { text: ctx.speak('답 보냈네! "{t}" 요청은 끝난 걸로 할까?|답 보내셨네요! "{t}" 요청은 끝난 걸로 할까요?', { t: r.title }), buttons: [{ id: 'close', label: '끝났어', value: r.id }, { id: 'dismiss', label: '아직이야' }] };
  } }],
  actions: { async close(ctx, value) { const r = await ctx.use('project_update', { record: value, status: 'done' }); return { text: r.ok ? ctx.speak('닫아 뒀어!|닫아 뒀어요!') : r.summary }; } }
};
