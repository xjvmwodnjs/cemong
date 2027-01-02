'use strict';
// 간단히 모드의 도구 상자. 도구가 많으면 고르기를 어려워하는 모델에게는 자주 쓰는 것만 보여 주고, 나머지는 찾아서(tool_find) 쓰게(tool_use) 한다.
// 못 쓰게 하는 것이 아니다. tool_use로 부른 도구도 그 도구의 승인과 검사를 똑같이 지난다(repair.js의 readCall).
// 사내에서 만든 도구를 늘 보이게 하려면 도구에 core: true를, 짧은 설명이 따로 필요하면 brief를 적는다.
const CORE = new Set(['todo_add', 'todo_list', 'todo_done', 'feed_search', 'feed_read', 'memory_save', 'files_find', 'files_read', 'draft_copy', 'window_read',
  'project_search', 'project_read', 'project_log', 'team_knowledge_search', 'peer_ask', 'folder_open', 'screen_start', 'screen_do']);
const CONNECTED = 12; // 사내 연결 도구는 앞에서 이만큼만 늘 보인다
const FOUND = 5;

const brief = (t) => {
  if (t.brief) return t.brief;
  const [first, second = ''] = t.description.split(/(?<=[.다요])\s+/);
  return first.length < 40 && second ? `${first} ${second}`.slice(0, 160) : first.slice(0, 160);
};
const words = (text) => String(text || '').toLowerCase().split(/[^0-9a-z가-힣]+/).filter((w) => w.length > 1);

// hot(도구): 지금 하는 일에 필요해 잠깐 늘 보이게 할 도구(맡은 폴더가 있을 때의 폴더 도구, 쓰던 문서가 있을 때의 문서 도구)
function createToolbox({ list, hot = () => false }) {
  let shownNames = new Set();
  const split = (all) => {
    let connected = 0;
    const shown = all.filter((t) => t.core === true || CORE.has(t.name) || hot(t) || (t.source && (connected += 1) <= CONNECTED));
    shownNames = new Set(shown.map((t) => t.name));
    return shown;
  };
  // 조사가 붙은 말도 찾도록 앞 두 글자만 같아도 조금 쳐 준다.
  function search(query) {
    const asked = words(query);
    const score = (t) => {
      const head = `${t.name} ${t.label || ''}`.toLowerCase();
      const text = t.description.toLowerCase();
      return asked.reduce((n, w) => n + (head.includes(w) ? 3 : 0) + (text.includes(w) ? 2 : head.includes(w.slice(0, 2)) || text.includes(w.slice(0, 2)) ? 1 : 0), 0);
    };
    return list().map((t) => ({ t, n: score(t) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || Number(shownNames.has(a.t.name)) - Number(shownNames.has(b.t.name))).slice(0, FOUND).map((x) => x.t);
  }
  const own = {
    tool_find: {
      name: 'tool_find', label: '쓸 도구 찾기', risk: 'read', capability: 'tools',
      description: '위 목록에 맞는 도구가 없을 때 다른 도구를 찾는다. 찾은 이름은 tool_use로 부른다.',
      parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string', description: '하려는 일을 짧게(예: 할 일 미루기)' } } },
      async run({ query }) {
        const found = search(query);
        return found.length
          ? { ok: true, verified: true, summary: '알맞은 것 하나를 tool_use로 부를 것.', data: found.map((t) => ({ name: t.name, what: brief(t), arguments: t.parameters })) }
          : { ok: true, verified: true, summary: '그런 일을 하는 도구가 없다. 할 수 없다고 말하고 다른 길을 제안할 것.' };
      }
    },
    tool_use: {
      name: 'tool_use', label: '찾은 도구 쓰기', risk: 'read', capability: 'tools', wraps: true,
      description: 'tool_find로 찾은 도구를 부른다.',
      parameters: { type: 'object', required: ['name', 'arguments'], properties: { name: { type: 'string', description: 'tool_find가 알려 준 도구 이름' }, arguments: { type: 'object', description: '그 도구가 받는 값' } } },
      async run() { return { ok: false, verified: false, summary: '도구 이름을 name에 적을 것.' }; }
    }
  };
  return {
    get: (name) => own[name] || null,
    // 숨은 도구가 있을 때만 찾기와 쓰기를 붙인다.
    shown(all) { const some = split(all); return some.length < all.length ? [...some, own.tool_find, own.tool_use] : some; },
    brief
  };
}
module.exports = { createToolbox, CORE };
