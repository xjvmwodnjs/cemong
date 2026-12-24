'use strict';
// 휴가나 담당이 바뀔 때 머릿속에 있는 것을 꺼내 적기가 어렵다.

function matchesTopic(key, ...fields) {
  if (!key) return true;
  return fields.some((v) => String(v || '').toLowerCase().includes(key));
}

function dueTime(due) {
  if (!due) return Infinity;
  const ms = new Date(due).getTime();
  return Number.isFinite(ms) ? ms : Infinity;
}

function createdTime(item) {
  const raw = (item.meta && item.meta.date) || item.createdAt;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

module.exports = {
  id: 'handover', label: '인수인계 노트', on: true, needs: [],
  about: '맡은 일을 다른 사람에게 넘길 때 필요한 것을 모아 정리해 줘. "고객A 인수인계 노트 만들어 줘"라고 해 봐.',
  tools: [
    {
      name: 'handover_material', label: '인수인계 자료 모으기', risk: 'read',
      description: '한 주제나 고객의 일을 다른 사람에게 넘길 자료를 모은다("고객A 인수인계 노트 만들어 줘", "휴가 동안 봐 줄 사람에게 줄 정리"). topic이 비면 열린 일 전체. 이 자료로 노트를 쓴다.',
      parameters: { type: 'object', properties: { topic: { type: 'string', description: '고객 이름이나 주제. 전체면 비워 둔다' } } },
      async run(args, ctx) {
        const topic = String((args && args.topic) || '').trim();
        const key = topic.toLowerCase();
        const weekAgo = ctx.days.add(-7);
        const isRecent = (raw) => {
          const d = ctx.days.key(raw);
          return Boolean(d) && d >= weekAgo;
        };

        const todos = (ctx.todos.list({ status: 'open' }) || [])
          .filter((t) => matchesTopic(key, t.title, t.note, t.customer))
          .sort((a, b) => dueTime(a.due) - dueTime(b.due));

        const issues = ((await ctx.team.issues({})) || [])
          .filter((i) => {
            if (i.status === 'closed') return false;
            if (!ctx.me || i.authorId !== ctx.me) return false;
            return matchesTopic(
              key,
              i.title,
              i.customer,
              i.summary,
              i.nextAction,
              Array.isArray(i.tags) ? i.tags.join(' ') : i.tags
            );
          });

        const rawFeeds = topic
          ? (ctx.feeds.list({ query: topic, limit: 20 }) || [])
          : (ctx.feeds.list({ limit: 50 }) || []).filter((f) => isRecent((f.meta && f.meta.date) || f.createdAt));
        const feeds = rawFeeds
          .slice()
          .sort((a, b) => createdTime(b) - createdTime(a))
          .slice(0, 5);

        const works = (ctx.memory.list({ kind: 'work' }) || [])
          .filter((m) => (topic ? matchesTopic(key, m.title, m.text) : isRecent(m.createdAt)))
          .slice()
          .sort((a, b) => createdTime(b) - createdTime(a))
          .slice(0, 10);

        const skills = (ctx.memory.list({ kind: 'skill' }) || [])
          .filter((m) => matchesTopic(key, m.title, m.text));

        const total = todos.length + issues.length + feeds.length + works.length + skills.length;
        if (!total) {
          return {
            ok: true,
            verified: true,
            summary: topic ? `"${topic}"에 대해 모인 자료가 없어.` : '모인 열린 일이나 최근 기록이 없어.',
            data: ''
          };
        }

        const sections = [];

        // 1. 지금 상태
        const statusLines = [];
        for (const i of issues) {
          const meta = [i.customer, i.status, i.severity, i.due ? `기한 ${i.due}` : ''].filter(Boolean).join(', ');
          statusLines.push(`- [이슈] ${i.title}${meta ? ` (${meta})` : ''}${i.summary ? `: ${i.summary}` : ''}`);
        }
        if (!statusLines.length) {
          statusLines.push(`- 열린 할 일 ${todos.length}건 진행 중`);
        }
        sections.push(['지금 상태', ...statusLines].join('\n'));

        // 2. 해야 할 일
        const todoLines = [];
        for (const t of todos) {
          const due = t.due ? ctx.days.label(t.due) : '';
          const extra = [due ? `기한 ${due}` : '', t.customer, t.note].filter(Boolean).join(' · ');
          todoLines.push(`- ${t.title}${extra ? ` (${extra})` : ''}`);
        }
        for (const i of issues) {
          if (i.nextAction) {
            todoLines.push(`- [${i.title}] 다음 할 일: ${i.nextAction}`);
          }
        }
        for (const s of skills) {
          todoLines.push(`- [참고 절차] ${[s.title, s.text].filter(Boolean).join(': ')}`);
        }
        sections.push(['해야 할 일', ...(todoLines.length ? todoLines : ['- 없음'])].join('\n'));

        // 3. 연락할 곳
        const contacts = new Set();
        for (const f of feeds) {
          if (f.meta && f.meta.from && !f.meta.mine && !/^(?:외부 )?담당자$/.test(f.meta.from)) contacts.add(String(f.meta.from).trim());
        }
        for (const t of todos) {
          if (t.customer) contacts.add(String(t.customer).trim());
        }
        for (const i of issues) {
          if (i.customer) contacts.add(String(i.customer).trim());
        }
        const contactLines = [...contacts].filter(Boolean).map((c) => `- ${c}`);
        sections.push(['연락할 곳', ...(contactLines.length ? contactLines : ['- [확인 필요]'])].join('\n'));

        // 4. 볼 자료
        const feedLines = feeds.map((f) => {
          const rawDate = (f.meta && f.meta.date) || f.createdAt;
          const date = rawDate ? ctx.days.label(rawDate) : '';
          const from = f.meta && f.meta.from ? String(f.meta.from) : '';
          const quoted = ctx.quote('자료 제목', String(f.title || '제목 없음'));
          const meta = [from, date].filter(Boolean).join(' · ');
          return `- ${quoted}${meta ? ` (${meta})` : ''}`;
        });
        sections.push(['볼 자료', ...(feedLines.length ? feedLines : ['- 없음'])].join('\n'));

        // 5. 이력
        const workLines = works.map((m) => {
          const date = m.createdAt ? ctx.days.label(m.createdAt) : '';
          const body = [m.title, m.text].filter(Boolean).join(': ');
          return `- ${date ? `[${date}] ` : ''}${body}`;
        });
        sections.push(['이력', ...(workLines.length ? workLines : ['- 없음'])].join('\n'));

        const data = sections.join('\n\n');
        const label = topic ? `"${topic}" ` : '';
        const summary = `${label}인수인계 자료 ${total}건을 모았어(할 일 ${todos.length}, 이슈 ${issues.length}, 자료 ${feeds.length}, 이력 ${works.length}, 절차 ${skills.length}). 노트를 쓸 때 확인되지 않거나 모르는 내용은 [확인 필요]로 남겨 줘.`;

        return { ok: true, verified: true, summary, data };
      }
    }
  ]
};
