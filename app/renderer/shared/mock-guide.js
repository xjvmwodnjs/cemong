/* 브라우저 미리보기용 모의: 처음 값, 본 안내, 말로 바꾸기. 진짜 앱(preload)에서는 아무것도 하지 않는다 */
(function (root) {
  'use strict';
  const mock = root.CEmongMock;
  const param = (key) => new root.URLSearchParams(root.location ? root.location.search : '').get(key);
  // 팀 창의 모의에는 설정이 없다. ?tour=1이면 처음 온 사람으로 본다
  if (!mock && root.cemong && !root.cemong.guide) {
    const base = root.cemong.settings;
    const seen = param('tour') === '1' ? [] : ['tour:team'];
    root.cemong.settings = { ...base, get: async () => { const r = base && base.get ? await base.get() : { ok: true, item: {} }; return { ...r, item: { ...r.item, guide: { seen } } }; } };
    root.cemong.guide = { seen: async (id) => { seen.push(id); return { ok: true }; } };
    root.cemong.app = { open: async () => ({ ok: true }), openSettings: async (id) => { console.info('[mock-guide] openSettings:', id); return { ok: true }; }, ...root.cemong.app };
  }
  if (!mock || !root.cemong) return;
  mock.getSettings().app.textSize = param('text') || 'normal';
  // ?first=1: 처음 안내를 막 마친 사람의 대화창. 할 일도 자료도 없다
  if (param('first') === '1') {
    mock.getSettings().guide = { seen: ['first:on'] };
    for (const [name, read] of [['todo', 'list'], ['feed', 'list']]) root.cemong[name][read] = async () => ({ ok: true, items: [] });
    root.cemong.today.get = async () => ({ ok: true, item: { greeting: '만나서 반가워! 오늘부터 잘 부탁해.', dateLabel: '1월 4일 (월)', overdue: [], today: [], upcoming: [], openCount: 0, focus: null, care: null } });
    if (root.cemong.features) { root.cemong.features.cards = async () => ({ ok: true, items: [] }); root.cemong.features.news = async () => ({ ok: true, items: [] }); }
  }
  const start = mock.clone(mock.getSettings());
  const api = root.cemong;
  // 한눈에 보기의 모양만 보여 준다. 진짜로 읽는 것은 app/main/ingest/glance.js

  const DUE = [['불량 위치 사진 보내기', '1/5 (화)'], ['개선 일정표 회신', '1/8 (금)'], ['2차 시료 수량 정하기', '']];
  api.feed.glance = async () => { const have = (await api.todo.list({})).items || []; const todos = DUE.filter(([t]) => !have.some((h) => h.title === t)).map(([title, when]) => ({ title, when, due: null, customer: '', late: false })); return { ok: true, item: { kind: 'mail', label: '메일', facts: todos.length ? ['가장 가까운 기한 1/5 (화)'] : [], todos, taken: DUE.length - todos.length, asks: [{ label: '답장 초안', prompt: '붙인 메일에 보낼 답장 초안을 써줘.' }, { label: '쉽게 풀기', prompt: '붙인 메일을 쉬운 말로 풀어 줘.' }, { label: '3줄 요약', prompt: '붙인 메일 핵심만 3줄로 요약해 줘.' }] } }; };
  api.feed.practice = async () => { const r = await api.feed.addText({ text: '안녕하세요, 평가 담당입니다. 1차 시료 평가 결과를 공유드립니다.', title: '(연습) 시료 평가 결과 공유와 요청 사항', source: '연습용' }); return r; };
  api.settings.defaults = async () => ({ ok: true, item: mock.clone(start) });
  api.guide = { seen: async (id) => { const s = mock.getSettings(); const seen = (s.guide && s.guide.seen) || []; await api.settings.set({ guide: { seen: [...new Set([...seen, id])] } }); return { ok: true }; } };

  // 화면 모양만 보려고 두어 가지만 알아듣는다. 진짜 해석은 app/main/care/tune.js에 있다
  const RULES = [
    { at: /어둡|다크/, label: '화면을 어둡게', patch: { app: { theme: 'dark' } }, done: (s) => s.app.theme === 'dark' },
    { at: /(글씨|글자).*크/, label: '글자를 크게', patch: { app: { textSize: 'large' } }, done: (s) => s.app.textSize === 'large' },
    { at: /존댓말/, label: '말투를 존댓말로', patch: { persona: { speech: 'jondaemal' } }, done: (s) => s.persona.speech === 'jondaemal' },
    { at: /화면\s*대신/, label: '화면 대신 하기 켜기', manual: true, place: 'computer' }
  ];
  const find = (text) => RULES.find((r) => r.at.test(String(text || '')));
  api.tune = {
    peek: async (text) => { const r = find(text); return { ok: true, item: r ? { label: r.label, done: Boolean(r.done && r.done(mock.getSettings())), locked: false, manual: Boolean(r.manual), place: r.place || '' } : null }; },
    apply: async (text) => { const r = find(text); if (!r || !r.patch) return { ok: false, error: '이건 직접 눌러서 켜 줘.' }; await api.settings.set(r.patch); return { ok: true, text: r.label + ' 바꿨어.' }; }
  };
})(window);
