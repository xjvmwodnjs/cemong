/* 진짜 preload가 없을 때(브라우저로 index.html만 열어 화면을 다듬을 때) 쓰는 가짜 과제 장부. 가명 자료만 있고 저장하지 않는다 */
(function (root) {
  'use strict';
  if (!root.cemong || root.cemong.ledger) return;
  const DAY = 86400000;
  const day = (n) => { const d = new Date(Date.now() + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const iso = (n) => new Date(Date.now() + n * DAY).toISOString();
  const left = (d) => Math.round((Date.parse(d) - Date.parse(day(0))) / DAY);
  let serial = 0;
  const rec = (project, kind, title, n, more = {}) => ({ id: `r${serial += 1}`, project, kind, title, text: '', day: day(n), due: null, status: ['risk', 'ask', 'milestone'].includes(kind) ? 'open' : '',
    tags: [], from: 'direct', by: '공정 담당', mine: false, thanks: 0, thanked: false, edited: false, createdAt: iso(n), ...more });
  const projects = [
    { id: 'p1', name: '고객A 신규 샘플', customer: '고객A', goal: '1차 샘플을 평가까지 마치고 양산 조건을 정한다.', stage: 'doing', due: day(24), follow: true, fresh: true },
    { id: 'p2', name: '고객B 설계 규칙 문의', customer: '고객B', goal: '', stage: 'doing', due: null, follow: false, fresh: false },
    { id: 'p3', name: '보고 양식 통일', customer: '', goal: '', stage: 'done', due: null, follow: false, fresh: false }
  ].map((p) => ({ aliases: [], tags: [], by: '공정 담당', createdAt: iso(-21), ...p }));
  const records = [
    rec('p1', 'risk', '검사 장비 점검으로 출하가 밀릴 수 있음', -4, { text: '점검이 이틀 잡혀 있어 다른 장비 배정을 요청했다.', due: day(1), thanks: 1 }),
    rec('p1', 'decision', '1차 샘플은 조건 B로 진행', -14, { text: '조건 A는 편차가 커서 2차에서 다시 본다.', mine: true }),
    rec('p1', 'milestone', '조건 확정', -21, { due: day(-9), status: 'done' }),
    rec('p1', 'milestone', '1차 샘플 출하', -21, { due: day(4), mine: true }),
    rec('p1', 'milestone', '고객 평가 결과', -21, { due: day(14) }),
    rec('p2', 'ask', '규칙 3번 해석 확인', -14, { due: day(-1) })
  ];

  const info = { name: '예시 팀', managers: ['user-demo'], keepMonths: 0 };
  const listeners = [];
  const real = root.cemong.on;
  root.cemong.on = (type, cb) => { if (type === 'data:changed') listeners.push(cb); return real(type, cb); };
  const ok = (more = {}) => { setTimeout(() => listeners.forEach((cb) => cb({ kind: 'ledger' })), 50); return { ok: true, verified: true, waiting: false, removed: 0, ...more }; };
  const of = (id) => records.filter((r) => r.project === id).sort((a, b) => b.day.localeCompare(a.day));
  const find = (id) => records.find((r) => r.id === id);
  const drop = (id) => { records.splice(records.indexOf(find(id)), 1); return ok(); };
  function signal(p, open) {
    if (p.stage === 'done') return { tone: 'gray', reasons: ['끝난 과제'] };
    const late = open.find((r) => r.due && left(r.due) < 0);
    if (late) return { tone: 'red', reasons: [`'${late.title}' ${-left(late.due)}일 지남`] };
    const near = open.find((r) => r.due && left(r.due) <= 3);
    return near ? { tone: 'yellow', reasons: [`'${near.title}' ${left(near.due)}일 남음`] } : { tone: 'green', reasons: ['기한과 위험에 걸린 것 없음'] };
  }
  function card(p) {
    const open = of(p.id).filter((r) => r.status === 'open');
    const next = open.filter((r) => r.kind === 'milestone').sort((a, b) => a.due.localeCompare(b.due))[0];
    return { ...p, place: root.cemong.org?.placeOf(p.id) || null, count: of(p.id).length, signal: signal(p, open), next: next ? { title: next.title, due: next.due, left: left(next.due) } : null };
  }
  // 진짜 앱의 개인정보 빼기(app/main/team/redact.js)를 흉내만 낸 것
  function hide(text) {
    let removed = 0;
    const out = String(text || '').replace(/[\w.+-]+@[\w.-]+\.\w{2,}|01\d-\d{3,4}-\d{4}/g, () => { removed += 1; return '[연락처]'; });
    return { out, removed };
  }

  root.cemong.ledger = {
    status: async () => ({ ok: true, on: true, where: '예시 폴더', name: '예시 팀', alias: '연습 담당', at: iso(0), waiting: 0, erasing: 0, broken: 0, records: records.length, basket: 0 }),
    sync: async () => ({ ok: true }),
    info: async () => ({ ok: true, info: { ...info }, me: 'user-demo', manager: info.managers.includes('user-demo') }),
    people: async () => ok({ items: [['user-demo', '공정 담당', true], ['user-b', '설비 담당', false], ['user-c', '수율 담당', false], ['user-d', '시험 담당', false]].map(([id, alias, me]) => ({ id, alias, me })) }),
    async setInfo(p) { Object.assign(info, p, { managers: p.managers.length ? p.managers : ['user-demo'] }); return ok({ info }); },
    mine: async () => ({ ok: true, count: records.filter((r) => r.mine).length, alias: '연습 담당' }),
    async eraseMine() { for (const r of records.filter((x) => x.mine)) records.splice(records.indexOf(r), 1); return ok(); },
    projects: async () => ({ ok: true, items: projects.map(card) }),
    async open(p) {
      const id = p?.id || p;
      const project = projects.find((x) => x.id === (find(id)?.project || id));
      if (!project) return { ok: false, error: '없는 과제야.' };
      const list = of(project.id);
      const c = card(project);
      const steps = list.filter((r) => r.kind === 'milestone').sort((a, b) => a.due.localeCompare(b.due))
        .map((r) => ({ id: r.id, title: r.title, due: r.due, done: r.status === 'done', doneDay: r.status === 'done' ? r.due : null, left: left(r.due), moved: 0, first: r.due }));
      return { ok: true, project: c, signal: c.signal, records: list, total: list.length, due: list.filter((r) => r.status === 'open'), fix: [], steps, history: list.map((r) => ({ at: r.createdAt, by: r.by, title: r.title, text: '기록을 남김' })) };
    },
    async addProject(p) { projects.unshift({ aliases: [], tags: [], by: '연습 담당', createdAt: iso(0), follow: true, fresh: false, ...p, id: `p${serial += 1}` }); return ok({ id: projects[0].id, found: 0 }); },
    async setProject(id, patch) { Object.assign(projects.find((p) => p.id === id), patch); return ok(); },
    async follow(id, on) { projects.find((p) => p.id === id).follow = on; return ok(); },
    seen: async () => ({ ok: true }),
    async preview(p) {
      const { out, removed } = hide(p.text);
      const kind = /위험|지연|늦|밀/.test(p.text) ? 'risk' : /결정|확정/.test(p.text) ? 'decision' : 'progress';
      return { ok: true, item: { text: out }, errors: [], removed, guess: { kind, due: null } };
    },
    async add(items) {
      for (const x of items) { const { out } = hide(x.text); const title = (x.title || out.split('\n')[0]).slice(0, 60); records.push(rec(x.project, x.kind, title, 0, { ...x, title, text: out, mine: true, by: '연습 담당' })); }
      return ok();
    },
    async set(id, patch) { Object.assign(find(id), patch); return ok(); },
    async rewrite(id, patch) { Object.assign(find(id), patch); return ok(); },
    erase: async (id) => drop(id), report: async (id) => drop(id),
    async thank(id) { const r = find(id); r.thanks += 1; r.thanked = true; return ok(); },
    basket: async () => ({ ok: true, items: [] }),
    show: async () => ({ ok: true }),
    async complete(part) { const s = String(part).replace(/\s+/g, ''); return { ok: true, items: projects.filter((p) => p.stage !== 'done' && p.name.replace(/\s+/g, '').includes(s)) }; },
    async parse(line) {
      const p = projects.find((x) => String(line).startsWith(`#${x.name}`));
      if (!p) return { ok: false, error: '어느 과제인지 골라 줘.' };
      const { out, removed } = hide(String(line).slice(p.name.length + 1).trim());
      return { ok: Boolean(out), error: out ? undefined : '내용을 적어 줘.', project: { id: p.id, name: p.name }, removed, item: { title: out.slice(0, 60), text: out, kind: /밀릴|위험/.test(out) ? 'risk' : 'progress', due: null } };
    },
    async addLine(line) { const p = await this.parse(line); return { ...(await this.add([{ project: p.project.id, ...p.item }])), id: records.at(-1).id, project: p.project, said: `"${p.item.title}" 보관함에 넣었어!` }; },
    distill: async (p) => ({ ok: true, by: 'rule', project: null, items: String(p.text).split('\n').filter(Boolean).slice(0, 12).map((title) => ({ kind: 'progress', title: title.slice(0, 60), text: '', due: null })) }),
    brief: async (id) => ({ ok: true, markdown: `# ${projects.find((p) => p.id === id).name}\n` }),
    weekly: async () => ({ ok: true, markdown: projects.map((p) => `## ${p.name}\n\n${of(p.id).map((r) => `- ${r.title}`).join('\n')}`).join('\n\n') })
  };
})(window);
