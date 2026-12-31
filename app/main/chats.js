'use strict';

const { randomBytes } = require('node:crypto');
const MAIN = 'main';
const KEEP = 200;
const valid = (id) => typeof id === 'string' && /^past:[a-z0-9]+$/.test(id);
const missing = () => ({ ok: false, error: '그 대화를 찾지 못했어.' });

function chatTitle(first) {
  const line = (first || '').trim().split(/[\r\n]/, 1)[0].trim();
  return [...line].slice(0, 40).join('') || '대화';
}

function createChats({ store, agent, gate, getConfig, undo, onChange = () => {}, now = () => new Date() }) {
  const { chat } = store;
  const sessions = chat.archive;

  function shelve(keep) {
    if (!keep || !sessions.hasUser(MAIN)) {
      chat.clear(MAIN);
      return null;
    }
    // 숫자가 길게 이어져 전화번호로 가려지는 일을 피한다.
    let id;
    do { id = 'past:' + randomBytes(16).toString('hex').replace(/\d/g, (n) => 'ghijklmnop'[n]); } while (sessions.has(id));
    sessions.move(MAIN, id);
    return id;
  }

  function reset() {
    gate.clearSession(MAIN);
    agent.forget(MAIN);
    onChange('chat');
  }

  function putAway() {
    agent.stop();
    const kept = store.transaction(() => {
      const id = shelve(getConfig().chat?.keepPast !== false);
      if (id) sessions.trim(KEEP);
      return id;
    });
    reset();
    return { ok: true, kept };
  }

  function list({ limit = 50 } = {}) {
    const size = Number.isSafeInteger(limit) ? Math.max(0, Math.min(limit, KEEP)) : 50;
    const items = sessions.summaries({ limit: size }).map(({ first, ...row }) => ({ ...row, title: chatTitle(first) }));
    return { ok: true, items };
  }

  function open(id) {
    if (agent.busy()) return { ok: false, busy: true, error: '답하는 중이야. 끝나면 다시 열어 줘.' };
    if (!valid(id)) return missing();
    const moved = store.transaction(() => {
      if (!sessions.has(id)) return false;
      shelve(true);
      sessions.move(id, MAIN);
      sessions.trim(KEEP);
      return true;
    });
    if (!moved) return missing();
    reset();
    return { ok: true };
  }

  function remove(id) {
    if (!valid(id)) return missing();
    const { result, undo: token } = undo.during(() => {
      const rows = store.transaction(() => {
        const saved = sessions.snapshot(id);
        chat.clear(id);
        return saved;
      });
      if (!rows.length) return false;
      undo.add({ kind: 'chat', back() {
        if (sessions.has(id)) return { skipped: '그 대화가 이미 있어' };
        const days = getConfig().app?.keepDays;
        const before = days > 0 ? new Date(+now() - days * 86400000).toISOString() : '';
        const live = rows.filter((row) => row.createdAt >= before);
        if (!live.length) return { skipped: '그 대화의 보존 기간이 지났어' };
        sessions.restore(live);
        sessions.trim(KEEP);
        if (!sessions.has(id)) return { skipped: '지난 대화가 가득 차서 그 대화를 다시 넣지 못했어' };
        return { did: '지난 대화를 다시 넣었어' };
      } });
      return true;
    });
    if (!result) return missing();
    onChange('chat');
    return { ok: true, undo: token };
  }

  function removeAll() {
    const count = store.transaction(() => sessions.clearPast());
    if (count) onChange('chat');
    return { ok: true, count };
  }

  return { putAway, list, open, remove, removeAll };
}

module.exports = { createChats, chatTitle };
