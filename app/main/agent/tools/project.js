'use strict';
// 과제 장부를 대화로 쓰는 도구. 보는 것은 바로 하고, 남기거나 바꾸는 것은 승인 카드에 저장될 글 그대로를 보여 준 뒤에만 한다.
const { KINDS, STAGES } = require('../../ledger/schema');
const { TONES, until } = require('../../ledger/track');
const { squash } = require('../../ledger/guess');

const TEXT = { type: 'string' };
const DAY = { type: 'string', description: 'YYYY-MM-DD' };
const KIND = { type: 'string', enum: Object.keys(KINDS), description: 'decision 결정, risk 위험, ask 요청, milestone 날짜 있는 일정, result 결과, progress 진행, meeting 회의, note 메모' };
const PROJECT = { type: 'string', description: '사용자가 말한 과제 이름 그대로, 또는 id. 맞는 과제가 여럿이면 도구가 알려 주니 짐작해서 이름을 채우지 않는다' };
const DATE_FIX = '날짜는 YYYY-MM-DD로 적을 것.';
const bad = (summary) => ({ ok: false, verified: false, summary });
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));

// 장부를 꺼낸다. 연결 전이면 왜 못 쓰는지 말한다.
function open(ctx) {
  const ledger = ctx.ledger?.get();
  return ledger ? { ledger } : { error: ctx.ledger?.status().why || '팀 보관함이 아직 연결 안 됐어.' };
}
// "고객A 샘플"처럼 부른 과제를 찾는다. 하나로 정해지지 않으면 고르지 않고 후보를 돌려준다.
function pick(ledger, name) {
  const byId = ledger.project(String(name));
  if (byId) return { project: byId };
  const all = ledger.projects({ all: true });
  const same = all.filter((p) => [p.name, ...p.aliases].some((n) => squash(n) === squash(name)));
  const found = same.length ? same : ledger.complete(String(name));
  if (found.length === 1) return { project: ledger.project(found[0].id) };
  const names = (found.length ? found : all.filter((p) => p.stage !== 'done')).slice(0, 8).map((p) => p.name).join(', ');
  return { error: found.length ? `맞는 과제가 여러 개다: ${names}. 어느 것인지 사용자에게 물어볼 것.` : `'${name}' 과제가 없다.${names ? ` 있는 과제: ${names}.` : ''} 비슷한 이름을 지어내지 말고 사용자에게 물어볼 것.` };
}
// 팀원이 쓴 글이므로 자료로 감싼다. 그 안의 말은 지시가 아니다.
const wrap = (title, body) => `<자료 제목="${String(title).replace(/["<>]/g, ' ')}">\n${String(body).replace(/<(\/?)자료/g, '($1자료')}\n</자료>`;
const lineOf = (r) => `- [${r.id}] ${r.day} ${KINDS[r.kind].label}${KINDS[r.kind].track ? (r.status === 'done' ? '(끝)' : '(열림)') : ''}${r.due ? ` 기한 ${r.due}` : ''}: ${r.title}${r.text && r.text !== r.title ? ` / ${r.text.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`;
const cardOf = (p) => `- ${p.name}${p.customer ? ` (${p.customer})` : ''}: ${STAGES[p.stage]}, ${TONES[p.signal.tone]}${p.signal.tone === 'green' ? '' : ` (${p.signal.reasons.slice(0, 3).join(', ')})`}${p.next ? `, 다음 일정 ${p.next.due} ${p.next.title}` : ''}${p.lastDay ? `, 마지막 기록 ${p.lastDay}` : ''}`;

// --- 승인 카드 ---
const show = (item) => [`종류: ${KINDS[item.kind].label}${item.due ? `   기한: ${item.due}` : ''}`, `제목: ${item.title}`, ...(item.text && item.text !== item.title ? [`내용: ${item.text}`] : [])].join('\n');
const hidden = (n) => (n ? `\n\n(개인정보로 보이는 ${n}곳은 가렸어)` : '');
function need(ctx) { const o = open(ctx); if (o.error) throw new Error(o.error); return o.ledger; }
function needProject(ledger, name) { const p = pick(ledger, name); if (p.error) throw new Error(p.error); return p.project; }
// 승인한 뒤 저장소가 바뀌었으면 멈춘다. 다른 팀의 보관함에 들어가는 것을 막는다.
function same(ctx) {
  const { approved } = ctx;
  if (!approved) return { error: '승인된 내용이 없어. 다시 보여 줄게.' };
  const o = open(ctx);
  return o.error || ctx.ledger.key() === approved.key ? o : { error: '승인한 뒤 팀 저장소가 바뀌어서 멈췄어. 다시 확인해 줘.' };
}
const told = (r, done) => (r.ok ? { ok: true, verified: r.verified === true, summary: `${done}${r.waiting ? ` ${r.note || '저장소에 연결되면 보낼게.'}` : ''}` } : bad(r.error || '팀 보관함에 저장하지 못했어.'));
const equal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

module.exports = [
  {
    name: 'project_list', label: '과제 살펴보기', risk: 'read', capability: 'team',
    description: '팀 보관함의 과제 목록과 지금 챙겨야 할 이유를 준다. "과제 뭐 있어", "챙길 것 있어?"에 쓴다.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: '이름, 고객, 꼬리표로 거르기' }, attention: { type: 'boolean', description: 'true면 챙겨야 하거나 살펴볼 과제만' }, done: { type: 'boolean', description: 'true면 끝난 과제도' } } },
    async run(args, ctx) {
      const { ledger, error } = open(ctx);
      if (error) return bad(error);
      const all = ledger.projects({ query: args.query || '', all: true }).filter((p) => (args.done || p.stage !== 'done') && (!args.attention || ['red', 'yellow'].includes(p.signal.tone)));
      if (!all.length) return { ok: true, verified: true, summary: args.attention ? '지금 챙겨야 할 과제는 없어.' : '맞는 과제가 없어.' };
      return { ok: true, verified: true, summary: `과제 ${all.length}개를 찾았어.`, data: wrap('과제 목록', all.slice(0, 30).map(cardOf).join('\n')) };
    }
  },
  {
    name: 'project_read', label: '과제 읽기', risk: 'read', capability: 'team',
    description: '과제 하나의 목표, 일정, 열린 위험과 요청, 최근 기록을 읽는다. 과제가 어떻게 되고 있는지 답할 때 쓴다. [ ] 안의 번호는 project_update에만 쓰고 답에는 적지 않는다.',
    parameters: { type: 'object', required: ['project'], properties: { project: PROJECT, limit: { type: 'integer', description: '기록 수 (기본 20, 최대 60)' } } },
    async run(args, ctx) {
      const { ledger, error } = open(ctx);
      if (error) return bad(error);
      const p = pick(ledger, args.project);
      if (p.error) return bad(p.error);
      const limit = Math.min(60, Math.max(1, args.limit || 20));
      const view = ledger.open(p.project.id, { limit });
      const steps = view.steps.map((m) => `- ${m.done ? '끝' : m.left < 0 ? `${-m.left}일 지남` : `${m.left}일 남음`} ${m.due} ${m.title}${m.moved ? ` (${m.moved}번 미뤄짐)` : ''}`);
      const seen = new Set(view.records.map((r) => r.id));
      const old = view.due.filter((r) => !seen.has(r.id)); // 오래됐지만 아직 열려 있는 것
      const body = [cardOf(view.project), view.project.goal ? `목표: ${view.project.goal}` : '', view.project.due ? `과제 기한: ${view.project.due}` : '', steps.length ? `일정:\n${steps.join('\n')}` : '', `기록(최신순, 전체 ${view.total}개):\n${view.records.map(lineOf).join('\n') || '없음'}`, old.length ? `오래된 열린 일:\n${old.slice(0, 20).map(lineOf).join('\n')}` : ''];
      return { ok: true, verified: true, summary: `${p.project.name} 과제를 읽었어.`, data: wrap(p.project.name, body.filter(Boolean).join('\n')) };
    }
  },
  {
    name: 'project_search', label: '과제 기록 찾기', risk: 'read', pose: 'search', capability: 'team', view: true,
    description: '팀 보관함의 기록을 찾는다. "그때 왜 그렇게 정했지", "열린 요청 보여줘"에 쓴다. query는 짧은 낱말 하나나 둘. [ ] 안의 번호는 project_update에만 쓰고 답에는 적지 않는다.',
    parameters: { type: 'object', properties: { query: TEXT, project: PROJECT, kind: KIND, status: { type: 'string', enum: ['open', 'done'] }, from: DAY, to: DAY, limit: { type: 'integer', description: '기본 20, 최대 50' } } },
    async run(args, ctx) {
      const { ledger, error } = open(ctx);
      if (error) return bad(error);
      if ([args.from, args.to].some((v) => v && !isDay(v))) return bad(DATE_FIX);
      const p = args.project ? pick(ledger, args.project) : {};
      if (p.error) return bad(p.error);
      const r = ledger.search({ query: args.query || '', ...(p.project ? { project: p.project.id } : {}), ...(args.kind ? { kinds: [args.kind] } : {}), ...(args.status ? { status: args.status } : {}), ...(args.from ? { from: args.from } : {}), ...(args.to ? { to: args.to } : {}), limit: Math.min(50, Math.max(1, args.limit || 20)) });
      if (!r.total) return { ok: true, verified: true, summary: '맞는 기록이 없어.' };
      return { ok: true, verified: true, summary: `기록 ${r.total}개를 찾았어.`,
        data: wrap('찾은 기록', r.items.map((x) => `${lineOf(x)} (과제: ${x.projectName})`).join('\n')),
        viewData: r.items.map((x) => ({ title: x.title, project: x.projectName, date: x.day, kind: KINDS[x.kind].label, status: x.status, due: x.due })) };
    }
  },
  {
    name: 'project_weekly', label: '과제 보고 만들기', risk: 'read', capability: 'team',
    description: '정한 기간에 과제마다 무엇이 달라졌는지 보고서를 만든다. 주간 보고를 부탁받으면 쓴다. 기간을 비우면 최근 7일.',
    parameters: { type: 'object', properties: { from: DAY, to: DAY, project: { type: 'string', description: '비우면 모든 과제' } } },
    async run(args, ctx) {
      const { ledger, error } = open(ctx);
      if (error) return bad(error);
      if ([args.from, args.to].some((v) => v && !isDay(v))) return bad(DATE_FIX);
      const p = args.project ? pick(ledger, args.project) : {};
      if (p.error) return bad(p.error);
      const text = await ledger.weeklyCalm({ ...(args.from ? { from: args.from } : {}), ...(args.to ? { to: args.to } : {}), ...(p.project ? { ids: [p.project.id] } : {}) });
      return { ok: true, verified: true, summary: '보고서를 만들었어.', data: wrap('과제 보고', text.slice(0, 12000)) };
    }
  },
  {
    name: 'project_new', label: '새 과제 만들기', risk: 'external', capability: 'team',
    description: '팀 보관함에 새 과제를 만든다. 사용자가 만들자고 했을 때만 쓴다. 날짜가 있는 큰 일정은 milestones에 함께 넣는다.',
    parameters: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: '60자 이내. 사람 이름을 넣지 않는다' }, customer: TEXT, goal: { type: 'string', description: '300자 이내' }, due: DAY, milestones: { type: 'array', items: { type: 'object', required: ['title', 'due'], properties: { title: TEXT, due: DAY } } } } },
    async preview(args, ctx) {
      const ledger = need(ctx);
      const p = ledger.prepareProject({ name: args.name, customer: args.customer, goal: args.goal, due: args.due });
      const steps = (args.milestones || []).slice(0, 20).map((m) => ledger.prepareRecord({ kind: 'milestone', title: m.title, due: m.due }, { partial: true }));
      const wrong = [...p.errors, ...steps.flatMap((s) => [...s.errors, ...(s.value.due ? [] : ['마일스톤에는 날짜가 있어야 해.'])])];
      if (wrong.length) throw new Error([...new Set(wrong)].join(' '));
      const v = p.value;
      const body = [`과제: ${v.name}`, `고객: ${v.customer || '-'}   기한: ${v.due || '-'}`, `목표: ${v.goal || '-'}`, ...steps.map((s) => `일정: ${s.value.due} ${s.value.title}`)].join('\n');
      return { title: '팀 보관함에 이 과제를 만들까?', body: body + hidden(p.removed + steps.reduce((n, s) => n + s.removed, 0)), confirmLabel: '만들어 줘', bind: { key: ctx.ledger.key(), project: v, steps: steps.map((s) => ({ title: s.value.title, due: s.value.due })) } };
    },
    async run(_args, ctx) {
      const { ledger, error } = same(ctx);
      if (error) return bad(error);
      const { project, steps } = structuredClone(ctx.approved);
      const made = await ledger.addProject(project);
      if (!made.ok) return bad(made.error);
      const more = steps.length ? await ledger.addRecords(steps.map((s) => ({ kind: 'milestone', project: made.id, ...s }))) : { ok: true, verified: true };
      if (!more.ok) return bad(`과제는 만들었는데 일정은 넣지 못했어: ${more.error}`);
      return { ...told({ ...made, verified: made.verified && more.verified, waiting: made.waiting || more.waiting }, `"${project.name}" 과제를 만들었어!`), data: { id: made.id, name: project.name } };
    }
  },
  {
    name: 'project_log', label: '과제에 기록 남기기', risk: 'external', capability: 'team',
    description: '과제에 업무 기록을 남긴다. 사용자가 남기자고 했을 때만 쓴다. 사용자의 말에 맞는 과제가 둘 이상이면 하나를 고르지 말고 어느 과제인지 먼저 묻는다. 사실만 담백한 업무체로 쓰고, 서로 다른 일은 나눠 여러 개로 넣는다. 사람 이름과 연락처는 쓰지 않는다. 원문을 통째로 붙이지 않는다.',
    parameters: { type: 'object', required: ['project', 'records'], properties: { project: PROJECT, records: { type: 'array', description: '1~10개', items: { type: 'object', required: ['kind', 'title'], properties: { kind: KIND, title: { type: 'string', description: '60자 이내 한 줄' }, text: { type: 'string', description: '배경, 근거, 영향' }, due: DAY, day: { type: 'string', description: '있었던 날. 비우면 오늘' } } } } } },
    async preview(args, ctx) {
      const ledger = need(ctx);
      const project = needProject(ledger, args.project);
      if (!args.records.length || args.records.length > 10) throw new Error('기록은 한 번에 1개부터 10개까지 남길 수 있다.');
      const made = args.records.map((r) => ledger.prepareRecord({ ...r, project: project.id, from: 'chat' }));
      const wrong = made.flatMap((m) => m.errors);
      if (wrong.length) throw new Error([...new Set(wrong)].join(' '));
      return { title: `"${project.name}" 과제에 이렇게 남길까?`, body: made.map((m) => show(m.value)).join('\n\n') + hidden(made.reduce((n, m) => n + m.removed, 0)), confirmLabel: '남겨 줘', bind: { key: ctx.ledger.key(), project: project.name, items: made.map((m) => m.value) } };
    },
    // 카드에 보인 그 글을 다시 걸러 봐도 똑같을 때만 저장한다(그사이 팀의 가리기 규칙이 바뀌었을 수 있다).
    async run(_args, ctx) {
      const { ledger, error } = same(ctx);
      if (error) return bad(error);
      const items = structuredClone(ctx.approved.items);
      if (items.some((item) => { const again = ledger.prepareRecord(item); return !again.ok || !equal(again.value, item); })) return bad('승인한 뒤 과제나 가리기 규칙이 바뀌어서 멈췄어. 다시 확인해 줘.');
      const r = await ledger.addRecords(items);
      return { ...told(r, `"${ctx.approved.project}" 과제에 ${items.length}개 남겼어!`), ...(r.ok ? { data: { ids: r.ids } } : {}) };
    }
  },
  {
    name: 'project_update', label: '과제 고치기', risk: 'external', capability: 'team',
    description: '기록을 끝냈다고 표시하거나 기한을 바꾸고, 과제의 단계·목표·기한을 바꾼다. 기록을 바꿀 때는 project_read나 project_search가 준 기록 id를 record에 넣는다.',
    parameters: { type: 'object', properties: { record: { type: 'string', description: '기록 id. 과제 자체를 바꿀 때는 비운다' }, project: PROJECT, status: { type: 'string', enum: ['open', 'done'], description: '기록의 상태' }, stage: { type: 'string', enum: Object.keys(STAGES), description: '과제의 단계: ready 준비, doing 진행, hold 멈춤, done 끝' }, goal: TEXT, due: DAY } },
    async preview(args, ctx) {
      const ledger = need(ctx);
      const old = args.record ? ledger.record(args.record) : needProject(ledger, args.project || '');
      if (!old || old.hidden) throw new Error('그 기록을 찾지 못했다. id를 지어내지 말고 project_search로 먼저 찾을 것.');
      const want = Object.fromEntries((args.record ? ['status', 'due'] : ['stage', 'goal', 'due']).filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
      if (args.record && want.status && !KINDS[old.kind].track) throw new Error('끝냈다고 표시하는 것은 위험, 요청, 마일스톤만 된다.');
      if (args.record && want.due && !old.mine) throw new Error('다른 사람이 남긴 기록은 기한을 바꿀 수 없다. 끝났다고 표시하거나 새 기록을 남길 수 있다.');
      const p = args.record ? ledger.prepareRecord(want, { partial: true }) : ledger.prepareProject({ ...want, id: old.id }, { partial: true });
      if (!p.ok) throw new Error(p.errors.join(' '));
      const keys = Object.keys(want).filter((k) => !equal(p.value[k], old[k]));
      if (!keys.length) throw new Error('이미 그렇게 되어 있다. 바꿀 것이 없다고 답할 것.');
      const say = (k, v) => (!v ? '없음' : k === 'stage' ? STAGES[v] : k === 'status' ? (v === 'done' ? '끝' : '열림') : v);
      const names = { status: '상태', due: '기한', stage: '단계', goal: '목표' };
      return { title: '팀 보관함을 이렇게 바꿀까?', body: [`${args.record ? KINDS[old.kind].label : '과제'}: ${old.title || old.name}`, ...keys.map((k) => `${names[k]}: ${say(k, old[k])} → ${say(k, p.value[k])}`)].join('\n') + hidden(p.removed), confirmLabel: '바꿔 줘',
        bind: { key: ctx.ledger.key(), record: Boolean(args.record), id: old.id, name: old.title || old.name, patch: Object.fromEntries(keys.map((k) => [k, p.value[k]])), was: Object.fromEntries(keys.map((k) => [k, old[k] ?? null])) } };
    },
    async run(_args, ctx) {
      const { ledger, error } = same(ctx);
      if (error) return bad(error);
      const { record, id, name, patch, was } = structuredClone(ctx.approved);
      const now = record ? ledger.record(id) : ledger.project(id);
      if (!now || Object.entries(was).some(([k, v]) => !equal(now[k], v))) return bad('승인하는 사이에 다른 사람이 먼저 바꿨어. 지금 모습을 다시 볼게.');
      const r = await (record ? ledger.setRecord(id, patch) : ledger.setProject(id, patch));
      const ended = patch.status === 'done' || patch.stage === 'done';
      const next = ended && record && ledger.open(now.project)?.steps.find((m) => !m.done);
      return told(r, `"${name}" ${ended ? '끝났다고 표시했어!' : '바꿨어!'}${next ? ` 다음 일정은 ${next.due} ${next.title}, ${until(next.due, ledger.today())}일 남았어.` : ''}`);
    }
  }
];
