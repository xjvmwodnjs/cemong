'use strict';
const PREFIX = /^\s*(?:re|fw|fwd|회신|전달)\s*:\s*/i;
const subject = (title) => { let t = String(title || '').trim(); while (PREFIX.test(t)) t = t.replace(PREFIX, ''); return t.trim(); };
const when = (f) => f.meta?.date || f.createdAt;
const ms = (f) => new Date(when(f)).getTime();
function threads(ctx) {
  const map = new Map();
  for (const f of ctx.feeds.list({ limit: 200, brief: true })) {
    if (f.kind !== 'mail') continue;
    const key = subject(f.title);
    if (!map.has(key)) map.set(key, { title: key, mails: [] });
    map.get(key).mails.push(f);
  }
  return [...map.values()].map((t) => { t.mails.sort((a, b) => ms(a) - ms(b)); t.last = t.mails.at(-1); return t; }).sort((a, b) => ms(b.last) - ms(a.last));
}
const from = (f) => f.meta?.from || '';
module.exports = {
  id: 'threads', label: '메일 타래 정리', on: true, needs: ['feed'],
  about: '제목이 같은 메일을 묶어서 지금 누구 차례인지 알려줘.',
  tools: [{
    name: 'thread_view', label: '메일 타래 보기', risk: 'read',
    description: '주고받은 메일 한 타래를 시간순으로 본다("샘플 일정 메일 어디까지 얘기됐어?", "지금 누가 답할 차례야?"). 메일 하나만 찾을 때는 feed_search를 쓴다.',
    parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string', description: '제목의 낱말이나 보낸 곳(업체, 부서)' } } },
    async run(args, ctx) {
      const q = args.query.trim().toLowerCase();
      const t = threads(ctx).find((x) => x.title.toLowerCase().includes(q) || x.mails.some((m) => from(m).toLowerCase().includes(q)));
      if (!t) return { ok: true, verified: true, summary: '맞는 타래가 없어.' };
      const turn = t.last.meta?.mine ? '상대의 답을 기다리는 중' : '내 차례일 수 있음';
      return { ok: true, verified: true, summary: `"${t.title}" ${t.mails.length}통, 마지막은 ${from(t.last) || '모르는 사람'}. ${turn}.`,
        data: t.mails.slice(-8).map((m) => ({ 때: `${ctx.days.label(when(m))} ${ctx.days.time(when(m))}`, 보낸사람: from(m), 글: ctx.quote(m.title, String(m.text || '').slice(0, 300)) })) };
    }
  }],
  cards: [{
    id: 'mine', order: 28,
    build(ctx) {
      const list = threads(ctx).filter((t) => t.mails.length >= 3 && ctx.now().getTime() - ms(t.last) <= 7 * 86400000 && !t.last.meta?.mine).slice(0, 3);
      return list.length ? { title: '길어진 메일', items: list.map((t) => ({ text: t.title || '제목 없는 메일', sub: `${t.mails.length}통 · 마지막 ${from(t.last)}`, buttons: [{ label: '정리', ask: `"${t.title}" 메일 타래를 정리해서 누가 무엇을 할 차례인지 알려줘.` }] })) } : null;
    }
  }]
};
