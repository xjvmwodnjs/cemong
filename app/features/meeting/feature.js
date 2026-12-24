'use strict';
// 회의 직전에 자료를 뒤지는 시간이 아깝다.
// 상자 ctx.box('told'): { id: 일정id }

const STOP_WORDS = new Set([
  '회의', '미팅', '주간', '월간', '일간', '정기', '보고', '점검', '공유',
  '논의', '검토', '협의', '안건', '준비', '브리핑', '회의실', '담당자', '외부',
  'meeting', 'weekly', 'daily', 'monthly', 'sync', 'review', 'check', 'call'
]);

const TEN_MIN_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function peopleText(people) {
  if (!people) return '';
  return Array.isArray(people) ? people.filter(Boolean).join(', ') : String(people).trim();
}

function extractKeywords(ev) {
  const source = `${ev.title || ''} ${peopleText(ev.people)}`;
  const tokens = source
    .split(/[\s,;/()\[\]·•:<>'"!?]+/)
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+명$/.test(w));
  return [...new Set(tokens)];
}

function matchesAny(keywords, ...fields) {
  if (!keywords.length) return false;
  return fields.some((field) => {
    const s = String(field || '').toLowerCase();
    return Boolean(s) && keywords.some((kw) => s.includes(kw));
  });
}

async function buildPrepCard(ctx, ev) {
  const keywords = extractKeywords(ev);
  const items = [];

  let feeds = [];
  try {
    feeds = ctx.feeds.list({ limit: 50, brief: true }) || [];
  } catch {
    feeds = [];
  }
  for (const f of feeds) {
    if (matchesAny(keywords, f.title, f.meta && f.meta.from)) {
      const date = ctx.days.key((f.meta && f.meta.date) || f.createdAt) || '';
      items.push({
        text: String(f.title || '자료'),
        sub: ['자료', date].filter(Boolean).join(' · ')
      });
    }
  }

  let todos = [];
  try {
    todos = ctx.todos.list({ status: 'open' }) || [];
  } catch {
    todos = [];
  }
  for (const t of todos) {
    if (matchesAny(keywords, t.title, t.customer)) {
      items.push({
        text: t.title,
        sub: ['할 일', t.due ? ctx.days.label(t.due) : ''].filter(Boolean).join(' · ')
      });
    }
  }

  let issues = [];
  try {
    issues = (await ctx.team.issues({})) || [];
  } catch {
    issues = [];
  }
  for (const i of issues) {
    if (i.status !== 'closed' && matchesAny(keywords, i.title, i.customer)) {
      items.push({
        text: i.title,
        sub: ['이슈', i.customer || ''].filter(Boolean).join(' · '),
        tone: i.severity === 'high' ? 'warn' : ''
      });
    }
  }

  const picked = items.slice(0, 8);
  const timeText = ev.end
    ? `${ctx.days.time(ev.start)}~${ctx.days.time(ev.end)}`
    : ctx.days.time(ev.start);
  const people = peopleText(ev.people);
  const summaryLine = [timeText, ev.place, people].filter(Boolean).join(' · ');

  const card = {
    title: String(ev.title || '회의').slice(0, 40),
    text: summaryLine,
    items: picked,
    buttons: [
      {
        ask: `"${ev.title}" 회의 준비를 도와줘. 관련 자료와 확인해야 할 점을 정리해 줘.`,
        label: '물어보기'
      }
    ]
  };
  if (!picked.length) {
    card.note = ctx.speak('관련된 자료나 할 일, 이슈가 없어.|관련된 자료나 할 일, 이슈가 없어요.');
  }
  return card;
}

module.exports = {
  id: 'meeting', label: '미팅 준비', on: true, needs: ['feed'],
  about: '일정이 연결되어 있으면 회의 10분 전에 관련 자료를 모아서 알려줘.',
  tools: [
    {
      name: 'schedule_list', label: '일정 보기', risk: 'read',
      description: '자동으로 가져온 회의·일정을 본다("오늘 일정 뭐 있어?", "내일 오후 비어 있어?"). 일정을 물으면 이것을 먼저 쓴다.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: '첫날 YYYY-MM-DD. 비우면 오늘' },
          to: { type: 'string', description: '마지막 날 YYYY-MM-DD. 비우면 from과 같은 날' }
        }
      },
      async run(args, ctx) {
        const first = ctx.days.key(args.from || ctx.days.today());
        const last = ctx.days.key(args.to || first);
        if (!first || !last || last < first) return { ok: false, verified: false, summary: '날짜는 2026-01-05처럼 적어 다시 불러줘.' };
        const list = (ctx.events({ from: new Date(`${first}T00:00`).toISOString(), to: new Date(`${last}T23:59:59.999`).toISOString() }) || []).slice(0, 50);
        if (!list.length) return { ok: true, verified: true, summary: '그 사이에 가져온 일정이 없어.', data: '일정 연결이 꺼져 있거나 아직 안 가져온 날일 수 있다. 일정이 없다고 단정하지 말고 그렇게 말할 것.' };
        const rows = list.map((e) => ({ 날짜: ctx.days.label(e.start), 시작: ctx.days.time(e.start), 끝: e.end ? ctx.days.time(e.end) : '', 제목: e.title, 장소: e.place || '', 참석자: peopleText(e.people) }));
        return { ok: true, verified: true, summary: `일정 ${rows.length}개를 봤어.`, data: ctx.quote('가져온 일정', JSON.stringify(rows)) };
      }
    }
  ],
  rules: [
    {
      id: 'soon', when: { every: 1 },
      async run(ctx) {
        const nowMs = ctx.now().getTime();
        const told = ctx.box('told');
        const upcoming = (ctx.events({
          from: ctx.now().toISOString(),
          to: new Date(nowMs + TEN_MIN_MS + 60000).toISOString()
        }) || []).find((e) => {
          const diff = new Date(e.start).getTime() - nowMs;
          return diff >= 0 && diff <= TEN_MIN_MS && !told.get(e.id);
        });
        if (!upcoming) return null;

        told.put({ id: upcoming.id });
        const mins = Math.max(0, Math.round((new Date(upcoming.start).getTime() - nowMs) / 60000));
        const placePart = upcoming.place ? ` (${upcoming.place})` : '';
        const text = mins === 0
          ? ctx.speak('지금 "{title}"{place} 시작해.|지금 "{title}"{place} 시작해요.', { title: upcoming.title, place: placePart })
          : ctx.speak('{mins}분 뒤에 "{title}"{place} 있어.|{mins}분 뒤에 "{title}"{place} 있어요.', { mins, title: upcoming.title, place: placePart });
        const card = await buildPrepCard(ctx, upcoming);
        return { text, card };
      }
    }
  ],
  cards: [
    {
      id: 'today', order: 10,
      build(ctx) {
        const nowMs = ctx.now().getTime();
        const endOfDay = new Date(`${ctx.days.today()}T23:59:59.999`);
        const endMs = endOfDay.getTime();
        const list = (ctx.events({
          from: ctx.now().toISOString(),
          to: endOfDay.toISOString()
        }) || []).filter((e) => {
          const startMs = new Date(e.start).getTime();
          return startMs >= nowMs && startMs <= endMs;
        });
        if (!list.length) return null;
        return {
          title: '오늘 일정',
          items: list.map((e) => ({
            text: `${ctx.days.time(e.start)} ${e.title}`,
            sub: e.place || '',
            buttons: [{ id: 'prep', label: '준비', value: e.id }]
          }))
        };
      }
    }
  ],
  actions: {
    async prep(ctx, value) {
      const nowMs = ctx.now().getTime();
      const all = ctx.events({
        from: new Date(nowMs - DAY_MS).toISOString(),
        to: new Date(nowMs + 7 * DAY_MS).toISOString()
      }) || [];
      const ev = all.find((e) => String(e.id) === String(value));
      if (!ev) return { text: ctx.speak('그 일정은 이제 없어.|그 일정은 이제 없어요.') };
      const card = await buildPrepCard(ctx, ev);
      return { text: '', card };
    }
  }
};
