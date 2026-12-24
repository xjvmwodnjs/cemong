'use strict';
// 과제가 어디까지 왔고 무엇을 챙겨야 하는지 규칙으로 판단한다. AI를 부르지 않으며, 사람별로 세지 않는다.
const { STAGES, KINDS } = require('./schema');

const DAY = 86400000;
const QUIET_DAYS = 10; // 새 기록이 이만큼 없으면 알려 준다
const SOON_DAYS = 3;
const TONES = { red: '챙겨야 함', yellow: '살펴보기', green: '순조로움', gray: '쉬는 중' };
const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // 저장된 때는 세계 표준시라 이곳 날짜로 바꾼다
const until = (day, today) => Math.round((Date.parse(day) - Date.parse(today)) / DAY);
const quote = (title) => `'${title.length > 24 ? `${title.slice(0, 23)}…` : title}'`;

// 신호등과 그 이유. 이유 없는 빨간불은 없다.
function signalOf(project, { open = [], lastDay = '' } = {}, today) {
  if (project.stage === 'done') return { tone: 'gray', reasons: ['끝난 과제'] };
  if (project.stage === 'hold') return { tone: 'gray', reasons: ['멈춘 과제'] };
  const red = [];
  const yellow = [];
  if (project.due) {
    const d = until(project.due, today);
    if (d < 0) red.push(`과제 기한이 ${-d}일 지남`); else if (d <= SOON_DAYS) yellow.push(d ? `과제 기한 ${d}일 남음` : '과제 기한이 오늘');
  }
  for (const r of open.filter((x) => x.due)) {
    const d = until(r.due, today);
    const what = `${quote(r.title)} ${KINDS[r.kind].label}`;
    if (d < 0) red.push(`${what} ${-d}일 지남`); else if (d <= SOON_DAYS) yellow.push(d ? `${what} ${d}일 남음` : `${what} 오늘까지`);
  }
  const risks = open.filter((r) => r.kind === 'risk' && !r.due).length;
  if (risks) yellow.push(`열린 위험 ${risks}건`);
  const quiet = lastDay ? until(today, lastDay) : until(today, localDay(project.createdAt));
  if (quiet >= QUIET_DAYS) yellow.push(`${quiet}일째 새 기록 없음`);
  return red.length ? { tone: 'red', reasons: [...red, ...yellow] } : yellow.length ? { tone: 'yellow', reasons: yellow } : { tone: 'green', reasons: ['기한과 위험에 걸린 것 없음'] };
}

// 마일스톤 길. 날짜순이고, 날짜가 몇 번 밀렸는지 함께 준다.
function milestones(records, today) {
  return records.filter((r) => r.kind === 'milestone').sort((a, b) => (a.due || '').localeCompare(b.due || '') || a.id.localeCompare(b.id)).map((r) => {
    const moves = r.changes.filter((c) => c.field === 'due' && c.before && c.after);
    return { id: r.id, title: r.title, due: r.due, done: r.status === 'done', left: r.due ? until(r.due, today) : null,
      doneDay: r.status === 'done' ? localDay(r.changes.filter((c) => c.field === 'status' && c.after === 'done').at(-1)?.at || r.updatedAt) : null,
      moved: moves.filter((c) => c.after > c.before).length, first: moves[0]?.before || r.due };
  });
}

