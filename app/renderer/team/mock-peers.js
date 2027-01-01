/* 진짜 preload가 없을 때(브라우저로 index.html만 열어 화면을 다듬을 때) 쓰는 가짜 동료 우편함. 주소에 ?peers=off를 붙이면 꺼진 모습이, ?peers=crowd를 붙이면 120명이 쓰는 모습이 나온다 */
(function (root) {
  'use strict';
  if (!root.cemong || root.cemong.peers) return;
  const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const how = new URLSearchParams(root.location?.search || '').get('peers');
  const off = how === 'off';
  const status = { ok: true, alias: '수율 담당', look: 'sprout', on: !off, off, why: off ? '동료 기능이 꺼져 있어.' : '', error: '', conflict: false, number: '7c1e-90ab', reply: 'auto', awake: false, autostart: false };
  const person = (id, alias, look, role, more = {}) => ({ id, alias, look, role, number: '19fa-c2d0', changed: false, twin: false, away: false, notes: [], ...more });
  const people = [
    person('u-b', '공정 담당', 'cat', '알파·베타 식각 조건', { away: true, notes: [{ id: 'n1', title: '금요일까지 휴가', text: '급한 일은 품질 담당에게 물어봐 줘.', day: day(-1) }] }),
    person('u-c', '품질 담당', 'bear', '출하 검사, 불량 분석', { number: '5b20-11e7' }),
    person('u-d', '설계 담당', 'bot', '', { number: '88a1-0f3c', newNumber: 'e4d2-7716', changed: true }),
    person('u-e', '장비 담당', '', '', { number: '02bb-71c4' })
  ];
  if (how === 'crowd') { const jobs = ['공정', '장비', '품질', '설계', '신뢰성', '패키지', '테스트', '자재']; for (let i = 0; i < 116; i += 1) people.push(person(`c-${i}`, `${jobs[i % 8]} ${Math.floor(i / 8) + 1}파트`, ['sprout', 'cat', 'bear', 'bot', ''][i % 5], i % 3 ? `${['알파', '베타', '감마', '델타'][i % 4]} ${['평가', '양산 준비', '불량 분석'][i % 3]}` : '')); }
  const weekly = { title: '알파 주간 보고', day: day(-3), text: '알파 과제 수율이 88%에서 92%로 올랐다.\n조건 B로 바꾼 뒤 편차가 줄었고, 다음 주에 한 번 더 확인한다.\n담당: [이름]' };
  let sent = [
    { id: 's1', q: '알파 과제 수율이 얼마까지 올랐어?', wide: false, direct: false, at: ago(12), fresh: true, to: [{ peer: 'u-b', alias: '공정 담당', state: 'found', by: 'auto', when: ago(12), said: '', items: [weekly] }] },
    { id: 's2', q: '베타 원가는 언제 정해져?', wide: false, direct: false, at: ago(200), fresh: false, to: [{ peer: 'u-c', alias: '품질 담당', state: 'passed', items: [] }] },
    { id: 's3', q: '감마 샘플 두께 기준 아는 사람 있어?', wide: true, direct: false, at: ago(1500), fresh: false, to: [{ peer: 'u-b', alias: '공정 담당', state: 'found', by: 'shelf', when: ago(1500), said: '', items: [{ title: '감마 규격 정리', day: day(-9), text: '두께 기준은 0.35mm, 허용 오차는 0.02mm다.' }] }, { peer: 'u-c', alias: '품질 담당', state: 'found', by: 'auto', when: ago(1498), said: '', items: [{ title: '감마 검사 기준', day: day(-20), text: '두께는 다섯 군데를 재서 평균을 본다.' }] }, { peer: 'u-e', alias: '장비 담당', state: 'late' }] },
    { id: 's4', q: '알파 조건 B는 언제부터 썼어?', wide: false, direct: true, at: ago(1700), fresh: false, to: [{ peer: 'u-b', alias: '공정 담당', state: 'found', by: 'person', when: ago(1400), said: '지난주 화요일부터 썼어. 그 전 것은 조건 A야.', items: [] }] }
  ];
  let got = [
    { id: 'g1', peer: 'u-c', alias: '품질 담당', q: '감마 과제 검사 일정이 바뀌었어?', at: ago(35), state: 'waiting', direct: false, hints: [] },
    { id: 'g2', peer: 'u-b', alias: '공정 담당', q: '알파 샘플 출하일 알려 줘', at: ago(300), state: 'answered', by: 'auto', gave: ['알파 출하 계획'], said: '' }
  ];
  let role = '';
  let notes = [];
  let topics = [{ id: 't1', words: ['알파'], all: false, to: ['u-b', 'u-c'], away: true, on: true, hidden: [] }];
  // ?org=member 등을 함께 붙이면 조직을 나눈 팀처럼 보인다
  const org = ['member', 'lead', 'boss'].includes(new URLSearchParams(root.location?.search || '').get('org'));
  const seat = { 'u-b': ['1그룹 A파트', true], 'u-c': ['2그룹 C파트', false], 'u-d': ['1그룹 A파트 파트장', true], 'u-e': ['1그룹 B파트', false] };
  const team = org ? { home: { id: 'pa', name: '1그룹 A파트', kind: '파트' }, units: [{ id: 'pa', name: '1그룹 A파트', kind: '파트' }, { id: 'g1', name: '1그룹', kind: '그룹' }, { id: 'team', name: '공정팀', kind: '팀' }] } : null;
  if (org) for (const p of people) { const [where, near] = seat[p.id] || ['2그룹 D파트', false]; Object.assign(p, { where, near }); }
  let papers = how === 'plain' ? [] : [
    { id: 'd1', title: '3번 장비 점검 안내', day: day(0), state: 'ask' }, { id: 'rec:r1', title: '알파 · 세정 시간 표준', day: day(-1), state: 'ask', record: true },
    { id: 'd2', title: '보고서 양식 v3', day: day(-9), state: 'yes', all: true, to: [], unit: '', away: true }, { id: 'd3', title: '알파 내부 검토', day: day(-4), state: 'no' }
  ];
  let hushed = how === 'plain' ? [] : [{ id: 'h1', word: '감마' }];
  const files = [{ id: 'f1', title: '알파 주간 보고', day: day(-3) }, { id: 'f2', title: '알파 출하 계획', day: day(-6) }];
  const listeners = [];
  const real = root.cemong.on;
  root.cemong.on = (type, cb) => { if (type === 'data:changed') listeners.push(cb); return real(type, cb); };
  const ok = (more = {}) => { setTimeout(() => listeners.forEach((cb) => cb({ kind: 'peers' })), 60); return Promise.resolve({ ok: true, ...more }); };
  const now = () => ({ ...status, ...(status.off ? { waiting: 0, fresh: 0 } : { waiting: got.filter((g) => g.state === 'waiting').length, fresh: sent.filter((s) => s.fresh).length }) });
  const put = (list, item) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? { ...x, ...item } : x)) : [...list, { ...item, id: `x${Math.random().toString(16).slice(2)}` }]);

  root.cemong.peers = {
    status: async () => now(),
    all: async () => (status.on ? { ok: true, status: now(), people, sent, got, notes, topics, role, team, papers, hushed } : { ok: true, status: now() }),
    prepare: async ({ text }) => ({ ok: true, q: text, hits: [] }),
    ask({ to, text, direct }) {
      const list = to === 'all' ? people.filter((p) => !p.changed) : people.filter((p) => to.includes(p.id));
      const item = { id: `s${Date.now()}`, q: text, wide: to === 'all', direct, at: ago(0), fresh: false, to: list.map((p) => ({ peer: p.id, alias: p.alias, state: 'sent' })) };
      sent = [item, ...sent];
      setTimeout(() => { sent = sent.map((s) => (s.id === item.id ? { ...s, to: s.to.map((t, i) => (i ? t : { ...t, state: 'found', by: direct ? 'person' : 'auto', when: ago(0), said: direct ? '응, 이번 주에 바뀌었어. 표로 정리해서 올려 둘게.' : '', items: direct ? [] : [weekly] })) } : s)); void ok(); }, 1500);
      return ok({ item, hits: [] });
    },
    seen(id) { sent = sent.map((s) => (s.id === id ? { ...s, fresh: false } : s)); return Promise.resolve({ ok: true }); },
    forget(id) { sent = sent.filter((s) => s.id !== id); return ok(); },
    digest: async () => ({ ok: false, error: '미리보기에서는 AI를 부르지 않아.' }),
    suggest: async () => ({ ok: true, items: files, hints: [] }),
    answer({ id, said, feeds, peek }) {
      const items = files.filter((f) => feeds.includes(f.id)).map((f) => ({ ...f, text: '자료에서 찾은 글이 여기에 보여.' }));
      if (!said.trim() && !items.length) return Promise.resolve({ ok: false, error: '한마디를 적거나 알려 줄 자료를 골라 줘.' });
      if (peek) return Promise.resolve({ ok: true, said, items });
      got = got.map((g) => (g.id === id ? { ...g, state: 'answered', by: 'person', done: ago(0), said, gave: items.map((i) => i.title) } : g));
      return ok();
    },
    decline(id) { got = got.map((g) => (g.id === id ? { ...g, state: 'declined', done: ago(0) } : g)); return ok(); },
    setRole({ text }) { role = text; return ok(); },
    putNote(n) { if (!n.text.trim()) return Promise.resolve({ ok: false, error: '알려 둘 글을 적어 줘.' }); notes = put(notes, { ...n, title: n.title || n.text.slice(0, 20) }); return ok(); },
    dropNote(id) { notes = notes.filter((n) => n.id !== id); return ok(); },
    preview: async ({ words, hidden }) => { const list = String(words).split(',').map((w) => w.trim()).filter(Boolean); const items = list.some((w) => '알파'.includes(w)) ? files.map((f) => ({ ...f, off: hidden.includes(f.id) })) : []; return { ok: true, words: list, total: items.filter((i) => !i.off).length, more: false, items }; },
    putTopic(t) { if (!t.all && !t.unit && !t.to.length) return Promise.resolve({ ok: false, error: '누구에게 알려 줄지 골라 줘.' }); topics = put(topics, { ...t, words: String(t.words).split(',').map((w) => w.trim()).filter(Boolean) }); return ok(); },
    look: async ({ query }) => ({ ok: true, items: [...papers, ...files].filter((f) => f.title.includes(query.trim())) }),
    peek: async ({ id }) => ({ ok: true, item: { title: [...papers, ...files].find((f) => f.id === id).title, text: '다음 주 화요일 오전 9시부터 12시까지 3번 장비를 점검합니다.\n그 시간에는 예약을 받지 않습니다. 궁금한 것은 [이름]에게 물어봐 주세요.', day: day(0) } }),
    paper({ id, state, all = false, to = [], unit = '', away = false }) { const old = papers.find((f) => f.id === id) || files.find((f) => f.id === id); papers = [...papers.filter((f) => f.id !== id), ...(state ? [{ ...old, state, all, to, unit, away }] : [])]; return ok(); },
    hush({ id, words = '' }) { if (id) hushed = hushed.filter((h) => h.id !== id); else { if (!words.trim()) return Promise.resolve({ ok: false, error: '말하지 않을 낱말을 적어 줘.' }); hushed = [...hushed, ...words.split(',').map((w) => ({ id: `h${Math.random()}`, word: w.trim() }))]; } return ok({ notes: [] }); },
    dropTopic(id) { topics = topics.filter((t) => t.id !== id); return ok(); },
    accept(id) { const p = people.find((x) => x.id === id); Object.assign(p, { changed: false, number: p.newNumber }); return ok(); },
    letGo: () => { status.stranded = 0; return ok(); }, takeOver: () => { status.conflict = false; return ok(); }, trial: async () => ({ ok: true, ms: 240 }), open: async () => ({ ok: true })
  };
  // 설정 창에서는 설정 전체가 있어야 한다. 별명과 얼굴만 이쪽 것으로 바꿔 넣는다
  const base = root.cemong.settings;
  root.cemong.settings = { ...base, get: async () => { const r = base?.get ? await base.get() : { ok: true, item: {} }; return { ...r, item: { ...r.item, team: { ...r.item.team, alias: status.alias }, pet: { ...r.item.pet, character: status.look } } }; },
    set: async (p) => { if (p.capabilities?.peers !== undefined) Object.assign(status, { on: p.capabilities.peers, off: !p.capabilities.peers }); if (p.team?.alias !== undefined) status.alias = p.team.alias || '팀원 A1B2'; if (base?.set) return base.set(p); return ok({ item: { team: { alias: p.team?.alias ?? status.alias } } }); } };
})(window);
