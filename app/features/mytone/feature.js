'use strict';
// AI가 쓴 글은 티가 난다. 내가 쓰던 글처럼 써 줘야 고칠 것이 준다.
// 상자 ctx.box('draft'): { id: 'now', points: [글] } 아직 저장하지 않은 특징

const LEARN_ASK = [
  '아래 사용자가 직접 쓴 글에서 문체의 특징을 최대 5개까지 뽑아 points 배열로 돌려줘.',
  '인사, 문장 길이, 맺음말, 자주 쓰는 표현, 줄바꿈 습관을 중심으로 정리하고 각 항목은 60자 안쪽 한 문장으로 쓴다.',
  '사람 이름이나 구체적인 업무 내용은 넣지 않는다.',
  '뚜렷한 특징을 찾기 어려우면 points를 빈 배열로 돌려준다.'
].join('\n');

const LEARN_SCHEMA = {
  type: 'object',
  properties: {
    points: {
      type: 'array',
      items: { type: 'string' },
      description: '문체 특징 목록(5개까지, 각 60자 안쪽)'
    }
  }
};

module.exports = {
  id: 'mytone', label: '내 문체 배우기', on: true, needs: ['memory'],
  about: '내가 쓴 글을 보여주고 "내 문체 배워 줘"라고 하면 특징을 기억해 뒀다가 초안에 써.',
  tools: [
    {
      name: 'tone_learn', label: '문체 살펴보기', risk: 'personal',
      description: '사용자가 자기가 쓴 메일이나 글을 주며 문체를 배워 달라고 할 때 쓴다("내 문체 배워 줘", "앞으로 이런 식으로 써 줘"). 남이 쓴 글에는 쓰지 않는다.',
      parameters: { type: 'object', required: ['sample'], properties: { sample: { type: 'string', description: '사용자가 직접 쓴 글. 100자 이상' } } },
      async run(args, ctx) {
        const sample = String(args.sample || '').trim();
        if (sample.length < 100) {
          return {
            ok: false,
            verified: false,
            summary: '글이 너무 짧아서 문체를 살피기 어려워. 100자 이상 직접 쓴 글을 조금 더 보여줘.'
          };
        }
        const res = await ctx.ai.json({
          ask: LEARN_ASK,
          materials: [{ title: '내가 쓴 글', text: sample.slice(0, 6000) }],
          schema: LEARN_SCHEMA
        });
        if (!res.ok) {
          return { ok: false, verified: false, summary: res.error || '문체를 살펴보지 못했어.' };
        }
        const raw = Array.isArray(res.value && res.value.points) ? res.value.points : [];
        const points = [...new Set(raw.map((p) => String(p || '').trim().slice(0, 60)).filter(Boolean))].slice(0, 5);
        if (!points.length) {
          return {
            ok: false,
            verified: false,
            summary: '글에서 뚜렷한 문체 특징을 찾지 못했어. 다른 글을 조금 더 보여주면 다시 살펴볼게.'
          };
        }
        const box = ctx.box('draft');
        box.put({ id: 'now', points });
        const saved = box.get('now');
        return {
          ok: true,
          verified: Boolean(saved),
          summary: `문체 특징 ${points.length}가지를 찾았어. 오늘 화면의 카드에서 확인하고 저장할 수 있어.`,
          data: points
        };
      }
    }
  ],
  cards: [
    {
      id: 'review', order: 15,
      build(ctx) {
        const draft = ctx.box('draft').get('now');
        const points = Array.isArray(draft && draft.points) ? draft.points.filter(Boolean) : [];
        if (!points.length) return null;
        return {
          title: '내 문체 특징',
          text: ctx.speak('찾은 문체 특징을 기억해 둘까?|찾은 문체 특징을 기억해 둘까요?'),
          items: points.map((p) => ({ text: p })),
          buttons: [
            { id: 'save', label: ctx.speak('기억해 줘|기억해 주세요') },
            { id: 'drop', label: '버리기' }
          ]
        };
      }
    }
  ],
  actions: {
    async save(ctx) {
      const box = ctx.box('draft');
      const draft = box.get('now');
      const points = Array.isArray(draft && draft.points) ? draft.points.filter(Boolean) : [];
      if (!points.length) {
        return { text: ctx.speak('저장할 문체 특징이 없어.|저장할 문체 특징이 없어요.') };
      }
      let saved = 0;
      let rejected = 0;
      for (const text of points) {
        const r = await ctx.memory.save({ kind: 'style', text });
        if (r && r.ok) saved += 1;
        else rejected += 1;
      }
      box.clear();
      if (rejected > 0 && saved > 0) {
        return {
          text: ctx.speak(
            '{saved}개는 기억해 뒀어. {rejected}개는 저장이 거절됐어.|{saved}개는 기억해 뒀어요. {rejected}개는 저장이 거절됐어요.',
            { saved, rejected }
          )
        };
      }
      if (rejected > 0) {
        return {
          text: ctx.speak(
            '{rejected}개 모두 저장이 거절돼서 기억하지 못했어.|{rejected}개 모두 저장이 거절돼서 기억하지 못했어요.',
            { rejected }
          )
        };
      }
      return {
        text: ctx.speak(
          '문체 특징 {saved}개를 기억해 뒀어!|문체 특징 {saved}개를 기억해 뒀어요!',
          { saved }
        )
      };
    },
    async drop(ctx) {
      ctx.box('draft').clear();
      return { text: ctx.speak('살펴본 문체 특징을 비웠어.|살펴본 문체 특징을 비웠어요.') };
    }
  }
};
