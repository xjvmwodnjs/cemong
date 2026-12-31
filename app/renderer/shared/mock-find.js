/* 브라우저 미리보기용: 지난 대화, 모두 찾기, 한 줄 할 일 */
(function (root) {
  'use strict';
  const api = root.cemong;
  if (!api || !root.CEmongMock) return;
  const { emit, clone } = root.CEmongMock;
  const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  let past = [
    { id: 'past:a', title: '고객A 펌웨어 재부팅 회신 초안', at: ago(3), count: 6 },
    { id: 'past:b', title: '이번 주 공유할 이슈 골라줘', at: ago(27), count: 4 },
    { id: 'past:c', title: '점검 결과표를 표로 정리해 줘', at: ago(75), count: 8 }
  ];
  api.past = {
    list: async () => ({ ok: true, items: clone(past) }),
    open: async (id) => { past = past.filter((p) => p.id !== id); emit('data:changed', { kind: 'chat' }); return { ok: true }; },
    remove: async (id) => { past = past.filter((p) => p.id !== id); return { ok: true }; },
    removeAll: async () => { const count = past.length; past = []; return { ok: true, count: count }; }
  };
  api.find = { all: async ({ query }) => {
    const has = (text) => text.toLowerCase().includes(query.toLowerCase());
    const [todos, feeds] = await Promise.all([api.todo.list({}), api.feed.list({ query: query })]);
    const groups = [
      { id: 'todos', label: '할 일', items: todos.items.filter((t) => has(t.title)).map((t) => ({ id: t.id, title: t.title, status: t.status, due: t.due, at: t.createdAt, snippet: t.title })) },
      { id: 'feeds', label: '자료', items: feeds.items.map((f) => ({ id: f.id, title: f.title, at: f.createdAt, snippet: f.text.slice(0, 60) })) },
      { id: 'chats', label: '대화', items: past.filter((p) => has(p.title)).map((p) => ({ id: p.id, title: p.title, at: p.at, snippet: p.title })) },
      { id: 'peers', label: '동료', items: [{ id: 'u-b', what: 'peer', title: '공정 담당', at: '', snippet: '공정 담당 알파·베타 식각 조건' }, { id: 's1', what: 'sent', title: '알파 과제 수율이 얼마까지 올랐어?', at: ago(1), alias: '공정 담당', snippet: '알파 과제 수율이 88%에서 92%로 올랐다.' }].filter((p) => has(p.title + p.snippet)) }
    ];
    return { ok: true, query: query, groups: groups.map((g) => ({ ...g, total: g.items.length, items: g.items.slice(0, 5) })).filter((g) => g.total) };
  } };
  const add = api.todo.add;
  api.todo.read = async ({ line, plain }) => ({ ok: true, item: { title: plain ? line : line.replace(/^내일(까지)?\s*/, ''), due: null, when: !plain && /^내일/.test(line) ? '내일' : '', customer: (line.match(/고객[A-Z]/) || [''])[0] } });
  api.todo.add = async (todo) => { if (typeof todo.line !== 'string') return add(todo); const r = await api.todo.read(todo); const d = new Date(Date.now() + 86400000); return add({ ...r.item, due: r.item.when ? d.toISOString() : null }); };
  api.peers = api.peers || { open: async (at) => { console.info('[mock-find] peers.open:', at.what, at.id); return { ok: true }; } };
  api.app.openSettings = async (id) => { console.info('[mock-find] openSettings:', id); return { ok: true }; };
})(window);
