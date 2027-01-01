/* 들어가기 창과 팀 명단의 브라우저 미리보기 */
(function (root) {
  'use strict';
  if (root.cemong && !root.CEmongTeamMock) return;
  const standalone = !root.cemong;
  const mode = new URLSearchParams(root.location.search).get('entry');
  if (!standalone && !mode) return;
  const ok = { ok: true };
  const listeners = [];
  root.cemong ||= { on: (type, fn) => { if (type === 'data:changed') listeners.push(fn); } };
  if (!standalone) {
    const real = root.cemong.on;
    root.cemong.on = (type, fn) => {
      if (type === 'data:changed') listeners.push(fn);
      return real(type, fn);
    };
  }
  const boss = mode === 'boss';
  const faces = ['check', 'login', 'new', 'wait', 'no', 'offline', 'old'];
  let step = faces.includes(mode) ? mode : standalone ? 'new' : 'in';
  const notes = {
    login: '회사에서 쓰는 계정으로 들어오면 돼.',
    offline: '회사 네트워크에 이어져 있는지 확인해 줘.',
    old: '서버 담당자에게 새 판으로 바꿔 달라고 해 줘.'
  };
  const change = () => { listeners.forEach((fn) => fn({ kind: 'entry' })); return ok; };
  const person = (n, state) => ({
    id: `member${n}@people.example.internal`, name: n === 1 ? '나관리' : `김담당${n}`, rank: n % 2 ? '책임' : '선임',
    dept: n % 2 ? '1그룹' : '2그룹', state, boss: n <= 2, me: n === 1, site: n === 3,
    word: state === 'wait' ? '2그룹에서 같이 일해요.' : ''
  });
  let items = [person(21, 'wait'), person(22, 'wait'), ...Array.from({ length: 20 }, (_, i) => person(i + 1, 'in'))];
  root.cemong.entry = {
    view: async () => ({ ...ok, step, on: true, sso: mode !== 'check', boss, name: boss ? '나관리' : '김담당', dept: '2그룹',
      bosses: ['나관리', '오관리'], note: notes[step], waiting: boss ? items.filter((p) => p.state === 'wait').length : 0 }),
    login: () => new Promise((resolve) => setTimeout(() => { step = 'new'; resolve(change()); }, 850)),
    logout: async () => { step = 'login'; return change(); },
    ask: async () => { step = 'wait'; return change(); },
    code: async (value) => {
      if (value !== 'CE-TEST') return { ok: false, error: '맞는 코드가 아니야. 다시 확인해 줘.' };
      step = 'in'; return change();
    },
    suggest: async (units) => ({ ...ok, at: { unit: units.find((u) => u.name === '2그룹')?.id || '', dept: '2그룹' } }),
    list: async () => ({ ...ok, items: items.map((p) => ({ ...p })) }),
    answer: async (id, yes) => {
      const p = items.find((row) => row.id === id && row.state === 'wait');
      if (!p) return { ok: false, error: '이미 확인한 요청이야.' };
      p.state = yes ? 'in' : 'no';
      return change();
    },
    add: async (text) => {
      const added = [], strange = [];
      let already = 0;
      for (const id of new Set(text.split(/[\n,]/).map((s) => s.trim().toLowerCase()).filter(Boolean))) {
        if (!/^[a-z0-9._-]+(?:@[a-z0-9.-]+\.example\.internal)?$/.test(id)) { strange.push(id); continue; }
        if (items.some((p) => p.id === id && p.state === 'in')) { already += 1; continue; }
        items = items.filter((p) => p.id !== id);
        items.push({ id, state: 'in' });
        added.push(id);
      }
      change();
      return { ...ok, added, already, strange };
    },
    drop: async (id) => { items = items.filter((p) => p.id !== id || p.boss || p.me); return change(); }
  };
})(window);
