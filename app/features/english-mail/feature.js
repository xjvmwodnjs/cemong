'use strict';
// 긴 영어 메일은 급한지 아닌지 알기까지가 오래 걸린다.
// 상자 ctx.box('done'): { id: 자료id, summary, action }

const MIN_BODY_LENGTH = 400;
const MIN_ENGLISH_RATIO = 0.8;

const SUMMARIZE_ASK = [
  '아래 영문 메일을 읽고 우리말로 핵심만 요약해 줘.',
  'summary 배열에 핵심 내용을 최대 3줄까지 적고, action에는 나에게 바라는 행동이 있으면 한 줄로 적고 없으면 빈 글("")로 둔다.',
  '고유한 이름(사람·회사·제품명)과 수치, 날짜는 원문 그대로 둔다.',
  '메일에 없는 내용은 지어내지 않는다.'
].join('\n');

const SUMMARIZE_SCHEMA = {
  type: 'object',
  required: ['summary'],
  properties: {
    summary: {
      type: 'array',
      items: { type: 'string' },
      description: '우리말 핵심 요약(3줄까지)'
    },
    action: {
      type: 'string',
      description: '나에게 바라는 행동 한 줄(없으면 빈 글)'
    }
  }
};

function isLongEnglishMail(feed) {
  if (!feed || feed.kind !== 'mail') return false;
  const body = String(feed.text || '');
  if (body.length < MIN_BODY_LENGTH) return false;
  const eng = (body.match(/[A-Za-z]/g) || []).length;
  const kor = (body.match(/[가-힣ㄱ-ㅎㅏ-ㅣ]/g) || []).length;
  const total = eng + kor;
  return total > 0 && eng / total >= MIN_ENGLISH_RATIO;
}

function buildSummaryCard(title, summary, action) {
  const cleanTitle = String(title || '영문 메일 요약').slice(0, 40);
  const card = {
    title: cleanTitle,
    items: summary.map((line) => ({ text: line })),
    buttons: [
      {
        ask: `"${cleanTitle}" 영문 메일에 영어로 답장 초안을 써 줘.`,
        label: '답장 초안'
      }
    ]
  };
  if (action) card.note = `할 일: ${action}`;
  return card;
}

module.exports = {
  id: 'english-mail', label: '영문 메일 요약', on: true, needs: ['feed'],
  about: '영어로 된 긴 메일이 오면 우리말로 세 줄 요약해 줘.',
  rules: [
    {
      id: 'arrived', when: { event: 'feed_added' },
      async run(ctx, payload) {
        const feed = payload && payload.feed;
        if (!isLongEnglishMail(feed)) return null;
        if (ctx.box('done').get(feed.id)) return null;
        const title = String(feed.title || '영문 메일').slice(0, 40);
        return {
          text: ctx.speak(
            '긴 영어 메일 "{title}"이 왔어. 우리말로 요약해 볼까?|긴 영어 메일 "{title}"이 왔어요. 우리말로 요약해 볼까요?',
            { title }
          ),
          buttons: [{ id: 'summarize', label: ctx.speak('요약해 줘|요약해 주세요'), value: feed.id }]
        };
      }
    }
  ],
  actions: {
    async summarize(ctx, value) {
      const box = ctx.box('done');
      const cached = value ? box.get(value) : null;
      const feed = value ? ctx.feeds.get(value) : null;
      if (cached && Array.isArray(cached.summary) && cached.summary.length) {
        return {
          text: '',
          card: buildSummaryCard(cached.title || (feed && feed.title), cached.summary, cached.action)
        };
      }
      if (!feed) {
        return { text: ctx.speak('그 메일은 이제 없어.|그 메일은 이제 없어요.') };
      }
      const from = feed.meta && feed.meta.from ? `From: ${feed.meta.from}\n` : '';
      const res = await ctx.ai.json({
        ask: SUMMARIZE_ASK,
        materials: [
          {
            title: String(feed.title || 'English Mail'),
            text: `${from}${String(feed.text || '').slice(0, 6000)}`
          }
        ],
        schema: SUMMARIZE_SCHEMA
      });
      if (!res.ok) {
        return { text: res.error || ctx.speak('요약하지 못했어.|요약하지 못했어요.') };
      }
      const summary = (Array.isArray(res.value && res.value.summary) ? res.value.summary : [])
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 3);
      const action = String((res.value && res.value.action) || '').trim();
      if (!summary.length) {
        return { text: ctx.speak('요약할 핵심 내용을 찾지 못했어.|요약할 핵심 내용을 찾지 못했어요.') };
      }
      const title = String(feed.title || '');
      box.put({ id: feed.id, title, summary, action });
      return {
        text: '',
        card: buildSummaryCard(title, summary, action)
      };
    }
  }
};