const FIELD = { name: '이름', customer: '고객', goal: '목표', stage: '단계', due: '기한', kind: '종류', title: '제목', text: '내용', status: '상태', project: '과제', day: '날짜' };
const show = (field, v) => (v === null || v === undefined || v === '' ? '없음' : field === 'stage' ? STAGES[v] || v : field === 'kind' ? KINDS[v]?.label || v : field === 'status' ? (v === 'done' ? '끝' : '열림') : String(v));
// 무엇이 언제 어떻게 바뀌었나. 최신이 먼저다.
function history(project, records, limit = 200) {
  const out = [{ at: project.createdAt, by: project.by, what: 'project', id: project.id, title: project.name, field: 'new', text: '과제를 만듦' }];
  const add = (what, item, title) => { for (const c of item.changes) out.push({ at: c.at, by: c.by, what, id: item.id, title, field: c.field, before: c.before, after: c.after, text: c.field === 'text' || c.field === 'goal' ? `${FIELD[c.field]} 고침` : `${FIELD[c.field]}: ${show(c.field, c.before)} → ${show(c.field, c.after)}` }); };
  add('project', project, project.name);
  for (const r of records) { out.push({ at: r.createdAt, by: r.by, what: 'record', id: r.id, title: r.title, field: 'new', text: `${KINDS[r.kind].label} 기록을 남김` }); add('record', r, r.title); }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

const inline = (value) => String(value || '').replace(/\s+/g, ' ').trim().replace(/[\\`*_{}[\]<>#|]/g, (c) => (c === '[' || c === ']' ? c : `\\${c}`));
const short = (value, n) => { const t = inline(value); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const line = (r, today) => `- ${inline(r.title)}${r.due && r.status !== 'done' ? ` (${r.due}까지${until(r.due, today) < 0 ? `, ${-until(r.due, today)}일 지남` : ''})` : ''}${r.text && inline(r.text) !== inline(r.title) ? `: ${short(r.text, 160)}` : ''}`;

// 과제 한 장. 보고나 인계에 그대로 붙일 수 있게 담백한 업무체로 쓴다.
function briefMarkdown({ project, signal, records, steps }, today) {
  const out = [`# ${inline(project.name)}`, '', `- 단계: ${STAGES[project.stage]} (${TONES[signal.tone]})`];
  if (project.customer) out.push(`- 고객: ${inline(project.customer)}`);
  if (project.goal) out.push(`- 목표: ${inline(project.goal)}`);
  if (project.due) out.push(`- 기한: ${project.due}`);
  if (signal.tone !== 'green') out.push(`- 살펴볼 것: ${signal.reasons.map(inline).join(', ')}`);
  const block = (title, rows) => { if (rows.length) out.push('', `## ${title}`, '', ...rows); };
  block('일정', steps.map((m) => `- [${m.done ? 'x' : ' '}] ${m.due} ${inline(m.title)}${m.moved ? ` (${m.moved}번 미뤄짐, 처음 ${m.first})` : ''}`));
  for (const [kind, title] of [['risk', '열린 위험'], ['ask', '열린 요청']]) block(title, records.filter((r) => r.kind === kind && r.status === 'open').map((r) => line(r, today)));
  for (const [kind, title, n] of [['decision', '결정한 것', 10], ['result', '결과', 10], ['progress', '최근 진행', 8], ['meeting', '회의', 5]]) block(title, records.filter((r) => r.kind === kind).slice(0, n).map((r) => `${line(r, today)} _${r.day}_`));
  return `${out.join('\n').trim()}\n`;
}

// 여러 과제의 기간 보고. 달라진 것이 없는 과제는 마지막에 이름만 적는다.
function periodMarkdown(list, { from, to, title = '과제 주간 보고' }) {
  const out = [`# ${title}`, '', `기간: ${from} ~ ${to}`];
  const quiet = [];
  for (const { project, signal, records, steps } of list) {
    const fresh = records.filter((r) => r.day >= from && r.day <= to);
    const open = records.filter((r) => r.status === 'open');
    const next = steps.find((m) => !m.done);
    const slips = records.filter((r) => r.kind === 'milestone').flatMap((r) => r.changes.filter((c) => c.field === 'due' && c.before && c.after > c.before && localDay(c.at) >= from && localDay(c.at) <= to).map((c) => `- ${inline(r.title)}: ${c.before} → ${c.after}`));
    if (!fresh.length && !slips.length && signal.tone !== 'red') { quiet.push(inline(project.name)); continue; }
    out.push('', `## ${inline(project.name)}${project.customer ? ` (${inline(project.customer)})` : ''}`, '', `${STAGES[project.stage]} · ${TONES[signal.tone]}${signal.tone === 'green' ? '' : `: ${signal.reasons.map(inline).join(', ')}`}`);
    const block = (name, rows) => { if (rows.length) out.push('', `**${name}**`, '', ...rows); };
    for (const [kind, name] of [['result', '결과'], ['decision', '결정'], ['progress', '진행'], ['meeting', '회의'], ['note', '메모']]) block(name, fresh.filter((r) => r.kind === kind).map((r) => line(r, to)));
    block('미뤄진 일정', slips);
    block('남은 위험과 요청', open.filter((r) => r.kind !== 'milestone').map((r) => line(r, to)));
    if (next) block('다음 일정', [`- ${next.due} ${inline(next.title)}`]);
  }
  if (quiet.length) out.push('', '## 달라진 것 없음', '', quiet.join(', '));
  if (out.length === 3) out.push('', '이 기간에 남긴 기록이 없습니다.');
  return `${out.join('\n').trim()}\n`;
}

module.exports = { signalOf, milestones, history, briefMarkdown, periodMarkdown, until, TONES, FIELD, QUIET_DAYS };
