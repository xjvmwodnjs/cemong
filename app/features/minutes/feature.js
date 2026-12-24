'use strict';
// 회의 메모를 결정, 할 일, 남은 질문으로 나누는 일은 늘 미뤄진다.
// 상자 ctx.box('items'): { id: 자료id, title, decisions, tasks: [{ title, who, due, added }], questions }

const MEETING_WORDS = ['회의록', '회의 메모', '미팅', '참석자', '안건'];

const MINUTES_SCHEMA = {
  type: 'object',
  required: ['decisions', 'tasks', 'questions'],
  properties: {
    decisions: { type: 'array', items: { type: 'string' } },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string' },
          who: { type: 'string' },
          due: { type: 'string' }
        }
      }
    },
    questions: { type: 'array', items: { type: 'string' } }
  }
};

function isMeetingMemo(feed) {
  if (!feed || feed.kind === 'mail' || feed.kind === 'chat') return false;
  const sample = `${feed.title || ''}\n${String(feed.text || '').slice(0, 300)}`;
  return MEETING_WORDS.some((w) => sample.includes(w));
}

function buildMinutesCard(ctx, item) {
  const sections = [];
  if (item.decisions.length) {
    sections.push(`결정 사항\n${item.decisions.map((d) => `- ${d}`).join('\n')}`);
  }
  if (item.questions.length) {
    sections.push(`남은 질문\n${item.questions.map((q) => `- ${q}`).join('\n')}`);
  }
  const text = sections.join('\n\n') || ctx.speak('정리할 결정 사항과 남은 질문이 없어.|정리할 결정 사항과 남은 질문이 없어요.');

  const items = item.tasks.map((t, idx) => {
    const sub = [t.who, t.due ? ctx.days.label(t.due) : ''].filter(Boolean).join(' · ');
    if (t.added) {
      return { text: t.title, sub, tone: 'good' };
    }
    return {
      text: t.title,
      sub,
      buttons: [{ id: 'add', label: '할 일에 넣기', value: `${item.id}:${idx}` }]
    };
  });

  const copy = [
    `[${item.title}]`,
    '',
    '1. 결정 사항',
    ...(item.decisions.length ? item.decisions.map((d) => `- ${d}`) : ['- 없음']),
    '',
    '2. 할 일',
    ...(item.tasks.length ? item.tasks.map((t) => {
      const meta = [t.who, t.due].filter(Boolean).join(', ');
      return `- ${t.title}${meta ? ` (${meta})` : ''}`;
    }) : ['- 없음']),
    '',
    '3. 남은 질문',
    ...(item.questions.length ? item.questions.map((q) => `- ${q}`) : ['- 없음'])
  ].join('\n');

  return {
    title: String(item.title || '회의록').slice(0, 40),
    text,
    items,
    copy
  };
}

module.exports = {
  id: 'minutes', label: '회의록 정리', on: true, needs: ['feed', 'todo'],
  about: '회의 메모를 먹이면 결정된 것, 할 일, 남은 질문으로 정리해 줘.',
  rules: [
    {
      id: 'offer', when: { event: 'feed_added' },
      async run(ctx, payload) {
        const feed = payload && payload.feed;
        if (!isMeetingMemo(feed)) return null;
        const text = ctx.speak('"{title}" 회의 메모 같아. 정리해 줄까?|"{title}" 회의 메모 같아요. 정리해 드릴까요?', { title: feed.title || '회의 메모' });
        const buttons = [{ id: 'tidy', label: ctx.speak('정리해 줘|정리해 주세요'), value: feed.id }];
        return {
          text,
          buttons,
          card: {
            title: String(feed.title || '회의록 정리').slice(0, 40),
            text,
            buttons
          }
        };
      }
    }
  ],
  actions: {
    async tidy(ctx, value) {
      const feed = ctx.feeds.get(value);
      if (!feed) return { text: ctx.speak('그 자료를 찾을 수 없어.|그 자료를 찾을 수 없어요.') };

      const ask = [
        `오늘은 ${ctx.days.today()}이다.`,
        '아래 회의 메모에서 결정 사항(decisions), 할 일(tasks), 남은 질문(questions)을 나누어 정리해 줘.',
        'tasks의 각 항목은 title(할 일), who(담당자, 없으면 빈 글), due(기한 YYYY-MM-DD, 메모에 없으면 빈 글)로 적는다.',
        '메모에 없는 내용은 지어내지 않는다.'
      ].join('\n');

      const res = await ctx.ai.json({
        ask,
        materials: [{ title: String(feed.title || '회의 메모'), text: String(feed.text || '').slice(0, 12000) }],
        schema: MINUTES_SCHEMA,
        tone: 'work'
      });
      if (!res.ok) {
        return { text: res.error || ctx.speak('정리를 못 했어.|정리를 못 했어요.') };
      }

      const decisions = (res.value.decisions || []).map((s) => String(s || '').trim()).filter(Boolean);
      const tasks = (res.value.tasks || [])
        .map((t) => ({
          title: String((t && t.title) || '').trim(),
          who: String((t && t.who) || '').trim(),
          due: ctx.days.key(t && t.due) || '',
          added: false
        }))
        .filter((t) => t.title);
      const questions = (res.value.questions || []).map((s) => String(s || '').trim()).filter(Boolean);

      const saved = ctx.box('items').put({
        id: feed.id,
        title: String(feed.title || '회의록'),
        decisions,
        tasks,
        questions
      });
      return {
        text: ctx.speak('회의록을 정리했어.|회의록을 정리했어요.'),
        card: buildMinutesCard(ctx, saved)
      };
    },
    async add(ctx, value) {
      const str = String(value || '');
      const cut = str.lastIndexOf(':');
      const feedId = cut >= 0 ? str.slice(0, cut) : '';
      const idx = cut >= 0 ? Number(str.slice(cut + 1)) : -1;
      const box = ctx.box('items');
      const item = box.get(feedId);
      if (!item || !Number.isInteger(idx) || idx < 0 || idx >= item.tasks.length) {
        return { text: ctx.speak('그 할 일 항목을 찾을 수 없어.|그 할 일 항목을 찾을 수 없어요.') };
      }
      const task = item.tasks[idx];
      if (task.added) {
        return {
          text: ctx.speak('이미 할 일에 넣어 뒀어.|이미 할 일에 넣어 뒀어요.'),
          card: buildMinutesCard(ctx, item)
        };
      }
      ctx.todos.add({
        title: task.title,
        due: task.due ? new Date(`${task.due}T09:00:00`).toISOString() : null,
        note: task.who ? `담당: ${task.who}` : '',
        feedId: item.id
      });
      const tasks = item.tasks.map((t, i) => (i === idx ? { ...t, added: true } : t));
      const updated = box.put({ id: item.id, tasks });
      return {
        text: ctx.speak('할 일에 넣었어: {title}|할 일에 넣었어요: {title}', { title: task.title }),
        card: buildMinutesCard(ctx, updated)
      };
    }
  }
};
