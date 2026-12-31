'use strict';
// 예약 비서. 사용자가 정한 시각에 스스로 찾아보고, 찾은 내용을 정리해서 알려준다.
const { nextLabel, dueDay, missedOnce, isWanted, DAYS } = require('./when');

const ASK = (r) => ['사용자가 이 시각에 해 달라고 예약해 둔 일이다. 되묻지 말고 지금 찾아서 결과만 알려 준다.',
  '할 일, 먹인 자료, 팀 이슈, 사내 연결 도구로 실제 내용을 확인하고 답한다. 도구로 못 찾은 것은 못 찾았다고 쓰고 짐작하지 않는다.',
  '메일과 자료는 feed_search를 검색어 없이 불러 최근 것부터 본다. "급한", "새로 온"은 검색어가 아니라 네가 읽고 고를 기준이다.',
  '첫 줄은 결론 한 문장(40자 안쪽), 그 아래에 "- "로 시작하는 줄을 여섯 줄까지. 제목, 표, 인사말은 쓰지 않는다.', '', `예약한 일: ${r.ask}`].join('\n');

// AI가 준 글을 말풍선 한 줄과 카드로 나눈다.
function report(r, raw, ctx) {
  const lines = raw.replace(/[*`#|]/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const items = lines.slice(1).map((l) => l.replace(/^[-•]\s*/, '')).filter(Boolean);
  return {
    text: lines[0], asked: true, event: 'news',
    card: { title: r.title, text: lines[0], items, copy: lines.join('\n'), note: `${ctx.days.label(ctx.days.today())} ${ctx.days.time(ctx.now())}에 찾아봤어${ctx.polite ? '요' : ''}.`,
      buttons: [{ ask: `예약해 둔 "${r.title}" 결과를 더 자세히 알려줘. 방금 알려준 내용: ${lines.join(' ').slice(0, 600)}`, label: ctx.speak('더 물어볼래|더 물어볼게요') }] }
  };
}

async function carryOut(ctx, r) {
  const found = await ctx.ai.look({ ask: ASK(r) });
  const box = ctx.box('items');
  if (!box.get(r.id)) return null;
  if (found.ok) box.put({ id: r.id, lastAt: ctx.now().toISOString(), tries: 0 });
  return found;
}

const find = (ctx, name) => ctx.box('items').list().filter((r) => r.id === name || r.title.includes(name));

module.exports = {
  id: 'routines', label: '예약 비서', on: true, needs: [],
  asks: ['평일 아침 9시마다 급한 일을 정리해 줘', '어떤 일을 예약해 뒀어?'], menu: true,
  about: '정해 둔 시각에 스스로 찾아보고 정리해서 알려줘. 대화창에서 "평일 아침 9시마다 새 메일에서 급한 것만 정리해 줘"라고 말하면 돼.',
  tools: [
    {
      name: 'routine_add', label: '예약 만들기', risk: 'personal', confirmAfterReading: true,
      description: '사용자가 시각을 말하며 찾기, 정리, 요약을 맡기면 지금 하지 말고 이것으로 예약한다. 그 시각에 CE몽이 스스로 찾아보고 정리해서 알려준다("매일 아침 9시에 급한 메일 정리해 줘", "오늘 4시에 열린 이슈 요약해 줘"는 repeat가 once). 시각만 알려주면 되는 일은 todo_add를 쓴다.',
      parameters: {
        type: 'object', required: ['title', 'ask', 'time', 'repeat'],
        properties: {
          title: { type: 'string', description: '짧은 이름. 예: 아침 메일 정리' },
          ask: { type: 'string', description: '그 시각에 찾아서 할 일. 무엇을 어디서 찾을지까지 한두 문장' },
          time: { type: 'string', description: '24시간 HH:MM. 예: 09:00' },
          repeat: { type: 'string', enum: ['daily', 'weekday', 'weekly', 'once'], description: '매일, 평일, 매주 한 요일, 한 번만' },
          day: { type: 'string', enum: DAYS, description: 'repeat가 weekly일 때 요일' },
          date: { type: 'string', description: 'repeat가 once일 때 날짜 YYYY-MM-DD. 오늘이면 비워 둔다' }
        }
      },
      async run(args, ctx) {
        const no = (text) => ({ ok: false, verified: false, summary: text });
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)) return no('시각은 09:00처럼 HH:MM으로 다시 불러줘.');
        if (args.repeat === 'weekly' && !args.day) return no('매주라면 day에 요일을 넣어 다시 불러줘.');
        const date = args.repeat === 'once' ? ctx.days.key(args.date || ctx.days.today()) : '';
        if (args.repeat === 'once' && (!date || +new Date(`${date}T${args.time}`) <= +ctx.now())) return no('이미 지난 시각이야. 날짜와 시각을 사용자에게 확인할 것.');
        const box = ctx.box('items');
        if (box.list().length >= 20) return no('예약은 20개까지야. 안 쓰는 예약을 먼저 지우자고 말할 것.');
        const r = box.put({ title: args.title.slice(0, 40), ask: args.ask.slice(0, 500), time: args.time, repeat: args.repeat, day: args.day || '', date, on: true, lastDay: '', tries: 0, since: ctx.now().toISOString() });
        return { ok: true, verified: Boolean(box.get(r.id)), summary: `예약해 뒀어: ${r.title} (${nextLabel(r, ctx)})`, data: '오늘 화면의 예약 카드에서 지금 해보거나 끌 수 있다.' };
      }
    },
    {
      name: 'routine_list', label: '예약 보기', risk: 'read', description: '만들어 둔 예약 목록을 본다.',
      parameters: { type: 'object', properties: {} },
      async run(_args, ctx) {
        const all = ctx.box('items').list();
        return { ok: true, verified: true, summary: all.length ? `예약 ${all.length}개` : '예약이 아직 없어.', data: all.map((r) => ({ id: r.id, title: r.title, when: nextLabel(r, ctx), on: r.on, ask: r.ask })) };
      }
    },
    {
      name: 'routine_change', label: '예약 바꾸기', risk: 'personal', confirmAfterReading: true, description: '예약을 끄거나 켜거나 지운다. 먼저 routine_list로 id를 확인한다.',
      parameters: { type: 'object', required: ['id', 'action'], properties: { id: { type: 'string' }, action: { type: 'string', enum: ['on', 'off', 'remove'] } } },
      async run(args, ctx) {
        const [r, ...more] = find(ctx, args.id);
        if (!r || more.length) return { ok: false, verified: false, summary: r ? '이름이 비슷한 예약이 여럿이야. routine_list의 id로 다시 불러줘.' : '그런 예약이 없어.' };
        if (args.action === 'remove') return { ok: true, verified: ctx.box('items').remove(r.id), summary: `예약을 지웠어: ${r.title}` };
        const next = ctx.box('items').put({ id: r.id, on: args.action === 'on' });
        return { ok: true, verified: next.on === (args.action === 'on'), summary: `예약을 ${next.on ? '켰어' : '껐어'}: ${r.title}` };
      }
    }
  ],
  rules: [{
    id: 'due', when: { every: 1 }, ai: true,
    async run(ctx) {
      const box = ctx.box('items');
      const all = box.list();
      const missed = all.find((x) => missedOnce(x, ctx));
      if (missed) {
        box.put({ id: missed.id, on: false, tries: 0 });
        return { text: ctx.speak('예약한 "{title}"을 못 했어. 시간이 너무 지났어.|예약하신 "{title}"을 못 했어요. 시간이 너무 지났어요.', { title: missed.title }), asked: true };
      }
      const next = all.map((r) => ({ r, day: dueDay(r, ctx) })).find(({ day }) => day);
      if (!next) return null;
      const { r, day } = next;
      const found = await carryOut(ctx, r);
      if (!found || !box.get(r.id)) return null;
      const done = { id: r.id, lastDay: day, ...(r.repeat === 'once' ? { on: false } : {}) };
      if (found.ok) { box.put(done); return report(r, found.text, ctx); }
      // 잠깐 막힌 것이면 다음 분에 다시 한다. 세 번 막히면 조용히 넘기지 않고 알린다.
      if (r.tries < 2) { box.put({ id: r.id, tries: r.tries + 1 }); return null; }
      box.put({ ...done, tries: 0 });
      return { text: ctx.speak('예약한 "{title}"을 못 했어. {why}|예약하신 "{title}"을 못 했어요. {why}', { title: r.title, why: found.error }), asked: true, buttons: [{ id: 'run', label: ctx.speak('다시 해줘|다시 해주세요'), value: r.id }] };
    }
  }],
  cards: [{
    id: 'routines', order: 40,
    build(ctx) {
      const all = ctx.box('items').list().filter((r) => isWanted(r, ctx));
      if (!all.length) return { title: ctx.speak('예약해 둘까?|예약해 둘까요?'), text: ctx.speak('시각을 정해 주면 내가 찾아서 먼저 알려줄게.|시각을 정해 주시면 제가 찾아서 먼저 알려드릴게요.'), buttons: [{ ask: '평일 아침 9시마다 새로 들어온 자료와 오늘 할 일에서 급한 것 세 개만 정리해 달라고 예약해 줘', label: ctx.speak('아침 정리 예약|아침 정리 예약') }] };
      return {
        title: '예약',
        items: all.map((r) => ({ text: r.title, sub: nextLabel(r, ctx), tone: r.on ? 'good' : '', buttons: [
          { id: 'run', label: '지금', value: r.id }, { id: 'toggle', label: r.on ? '끄기' : '켜기', value: r.id }, { id: 'remove', label: '지우기', value: r.id }] }))
      };
    }
  }],
  actions: {
    async run(ctx, id) {
      const r = ctx.box('items').get(id);
      if (!r) return { text: ctx.speak('그 예약은 이제 없어.|그 예약은 이제 없어요.') };
      const found = await carryOut(ctx, r);
      if (!found || !ctx.box('items').get(id)) return null;
      return found.ok ? { text: '', card: report(r, found.text, ctx).card } : { text: found.error };
    },
    toggle(ctx, id) {
      const r = ctx.box('items').get(id);
      if (!r) return { text: ctx.speak('그 예약은 이제 없어.|그 예약은 이제 없어요.') };
      ctx.box('items').put({ id, on: !r.on });
      return { text: ctx.speak(r.on ? '쉬게 해뒀어.|쉬게 해뒀어요.' : '다시 챙길게!|다시 챙길게요!') };
    },
    remove(ctx, id) { ctx.box('items').remove(id); return { text: ctx.speak('예약을 지웠어.|예약을 지웠어요.') }; }
  }
};
