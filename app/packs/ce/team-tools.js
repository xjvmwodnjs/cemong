'use strict';
// 팀 이슈. 공유는 매번 승인받고, 카드에는 실제 저장될 글이 그대로 보인다.
const { buildOverview } = require('../../main/team/report');
const FIELD = { type: 'string' };
const SEVERITY = { high: '높음', mid: '중간', low: '낮음' };
const STATUS = { open: '진행 중', waiting: '답 기다림', closed: '해결' };
const describe = (i) => [`제목: ${i.title}`, `고객: ${i.customer || '-'}   프로젝트: ${i.project || '-'}`, `분류: ${i.category}   심각도: ${SEVERITY[i.severity] || i.severity}   상태: ${STATUS[i.status] || i.status}`, `요약: ${i.summary}`, `다음 할 일: ${i.nextAction || '-'}   기한: ${i.due || '-'}`].join('\n');

module.exports = [
  {
    name: 'team_issues', label: '팀 이슈 보기', risk: 'read', capability: 'team', view: true,
    description: '팀에 공유된 이슈를 찾는다. 지금 챙겨야 할 것도 함께 준다.',
    parameters: { type: 'object', properties: { query: FIELD, customer: FIELD, status: { type: 'string', enum: ['open', 'waiting', 'closed'] } } },
    async run(args, { team, now }) {
      const t = team();
      if (!t) return { ok: false, verified: false, summary: '팀 저장소가 아직 연결 안 됐어. 설정 → 팀 보관함에서 골라 줘.' };
      const at = await t.status(); // 닿지 않는데 "0건"이라고 답하지 않는다
      if (!at.ok) return { ok: false, verified: false, summary: at.error || '팀 저장소에 연결하지 못했어.' };
      const list = await t.list(args);
      const o = buildOverview(await t.list({}), { now: now() });
      return { ok: true, verified: true, summary: `이슈 ${list.length}건을 찾았어.`, data: { issues: list.slice(0, 20).map(({ history, ...i }) => i), attention: o.attention.slice(0, 10).map((a) => ({ title: a.issue.title, reasons: a.reasons })) } };
    }
  },
  {
    name: 'team_share_issue', label: '팀에 이슈 공유', risk: 'external', capability: 'team',
    description: '정리한 이슈 하나를 팀에 올린다. 사용자가 공유하자고 했을 때만 쓴다. 원문을 붙이지 말고 요약만 쓴다. 문체는 담백한 업무체.',
    parameters: {
      type: 'object', required: ['title', 'summary'],
      properties: { title: { type: 'string', description: '80자 이내' }, summary: { type: 'string', description: '600자 이내. 상황, 영향, 현재 상태' }, customer: FIELD, project: FIELD, category: FIELD, severity: { type: 'string', enum: ['high', 'mid', 'low'] }, status: { type: 'string', enum: ['open', 'waiting', 'closed'] }, nextAction: FIELD, due: { type: 'string', description: 'YYYY-MM-DD' } }
    },
    async preview(a, { prepareIssue, getConfig, teamAt = () => getConfig().team.dir }) {
      const p = await prepareIssue(a);
      const masked = (p.hits || []).reduce((n, h) => n + h.count, 0);
      return { title: '팀에게 이렇게 보여. 올릴까?', body: (p.issue ? describe(p.issue) : p.errors.join('\n')) + (masked ? `\n\n(민감해 보이는 ${masked}곳은 가렸어)` : ''), confirmLabel: '팀에 올려줘', bind: { ok: p.ok, issue: p.issue, errors: p.errors, masked, dir: teamAt() } };
    },
    // 승인 카드에 보인 그 이슈를, 그때의 팀 저장소에만 올린다.
    async run(_args, { shareIssue, approved, bus }) {
      if (!approved?.ok) return { ok: false, verified: false, summary: (approved?.errors || []).join(' ') || '공유할 내용을 다시 확인해 줘.' };
      const r = await shareIssue(structuredClone(approved.issue), approved.dir);
      if (r.ok) bus.emit('data', { kind: 'team' });
      return { ok: r.ok === true, verified: r.verified === true, summary: r.ok ? `팀에 올렸어!${approved.masked ? ` 연락처 같은 민감한 정보 ${approved.masked}곳은 가리고 올렸어.` : ''}` : (r.error || '팀에 올리지 못했어.') };
    }
  }
];
