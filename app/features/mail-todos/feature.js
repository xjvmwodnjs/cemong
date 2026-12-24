'use strict';
// 메일을 읽고 할 일을 옮겨 적는 일이 가장 자주 빠진다.
// 상자 ctx.box('read'): { id: 자료id } 이미 살펴본 메일
// 상자 ctx.box('items'): { id, feedId, title, due(YYYY-MM-DD 또는 빈 글), from }

const DAY_MS = 24 * 60 * 60 * 1000;

const TASK_SCHEMA = {
  type: 'object',
  required: ['tasks'],
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['mail', 'title'],
        properties: {
          mail: { type: 'integer', description: '몇 번째 메일인지(1부터)' },
          title: { type: 'string', description: '해야 할 일 제목' },
          due: { type: 'string', description: '메일에 적힌 기한 YYYY-MM-DD, 없으면 빈 글' }
        }
      }
    }
  }
};

function normTitle(s) {
  return String(s || '').trim().toLowerCase();
}

function dueToIso(due) {
  return due ? new Date(`${due}T09:00:00`).toISOString() : null;
}

const SHOWN = 8; // 카드에 한 번에 보이는 수. 눈으로 보지 못한 후보를 한꺼번에 넣지 않으려고 "모두 넣기"도 이만큼만 넣는다.

function buildListCard(ctx) {
  const items = ctx.box('items').list();
  if (!items.length) return null;
  const card = {
    title: '메일 할 일 후보',
    items: items.map((it) => ({
      text: it.title,
      sub: [it.from, it.due ? ctx.days.label(it.due) : ''].filter(Boolean).join(' · '),
      buttons: [
        { id: 'add', label: '넣기', value: it.id },
        { id: 'skip', label: '넘기기', value: it.id }
      ]
    }))
  };
  if (items.length >= 2) {
    card.buttons = [{ id: 'addAll', label: '모두 넣기' }];
  }
  return card;
}

module.exports = {
  id: 'mail-todos', label: '메일에서 할 일 후보', on: true, needs: ['feed', 'todo'],
  about: '새로 들어온 메일에서 내가 할 일을 골라 후보로 보여줘. 넣을지는 네가 정해.',
  rules: [
    {
      id: 'scan', when: { every: 20 }, ai: true,
      async run(ctx) {
        const readBox = ctx.box('read');
        const itemsBox = ctx.box('items');
        const cutoff = ctx.now().getTime() - DAY_MS;
        const mails = ctx.feeds.list({ limit: 50 })
          .filter((f) => f.kind === 'mail' && new Date(f.createdAt).getTime() >= cutoff && !readBox.get(f.id))
          .slice(0, 5);
        if (!mails.length) return null;

        const ask = [
          `오늘은 ${ctx.days.today()}이다.`,
          '아래 메일 목록에서 메일을 받은 사람이 직접 해야 할 일만 골라 뽑아 줘.',
          '메일마다 최대 2개까지, 참고·공지·이미 끝난 일은 빼고 적는다.',
          'mail에는 몇 번째 메일인지(1부터) 숫자를 적는다.',
          'due에는 메일에 분명히 적힌 기한만 YYYY-MM-DD로 적고, 기한이 없으면 빈 문자열("")로 둔다.'
        ].join('\n');

        const materials = mails.map((m) => ({
          title: String(m.title || '메일'),
          text: String(m.text || '').slice(0, 3000)
        }));

        const res = await ctx.ai.json({ ask, materials, schema: TASK_SCHEMA });
        if (!res.ok) return null;

        for (const m of mails) readBox.put({ id: m.id });

        const existing = new Set([
          ...ctx.todos.list({ status: 'open' }).map((t) => normTitle(t.title)),
          ...itemsBox.list().map((it) => normTitle(it.title))
        ]);

        const rawTasks = Array.isArray(res.value && res.value.tasks) ? res.value.tasks : [];
        let added = 0;
        for (const t of rawTasks) {
          if (!t || typeof t !== 'object') continue;
          const idx = Number(t.mail);
          if (!Number.isInteger(idx) || idx < 1 || idx > mails.length) continue;
          const title = String(t.title || '').trim().slice(0, 80);
          if (!title) continue;
          const key = normTitle(title);
          if (existing.has(key)) continue;
          existing.add(key);

          const due = ctx.days.key(t.due) || '';
          const mail = mails[idx - 1];
          const from = String((mail.meta && mail.meta.from) || '').trim();
          itemsBox.put({ feedId: mail.id, title, due, from });
          added += 1;
        }

        if (!added) return null;
        return {
          text: ctx.speak('메일에서 할 일 후보 {n}개를 찾았어.|메일에서 할 일 후보 {n}개를 찾았어요.', { n: added }),
          card: buildListCard(ctx)
        };
      }
    }
  ],
  cards: [
    {
      id: 'list', order: 20,
      build(ctx) {
        return buildListCard(ctx);
      }
    }
  ],
  actions: {
    async add(ctx, value) {
      const box = ctx.box('items');
      const item = box.get(value);
      if (!item) return { text: ctx.speak('이미 정리된 후보야.|이미 정리된 후보예요.') };
      ctx.todos.add({
        title: item.title,
        due: dueToIso(item.due),
        feedId: item.feedId,
        note: item.from ? `보낸 사람: ${item.from}` : ''
      });
      box.remove(item.id);
      const card = buildListCard(ctx);
      const text = ctx.speak('할 일에 넣었어: {title}|할 일에 넣었어요: {title}', { title: item.title });
      return card ? { text, card } : { text };
    },
    async skip(ctx, value) {
      const box = ctx.box('items');
      const item = box.get(value);
      if (!item) return { text: ctx.speak('이미 정리된 후보야.|이미 정리된 후보예요.') };
      box.remove(item.id);
      const card = buildListCard(ctx);
      const text = ctx.speak('후보에서 넘겼어.|후보에서 넘겼어요.');
      return card ? { text, card } : { text };
    },
    async addAll(ctx) {
      const box = ctx.box('items');
      const items = box.list({ limit: SHOWN });
      if (!items.length) return { text: ctx.speak('넣을 후보가 없어.|넣을 후보가 없어요.') };
      for (const item of items) {
        ctx.todos.add({
          title: item.title,
          due: dueToIso(item.due),
          feedId: item.feedId,
          note: item.from ? `보낸 사람: ${item.from}` : ''
        });
      }
      for (const item of items) box.remove(item.id);
      const card = buildListCard(ctx);
      const text = ctx.speak('후보 {n}개를 모두 할 일에 넣었어.|후보 {n}개를 모두 할 일에 넣었어요.', { n: items.length });
      return card ? { text, card } : { text };
    }
  }
};
