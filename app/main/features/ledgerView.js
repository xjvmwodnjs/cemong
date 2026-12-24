'use strict';
// 기능이 보는 팀 보관함(ctx.ledger). 보기와 창 열기만 있고, 남기거나 바꾸는 일은 ctx.use('project_log' 등)로 승인 카드를 거친다.
const { TONES } = require('../ledger/track');
const { KINDS } = require('../ledger/schema');
const { key: dayKey } = require('./days');

const project = ({ id, name, customer, goal, stage, due, signal, next, lastDay, open, count, follow, fresh }) => ({ id, name, customer, goal, stage, due, tone: signal.tone, toneLabel: TONES[signal.tone], reasons: signal.reasons, next, lastDay, open, count, follow, fresh });
const record = ({ id, project: p, projectId, projectName = '', kind, title, text, day, due, status, tags, by, mine, thanks, updatedAt }) => ({ id, project: projectId || p, projectName, kind, kindLabel: KINDS[kind].label, title, text, day, due, status, tags, by, mine, thanks, updatedAt });

function createLedgerView({ ledger, show = () => {} }) {
  const l = () => ledger?.get() || null;
  return {
    // 과제 목록. 챙겨야 할 것이 먼저 온다. 끝난 과제는 done: true일 때만.
    projects({ query = '', follow = false, attention = false, done = false } = {}) {
      return (l()?.projects({ query, follow, all: true }) || []).filter((p) => (done || p.stage !== 'done') && (!attention || ['red', 'yellow'].includes(p.signal.tone))).map(project);
    },
    // 과제 하나를 펼친다. 기록은 최신 먼저, 열린 일(due)은 기한 먼저.
    project(id) {
      const view = l()?.open(String(id), { limit: 100 });
      if (!view) return null;
      const name = view.project.name;
      const ended = view.project.stage === 'done' && view.history.find((h) => h.what === 'project' && h.field === 'stage' && h.after === 'done');
      return { ...project(view.project), doneDay: ended ? dayKey(new Date(ended.at)) : null, records: view.records.map((r) => record({ ...r, projectName: name })), steps: view.steps, openItems: view.due.map((r) => record({ ...r, projectName: name })) };
    },
    records({ query = '', project: id, kind, status, from, to, mine = false, limit = 50 } = {}) {
      const filter = { query, limit: Math.min(200, limit), mine, ...(id ? { project: String(id) } : {}), ...(kind ? { kinds: [].concat(kind) } : {}), ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
      return (l()?.search(filter).items || []).map(record);
    },
    // 과제에 담을 만하다고 골라 둔 것. 아직 팀에 나가지 않은 내 PC의 제안이다.
    basket: () => (l() ? ledger.basket().list() : []).map(({ id, feedId, project: p, projectName, kind, title, text, due }) => ({ id, feedId, project: p, projectName, kind, kindLabel: KINDS[kind].label, title, text, due })),
    report: ({ from, to, follow = false } = {}) => l()?.weekly({ ...(from ? { from } : {}), ...(to ? { to } : {}), follow }) || '',
    // 팀 보관함 창의 그 자리를 연다: { project }, { record }, { basket: true }
    show: (at = {}) => { show(at.basket ? { basket: true } : at.record ? { record: String(at.record) } : at.project ? { project: String(at.project) } : {}); }
  };
}
module.exports = { createLedgerView };
