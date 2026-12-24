'use strict';
// 금요일마다 한 주를 되짚어 보고를 쓰는 데 한 시간이 든다.

function weekRange(ctx) {
  const offset = (ctx.days.weekday() + 6) % 7; // 월요일=0 .. 일요일=6
  const start = ctx.days.add(-offset);
  const today = ctx.days.today();
  const thisEnd = ctx.days.add(6 - offset);
  const nextEnd = ctx.days.add(13 - offset);
  return { start, today, thisEnd, nextEnd };
}

function inRange(key, from, to) {
  return Boolean(key) && key >= from && key <= to;
}

function getWeekDoneTodos(ctx, range) {
  const list = ctx.todos.list({ status: 'done' }) || [];
  return list.filter((t) => {
    const key = ctx.days.key(t.doneAt || t.createdAt);
    return inRange(key, range.start, range.today);
  });
}

async function collectMaterial(ctx) {
  const range = weekRange(ctx);
  const done = getWeekDoneTodos(ctx, range);

  const openAll = ctx.todos.list({ status: 'open' }) || [];
  const upcoming = openAll.filter((t) => {
    const key = ctx.days.key(t.due);
    return Boolean(key) && key <= range.nextEnd;
  });

  const works = (ctx.memory.list({ kind: 'work' }) || []).filter((m) =>
    inRange(ctx.days.key(m.createdAt), range.start, range.today)
  );

  const issues = ((await ctx.team.issues({})) || []).filter((i) => {
    if (!ctx.me || i.authorId !== ctx.me) return false;
    return inRange(ctx.days.key(i.updatedAt || i.createdAt), range.start, range.today);
  });

  const lines = [];
  if (done.length) {
    lines.push('[이번 주 끝낸 할 일]');
    for (const t of done) {
      const extra = [t.customer, t.note].filter(Boolean).join(' · ');
      lines.push(`- ${t.title}${extra ? ` (${extra})` : ''}`);
    }
  }
  if (upcoming.length) {
    lines.push('[진행 중 / 다음 주까지 기한인 할 일]');
    for (const t of upcoming) {
      const due = ctx.days.label(t.due);
      const extra = [due ? `기한 ${due}` : '', t.customer, t.note].filter(Boolean).join(' · ');
      lines.push(`- ${t.title}${extra ? ` (${extra})` : ''}`);
    }
  }
  if (works.length) {
    lines.push('[이번 주 업무 이력]');
    for (const m of works) {
      lines.push(`- ${m.title ? `${m.title}: ` : ''}${m.text || ''}`.trim());
    }
  }
  if (issues.length) {
    lines.push('[이번 주 바뀐 내 팀 이슈]');
    for (const i of issues) {
      const meta = [i.customer, i.status, i.severity, i.due ? `기한 ${i.due}` : ''].filter(Boolean).join(', ');
      const detail = [i.summary, i.nextAction ? `다음: ${i.nextAction}` : ''].filter(Boolean).join(' / ');
      lines.push(`- ${i.title}${meta ? ` [${meta}]` : ''}${detail ? ` - ${detail}` : ''}`);
    }
  }

  return {
    range,
    done,
    upcoming,
    works,
    issues,
    text: lines.join('\n')
  };
}

const DRAFT_ASK = [
  '아래 이번 주 기록을 바탕으로 바로 붙여 넣을 수 있는 주간 보고 초안을 작성해 줘.',
  '구성: "이번 주 한 일 / 진행 중 / 다음 주 할 일 / 도움이 필요한 것" 네 항목으로 나누어 간결하게 정리한다.',
  '자료에 없는 성과, 수치, 날짜, 이름을 절대 지어내지 않는다. 해당하는 내용이 없는 항목은 생략하거나 "없음"으로 적는다.'
].join('\n');

module.exports = {
  id: 'weekly', label: '주간 보고 초안', on: true, needs: ['todo'],
  about: '금요일 오후에 이번 주 한 일을 모아 보고 초안을 써 줘. "주간 보고 써 줘"라고 해도 돼.',
  tools: [
    {
      name: 'weekly_material', label: '한 주 기록 모으기', risk: 'read',
      description: '이번 주에 끝낸 일, 하고 있는 일, 다음 주 기한, 업무 이력, 내 팀 이슈를 모은다("주간 보고 써 줘", "이번 주 뭐 했지?"). 이 자료로 보고를 쓴다.',
      parameters: { type: 'object', properties: {} },
      async run(_args, ctx) {
        const m = await collectMaterial(ctx);
        const total = m.done.length + m.upcoming.length + m.works.length + m.issues.length;
        const summary = total
          ? `이번 주 끝낸 할 일 ${m.done.length}건을 포함해 자료를 모았어.`
          : '이번 주에 모인 기록이 아직 없어.';
        return { ok: true, verified: true, summary, data: m.text };
      }
    }
  ],
  rules: [
    {
      id: 'friday', when: { at: '16:00', days: [5] },
      async run(ctx) {
        const range = weekRange(ctx);
        const done = getWeekDoneTodos(ctx, range);
        if (!done.length) return null;
        return {
          text: ctx.speak(
            '이번 주에 {count}건 끝냈어! 주간 보고 초안 써 볼까?|이번 주에 {count}건 끝내셨어요! 주간 보고 초안을 써 볼까요?',
            { count: done.length }
          ),
          buttons: [{ id: 'write', label: ctx.speak('써 줘|써 주세요') }]
        };
      }
    }
  ],
  actions: {
    async write(ctx) {
      const m = await collectMaterial(ctx);
      const period = `${ctx.days.label(m.range.start)} ~ ${ctx.days.label(m.range.today)}`;
      if (!m.text) {
        return { text: ctx.speak('이번 주 기록이 아직 없어.|이번 주 기록이 아직 없어요.') };
      }
      const res = await ctx.ai.text({
        ask: DRAFT_ASK,
        materials: [{ title: `주간 기록 (${period})`, text: m.text }],
        tone: 'work',
        maxChars: 1500
      });
      if (res.ok && res.text) {
        return {
          text: '',
          card: {
            title: period,
            text: res.text,
            copy: res.text
          }
        };
      }
      return {
        text: '',
        card: {
          title: period,
          text: m.text,
          copy: m.text,
          note: ctx.speak(
            '초안을 다듬지 못해서 모은 기록을 그대로 보여줄게. ({why})|초안을 다듬지 못해서 모은 기록을 그대로 보여드릴게요. ({why})',
            { why: res.error || '오류' }
          )
        }
      };
    }
  }
};
