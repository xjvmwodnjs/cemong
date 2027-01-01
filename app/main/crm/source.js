'use strict';
// CE몽이 가진 것(과제 기록, 팀 이슈, 먹인 자료)을 업무 시스템에 올릴 칸으로 바꾼다. 여기서는 읽기만 한다.
const { STAGES, LEVELS, STATES } = require('./table');
const TELLING = { decision: '결정', result: '결과', risk: '위험', milestone: '일정', ask: '요청' }; // 올릴 만한 기록. 진행과 메모처럼 잦은 것은 올리자고 하지 않는다
const LAST = 5;
const day = (v) => `${Number(v.slice(5, 7))}/${Number(v.slice(8, 10))}`;
const lineOf = (r) => `${day(r.day)} ${TELLING[r.kind]}: ${r.title}${r.due ? ` (~${day(r.due)})` : ''}`;

function fromProject(ledger, id) {
  const v = ledger?.open(id, { limit: 200 });
  if (!v) return null;
  const p = v.project;
  const telling = v.records.filter((r) => TELLING[r.kind]);
  return { ref: p.id, kind: 'project', title: p.name, from: '과제 기록', lines: telling.slice(0, 30).map(lineOf),
    fields: { name: p.name, customer: p.customer || '', stage: p.stage || 'doing', due: p.due || '', goal: p.goal || '', next: p.next ? `${p.next.title} (${p.next.due})` : '',
      risk: v.due.filter((r) => r.kind === 'risk').slice(0, 5).map((r) => r.title).join('\n'), recent: telling.slice(0, LAST).map(lineOf).join('\n') } };
}
function fromIssue(issue) {
  const lines = (issue.history || []).filter((h) => h?.text).map((h) => `${day(String(h.at || issue.updatedAt))} ${h.text}`).reverse();
  return { ref: issue.id, kind: 'voc', title: issue.title, from: '팀 이슈', lines: lines.slice(0, 30),
    fields: { title: issue.title, customer: issue.customer || '', project: issue.project || '', category: issue.category || '', severity: issue.severity || 'mid', status: issue.status || 'open', due: issue.due || '', next: issue.nextAction || '', text: issue.summary || '', log: lines.slice(0, LAST).join('\n') } };
}

// 먹인 자료가 VOC 같은지. 두 가지 이상이 함께 나올 때만 묻는다
const SIGNS = [/\bVOC\b|고객의?\s*(?:소리|불만)|클레임|컴플레인|complaint/i, /(?:확인|검토|회신|답변|조치|대응|개선|지원)(?:을|를)?\s*(?:부탁|요청|바랍)|please\s+(?:check|advise|confirm|reply)/i, /불량|이상\s*(?:발생|현상)|문제\s*(?:발생|제기)|오류|고장|미달|failure|defect|issue/i, /원인\s*(?:분석|파악)|재발\s*방지|대책|root\s*cause|8D\b/i, /문의\s*(?:드|사항)|질문\s*(?:드|사항)|요청\s*사항|inquiry|request/i, /고객|customer/i];
const looksVoc = (feed) => { const t = `${feed.title}\n${String(feed.text || '').slice(0, 6000)}`; const n = SIGNS.filter((re) => re.test(t)).length; return SIGNS[0].test(t) ? n >= 2 : n >= 3; };

const show = (f, v) => (f.options ? f.options[v] : f.key === 'stage' ? STAGES[v] : f.key === 'severity' ? LEVELS[v] : f.key === 'status' ? STATES[v] : '') || String(v ?? '');
module.exports = { fromProject, fromIssue, looksVoc, show };
