'use strict';
// 자동 수집, 기능, 연결 시험이 쓰는 읽기. 켜져 있고 준비된 읽기 도구만 부르고, 감싸지 않은 원본 값을 돌려준다.
const failure = (error) => ({ ok: false, error });
const plain = (v) => v.toLowerCase().replace(/[^a-z0-9_]/g, '_');
// MCP 서버는 대개 JSON을 글로 돌려준다.
const jsonOr = (v) => { if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };

function createRawReader({ states, tools, enabled, ready, refresh }) {
  // 도구 이름(api_mail_list) 앞부분에 맞는 연결. id가 겹치면 더 긴 쪽이다.
  const owner = (name) => [...states().values()].filter((s) => name.startsWith(plain(`${s.entry.kind}_${s.entry.id}_`))).sort((a, b) => b.entry.id.length - a.entry.id.length)[0];
  function why(name, state) {
    if (!state) return `'${name}'에 맞는 연결이 없어. connections.json의 id를 확인해 줘.`;
    if (state.error) return state.error;
    if (!enabled(state.entry)) return `설정 → 사내 연결에서 '${state.entry.label}'을(를) 먼저 켜 줘.`;
    return `'${state.entry.label}'에 그런 도구가 없어. 있는 도구: ${state.list.filter((t) => t.risk !== 'off').map((t) => t.name).join(', ') || '없음'}`;
  }
  return async (name, args, { signal } = {}) => {
    const find = () => tools().find((t) => t.name === name);
    const state = find() ? null : owner(name);
    // 앱을 막 켰으면 MCP 서버에 어떤 도구가 있는지 아직 모른다. 목록을 받아 온 뒤 다시 찾는다.
    if (state?.entry.kind === 'mcp' && ready(state.entry)) await refresh(state).catch(() => {});
    const tool = find();
    if (!tool) return failure(why(name, state));
    if (tool.risk !== 'read') return failure('읽기 전용 도구만 쓸 수 있어.');
    let more = false;
    const value = jsonOr(await tool.run(args, { raw: true, signal, onMore: () => { more = true; } }));
    return { ok: true, value, ...(more ? { more } : {}) };
  };
}
module.exports = { createRawReader };
