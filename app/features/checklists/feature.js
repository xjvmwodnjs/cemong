'use strict';
// 가끔 하는 일일수록 한 단계씩 빠뜨린다.
// 상자 ctx.box('lists'): { id, name, steps: [글] }
// 상자 ctx.box('runs'): { id: 'now', name, steps: [{ text, done }] } 지금 하는 것 하나

const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

function buildRunCard(run, ctx) {
  if (!run || !Array.isArray(run.steps) || !run.steps.length) return null;
  const total = run.steps.length;
  const doneCount = run.steps.filter((s) => s.done).length;
  const indexed = run.steps.map((s, i) => ({ ...s, index: i }));
  const ordered = total > 8
    ? [...indexed.filter((s) => !s.done), ...indexed.filter((s) => s.done)]
    : indexed;
  return {
    title: run.name,
    text: ctx.speak('{total}개 가운데 {done}개 끝냈어.|{total}개 가운데 {done}개 끝냈어요.', { total, done: doneCount }),
    items: ordered.map((s) => (s.done
      ? { text: s.text, tone: 'good' }
      : { text: s.text, buttons: [{ id: 'check', label: ctx.speak('했어|했어요'), value: s.index }] })),
    buttons: [{ id: 'quit', label: '그만두기' }]
  };
}

module.exports = {
  id: 'checklists', label: '반복 업무 체크리스트', on: true, needs: [],
  about: '반복하는 일의 순서를 저장해 두고 하나씩 체크하면서 할 수 있어. "샘플 출하 체크리스트 만들어 줘"라고 해 봐.',
  tools: [
    {
      name: 'checklist_save', label: '체크리스트 저장', risk: 'personal', confirmAfterReading: true,
      description: '반복하는 일의 순서를 이름과 단계로 저장한다("샘플 출하는 신청, 승인, 포장, 메일 순서야, 저장해 둬"). 같은 이름이면 바꾼다.',
      parameters: { type: 'object', required: ['name','steps'], properties: { name: { type: 'string', description: '짧은 이름. 예: 샘플 출하' }, steps: { type: 'array', items: { type: 'string' }, description: '순서대로 2~20개, 하나 100자 안쪽' } } },
      async run(args, ctx) {
        const name = String(args?.name || '').trim().slice(0, 40);
        if (!name) return { ok: false, verified: false, summary: '체크리스트 이름을 넣어 다시 불러줘.' };
        const steps = Array.isArray(args?.steps)
          ? args.steps.map((s) => String(s || '').trim().slice(0, 100)).filter(Boolean)
          : [];
        if (steps.length < 2 || steps.length > 20) {
          return { ok: false, verified: false, summary: '단계는 2개 이상 20개 이하로 넣어 다시 불러줘.' };
        }
        const box = ctx.box('lists');
        const key = norm(name);
        const existing = box.list().find((x) => norm(x.name) === key);
        const saved = box.put(existing ? { id: existing.id, name, steps } : { name, steps });
        const check = box.get(saved.id);
        const verified = Boolean(check && Array.isArray(check.steps) && check.steps.length === steps.length);
        return {
          ok: true,
          verified,
          summary: `체크리스트 저장: ${name} (${steps.length}단계)`,
          data: check || saved
        };
      }
    },
    {
      name: 'checklist_start', label: '체크리스트 시작', risk: 'personal', confirmAfterReading: true,
      description: '저장해 둔 체크리스트를 시작한다("샘플 출하 시작"). 오늘 화면에 카드가 나온다. 이름을 모르면 name을 비워 부르면 목록을 알려준다.',
      parameters: { type: 'object', properties: { name: { type: 'string' } } },
      async run(args, ctx) {
        const lists = ctx.box('lists').list();
        const names = lists.map((x) => x.name);
        const query = String(args?.name || '').trim();
        if (!query) {
          return {
            ok: true,
            verified: true,
            summary: names.length ? `저장된 체크리스트: ${names.join(', ')}` : '저장된 체크리스트가 아직 없어.',
            data: names
          };
        }
        const runs = ctx.box('runs');
        const current = runs.get('now');
        if (current) {
          return {
            ok: false,
            verified: false,
            summary: `이미 "${current.name}" 체크리스트를 하는 중이야. 먼저 끝내거나 그만둔 뒤 시작해 줘.`
          };
        }
        const q = norm(query);
        const exact = lists.filter((x) => norm(x.name) === q);
        const matches = exact.length === 1 ? exact : lists.filter((x) => norm(x.name).includes(q));
        if (matches.length !== 1) {
          const shown = matches.length > 1 ? matches.map((x) => x.name) : names;
          const summary = matches.length > 1
            ? `비슷한 체크리스트가 여럿이야: ${shown.join(', ')}`
            : (shown.length ? `그런 체크리스트가 없어. 저장된 목록: ${shown.join(', ')}` : '저장된 체크리스트가 아직 없어.');
          return { ok: false, verified: false, summary, data: shown };
        }
        const picked = matches[0];
        const next = runs.put({
          id: 'now',
          name: picked.name,
          steps: picked.steps.map((text) => ({ text, done: false }))
        });
        const verified = Boolean(runs.get('now'));
        return {
          ok: true,
          verified,
          summary: `체크리스트 시작: ${picked.name} (${picked.steps.length}단계)`,
          data: next
        };
      }
    }
  ],
  cards: [
    {
      id: 'run', order: 8,
      build(ctx) {
        return buildRunCard(ctx.box('runs').get('now'), ctx);
      }
    }
  ],
  actions: {
    async check(ctx, value) {
      const box = ctx.box('runs');
      const run = box.get('now');
      if (!run) return { text: ctx.speak('지금 진행 중인 체크리스트가 없어.|지금 진행 중인 체크리스트가 없어요.') };
      const idx = Number(value);
      if (!Number.isInteger(idx) || idx < 0 || idx >= run.steps.length) {
        return { text: ctx.speak('그 단계를 찾을 수 없어.|그 단계를 찾을 수 없어요.') };
      }
      const steps = run.steps.map((s, i) => (i === idx ? { ...s, done: true } : s));
      if (steps.every((s) => s.done)) {
        box.remove('now');
        return {
          text: ctx.speak('"{name}" 체크리스트를 다 끝냈어! 수고했어.|"{name}" 체크리스트를 다 끝냈어요! 수고하셨어요.', { name: run.name })
        };
      }
      const updated = box.put({ id: 'now', name: run.name, steps });
      return {
        text: ctx.speak('체크했어.|체크했어요.'),
        card: buildRunCard(updated, ctx)
      };
    },
    async quit(ctx) {
      const box = ctx.box('runs');
      const run = box.get('now');
      box.remove('now');
      return {
        text: run
          ? ctx.speak('"{name}" 체크리스트를 그만뒀어.|"{name}" 체크리스트를 그만뒀어요.', { name: run.name })
          : ctx.speak('진행 중인 체크리스트가 없어.|진행 중인 체크리스트가 없어요.')
      };
    }
  }
};
