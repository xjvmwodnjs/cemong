'use strict';
// 고객 하나에 대한 이야기가 메일, 할 일, 이슈, 내 머릿속에 흩어져 있다.
// 상자 ctx.box('notes'): { id, customer, text }

const SEVERITY_RANK = { high: 0, mid: 1, low: 2 };

const norm = (s) => String(s || '').trim().toLowerCase();
const same = (a, b) => norm(a) === norm(b);
const includesName = (text, key) => Boolean(key) && norm(text).includes(key);

function snippetAround(text, key) {
  const raw = String(text || '');
  if (!raw) return '';
  const idx = raw.toLowerCase().indexOf(key);
  if (idx < 0) return raw.slice(0, 200);
  const start = Math.max(0, idx - 80);
  return raw.slice(start, start + 200);
}

module.exports = {
  id: 'customer', label: '고객 기억장', on: true, needs: [],
  about: '고객별로 최근 메일, 할 일, 이슈, 적어 둔 것을 한 번에 모아 줘. "고객A 요즘 어때?"라고 물어봐.',
  tools: [
    {
      name: 'customer_brief', label: '고객 모아 보기', risk: 'read',
      description: '고객 하나에 대한 최근 자료, 열린 할 일, 팀 이슈, 적어 둔 메모를 한 번에 모은다("고객A 요즘 어때?", "고객A 미팅 전에 알아둘 것"). 여러 도구를 따로 부르지 말고 이것을 먼저 쓴다.',
      parameters: { type: 'object', required: ['customer'], properties: { customer: { type: 'string', description: '고객 이름' } } },
      async run(args, ctx) {
        const customer = String(args.customer || '').trim();
        const key = norm(customer);
        if (!key) return { ok: false, verified: false, summary: '고객 이름을 알려줘.' };

        let rawFeeds = [];
        try {
          rawFeeds = ctx.feeds.list({ query: customer, limit: 5 }) || [];
        } catch {
          rawFeeds = [];
        }
        const 자료 = rawFeeds.slice(0, 5).map((f) => {
          const date = ctx.days.key((f.meta && f.meta.date) || f.createdAt) || '';
          const title = String(f.title || '자료');
          return {
            title,
            date,
            text: ctx.quote(date ? `${title} (${date})` : title, snippetAround(f.text, key))
          };
        });

        let rawTodos = [];
        try {
          rawTodos = ctx.todos.list({ status: 'open' }) || [];
        } catch {
          rawTodos = [];
        }
        const 할일 = rawTodos
          .filter((t) => same(t.customer, customer) || includesName(t.title, key) || includesName(t.note, key))
          .map((t) => ({
            id: t.id,
            title: t.title,
            due: t.due ? ctx.days.key(t.due) : '',
            note: t.note || ''
          }));

        let rawIssues = [];
        try {
          rawIssues = (await ctx.team.issues({})) || [];
        } catch {
          rawIssues = [];
        }
        const 이슈 = rawIssues
          .filter((i) => i.status !== 'closed' && (same(i.customer, customer) || includesName(i.title, key)))
          .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9))
          .map((i) => ({
            id: i.id,
            title: i.title,
            severity: i.severity,
            status: i.status,
            summary: i.summary || '',
            nextAction: i.nextAction || '',
            due: i.due || ''
          }));

        const 메모 = ctx.box('notes').list()
          .filter((n) => same(n.customer, customer))
          .map((n) => ({ id: n.id, text: n.text }));

        const total = 자료.length + 할일.length + 이슈.length + 메모.length;
        const data = { 자료, 할일, 이슈, 메모 };
        if (!total) {
          return { ok: true, verified: true, summary: `${customer}에 대해 아직 모인 것이 없어.`, data };
        }
        return {
          ok: true,
          verified: true,
          summary: `${customer} 모음: 자료 ${자료.length}건, 할 일 ${할일.length}건, 이슈 ${이슈.length}건, 메모 ${메모.length}건`,
          data
        };
      }
    },
    {
      name: 'customer_note', label: '고객 메모', risk: 'personal', confirmAfterReading: true,
      description: '고객에 대해 기억해 둘 한 줄을 적는다("고객A는 금요일 오후 회의를 싫어해").',
      parameters: { type: 'object', required: ['customer', 'text'], properties: { customer: { type: 'string' }, text: { type: 'string', description: '200자 안쪽 한 줄' } } },
      async run(args, ctx) {
        const customer = String(args.customer || '').trim();
        const text = String(args.text || '').trim().slice(0, 200);
        if (!customer || !text) return { ok: false, verified: false, summary: '고객 이름과 메모 내용을 적어 줘.' };
        const box = ctx.box('notes');
        const existing = box.list().find((n) => same(n.customer, customer) && norm(n.text) === norm(text));
        if (existing) {
          return { ok: true, verified: true, summary: `이미 적어 둔 메모야: ${existing.text}`, data: existing };
        }
        const saved = box.put({ customer, text });
        const verified = box.get(saved.id);
        return {
          ok: true,
          verified: Boolean(verified),
          summary: `${customer} 메모를 적었어: ${text}`,
          data: verified
        };
      }
    }
  ]
};
