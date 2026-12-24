'use strict';
// 기능 틀을 앱의 부품(대화, 저장소, 팀, 사내 연결)에 잇는다. main.js는 이 함수 하나만 부른다.
const { randomUUID } = require('node:crypto');
const { loadFeatures } = require('./load');
const { createFeatureHost } = require('./host');
const { createTurn } = require('../agent/turn');

function createFeatures({ dir, taken, store, memory, calendar, knowledge, bus, getConfig, getClient, limiter, say, windows, agent, gate, registry, baseCtx, integrations, teamService, send, askChat, aiReady }) {
  const loaded = loadFeatures({ dir, taken });
  for (const e of loaded.errors) console.error('[feature]', e.id, e.reason);

  // 스스로 찾아보기. 대화창의 대화와 섞이지 않게 따로 열고, 끝나면 흔적을 지운다. 사용자가 말을 걸면 물러났다가 나중에 다시 한다.
  // watched: 사람이 버튼을 눌러 시작한 것. 바꾸는 일은 똑같이 못 하지만, 승인이 필요한 조회는 물어볼 수 있다.
  async function look({ ask, feature, signal, watched = false }) {
    const session = `feature:${feature}`;
    if (!agent.busy()) gate.clearSession(session); // 도는 중이면 아래에서 거절되고, 앞의 것이 쓰던 근거는 남겨 둔다
    const entry = agent.launch({ text: ask, session, unattended: true, watched, send() {} });
    if (!entry.ok) return { ok: false, code: 'busy', error: entry.error };
    const halt = () => agent.stopBackground(entry);
    signal?.addEventListener('abort', halt, { once: true });
    const r = await entry.done;
    signal?.removeEventListener('abort', halt);
    store.chat.clear(session);
    agent.forget(session);
    gate.clearSession(session);
    if (r.stopped) return { ok: false, code: 'busy', error: '대화하는 동안 잠깐 멈췄어.' };
    return r.ok && r.content ? { ok: true, text: r.content } : { ok: false, code: 'failed', error: r.error || '답을 못 만들었어.' };
  }
  // 버튼을 누른 사람 대신 도구를 부른다. 승인 카드는 대화창에 똑같이 뜬다.
  async function useTool(name, args, { signal }) {
    const ctx = { ...baseCtx, session: 'main', signal, now: () => new Date() };
    if (!['read', 'personal'].includes(registry.get(name)?.risk)) windows.openPage('chat');
    const turn = createTurn({ registry, gate, bus, send, ctx });
    return turn.call({ id: `feature-${randomUUID()}`, name, arguments: JSON.stringify(args) });
  }
  return createFeatureHost({
    ...loaded, store, memory, calendar, getConfig, getClient, bus, limiter, say, look, useTool, askChat: (text) => { agent.fromButton(text); askChat(text); }, aiReady,
    readRaw: (name, args, o) => integrations.readRaw(name, args, o),
    team: {
      issues: async (filter) => { const t = teamService.team(); return t ? t.list(filter || {}) : []; },
      knowledge: async (query) => { const k = await knowledge?.(); const r = k ? await k.list({ query }) : []; return Array.isArray(r) ? r : r.items || []; }
    },
    isBusy: () => agent.busy(),
    show: (id) => {
      const w = windows.openPage('chat');
      const go = () => windows.send('features:show', { id });
      if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => setTimeout(go, 200)); else go();
    }
  });
}
module.exports = { createFeatures };
