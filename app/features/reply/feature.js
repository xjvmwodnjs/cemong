'use strict';
// 답장은 쓰기 시작하는 것이 가장 어렵다.
// 상자 ctx.box('done'): { id: 자료id } 답했거나 넘긴 메일

const WINDOW_MS = 72 * 60 * 60 * 1000;
const REPLY_CUES = [
  '?',
  '부탁드립니다',
  '회신',
  '요청드립니다',
  '알려 주세요',
  '알려주세요',
  '확인 바랍니다',
  '확인바랍니다',
  '가능할까요',
  'could you',
  'please',
  'let me know'
];
// 이런 말이 있으면 답을 바라는 메일이 아니다.
const NO_REPLY = /(?:회신|답장|답변|답신)\s*(?:은|는|이|을|를)?\s*(?:필요\s*없|불필요|필요하지\s*않|안\s*하셔도|하지\s*(?:마|않으셔도)|주지\s*않으셔도)|발신\s*전용|no reply (?:is )?(?:needed|required|necessary)|do not reply/;

const DRAFT_ASK = [
  '받은 메일에 보낼 정중한 답장 초안을 작성해 줘.',
  '"내 문체" 자료가 함께 있으면 그 문체와 맺음말을 따른다.',
  '메일에 없는 약속, 날짜, 수치를 답장에 지어내지 말고, 필요한 자리는 [확인 필요]로 비워 둔다.',
  '바로 메일에 붙여 넣을 답장 본문만 쓰고, 앞뒤 설명이나 반말은 넣지 않는다.'
].join('\n');

function mailTime(feed) {
  const raw = (feed.meta && feed.meta.date) || feed.createdAt;
  if (!raw) return { raw: '', ms: NaN };
  return { raw, ms: new Date(raw).getTime() };
}

function needsReply(feed) {
  const sample = `${feed.title || ''}\n${String(feed.text || '').slice(0, 2000)}`.toLowerCase();
  return !NO_REPLY.test(sample) && REPLY_CUES.some((cue) => sample.includes(cue));
}

function buildListCard(ctx) {
  const nowMs = ctx.now().getTime();
  const done = ctx.box('done');
  const feeds = ctx.feeds.list({ limit: 50, brief: true }) || [];

  const picked = feeds
    .filter((f) => {
      if (f.kind !== 'mail') return false;
      if (done.get(f.id)) return false;
      const { ms } = mailTime(f);
      if (!Number.isFinite(ms) || nowMs - ms > WINDOW_MS) return false;
      return needsReply(f);
    })
    .sort((a, b) => mailTime(b).ms - mailTime(a).ms)
    .slice(0, 5);

  if (!picked.length) return null;

  return {
    title: '답장할 메일',
    items: picked.map((f) => {
      const { raw } = mailTime(f);
      const from = f.meta && f.meta.from ? String(f.meta.from) : '';
      const date = raw ? ctx.days.label(raw) : '';
      return {
        text: String(f.title || '제목 없는 메일').slice(0, 80),
        sub: [from, date].filter(Boolean).join(' · '),
        buttons: [
          { id: 'draft', label: '초안', value: f.id },
          { id: 'answered', label: '답했어', value: f.id }
        ]
      };
    })
  };
}

module.exports = {
  id: 'reply', label: '답장 도우미', on: true, needs: ['feed'],
  about: '답장이 필요해 보이는 메일을 모아 주고, 누르면 초안을 써 줘. 보내는 건 네가 직접 해.',
  cards: [
    {
      id: 'list', order: 25,
      build(ctx) {
        return buildListCard(ctx);
      }
    }
  ],
  actions: {
    async draft(ctx, value) {
      const feed = value ? ctx.feeds.get(value) : null;
      if (!feed) {
        return { text: ctx.speak('그 메일은 이제 없어.|그 메일은 이제 없어요.') };
      }
      const from = feed.meta && feed.meta.from ? `보낸 사람: ${feed.meta.from}\n` : '';
      const materials = [
        {
          title: String(feed.title || '메일'),
          text: `${from}${String(feed.text || '').slice(0, 6000)}`
        }
      ];
      const styles = (ctx.memory.list({ kind: 'style' }) || []).slice(0, 5);
      if (styles.length) {
        materials.push({
          title: '내 문체',
          text: styles.map((m) => [m.title, m.text].filter(Boolean).join(': ')).join('\n')
        });
      }
      const res = await ctx.ai.text({
        ask: DRAFT_ASK,
        materials,
        tone: 'polite'
      });
      if (!res.ok || !res.text) {
        return { text: res.error || ctx.speak('초안을 만들지 못했어.|초안을 만들지 못했어요.') };
      }
      return {
        text: '',
        card: {
          title: String(feed.title || '답장 초안').slice(0, 40),
          text: res.text,
          copy: res.text,
          note: ctx.speak('내용을 확인하고 직접 보내 줘.|내용을 확인하고 직접 보내 주세요.'),
          buttons: [{ id: 'answered', label: '답했어', value: feed.id }]
        }
      };
    },
    async answered(ctx, value) {
      const feed = value ? ctx.feeds.get(value) : null;
      if (!feed) {
        return { text: ctx.speak('그 메일은 이제 없어.|그 메일은 이제 없어요.') };
      }
      ctx.box('done').put({ id: feed.id });
      const next = buildListCard(ctx);
      if (next) {
        return {
          text: ctx.speak('답장 완료로 표시했어.|답장 완료로 표시했어요.'),
          card: next
        };
      }
      return { text: ctx.speak('답장할 메일을 다 챙겼어!|답장할 메일을 다 챙기셨어요!') };
    }
  }
};
