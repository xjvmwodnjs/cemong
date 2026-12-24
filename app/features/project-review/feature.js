'use strict';
const squash = (v) => String(v || '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
const brief = (r) => ({ 날짜: r.day, 제목: r.title, 내용: r.text });
module.exports = {
  id: 'project-review', label: '끝난 과제 돌아보기', on: true, needs: ['team'], about: '소식을 받기로 한 과제가 끝나면 수고했다고 말해 주고, 돌아보기 글을 쓸 자료를 모아 줘.',
  tools: [{ name: 'project_review', label: '과제 돌아보기 자료', risk: 'read', description: '과제 하나를 돌아볼 자료를 모은다("고객A 과제 돌아보기 써 줘", "이번 과제에서 배운 것 정리해 줘"). 이 자료로 잘된 것, 아쉬운 것, 다음에 바꿀 것을 쓴다.',
    parameters: { type: 'object', required: ['project'], properties: { project: { type: 'string', description: '과제 이름이나 id' } } },
    async run(args, ctx) {
      const found = ctx.ledger.projects({ done: true }).find((p) => p.id === args.project || squash(p.name) === squash(args.project));
      const p = found && ctx.ledger.project(found.id);
      if (!p) return { ok: false, verified: false, summary: '그 이름의 과제를 찾지 못함. 정확한 과제 이름을 다시 물어본다.' };
      const pick = (k) => p.records.filter((r) => r.kind === k).slice(0, 20).map(brief);
      const data = { 과제: p.name, 목표: p.goal, 결정: pick('decision'), 결과: pick('result'), 미뤄진_일정: p.steps.filter((s) => s.moved > 0).map((s) => ({ 제목: s.title, 처음: s.first, 마지막: s.due, 횟수: s.moved })), 남은_일: p.openItems.map((r) => r.title), 쓰는법: '잘된 것, 아쉬운 것, 다음에 바꿀 것 세 문단으로 쓴다. 사람을 탓하지 않고, 자료에 없는 것은 쓰지 않는다.' };
      return { ok: true, verified: true, summary: `결정 ${data.결정.length}개, 결과 ${data.결과.length}개, 미뤄진 일정 ${data.미뤄진_일정.length}개, 남은 일 ${data.남은_일.length}개`, data };
    } }],
  rules: [{ id: 'done', when: { at: '17:10', days: 'weekday' }, run(ctx) {
    const told = ctx.box('told');
    const p = ctx.ledger.projects({ follow: true, done: true }).filter((x) => x.stage === 'done' && !told.get(x.id)).find((x) => { const d = ctx.ledger.project(x.id)?.doneDay; return d && ctx.days.until(d) >= -3; });
    if (!p) return null;
    told.put({ id: p.id });
    return { event: 'cheer', text: ctx.speak('"{name}" 끝! 정말 수고했어.|"{name}" 끝! 정말 수고하셨어요.', { name: p.name }), buttons: [{ ask: `${p.name} 과제 돌아보기를 써 줘.`, label: '돌아보기' }, { id: 'dismiss', label: '괜찮아' }] };
  } }]
};
