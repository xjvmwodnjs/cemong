'use strict';

const { chatTitle } = require('./chats');
const seek = require('../renderer/shared/seek');

const INITIALS = /^[ㄱ-ㅎ]{2,}$/; // 초성(ㅅㅇ → 수율)은 제목에서만 찾는다. 긴 글에서는 아무 데나 걸린다
const plain = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const lower = (value) => value.normalize('NFC').toLowerCase();
const bodyOf = (...parts) => plain(parts.flat().filter(Boolean).join(' '));

function excerpt(body, word) {
  const at = Math.max(0, lower(body).indexOf(word));
  const start = Math.min(Math.max(0, at - 24), Math.max(0, body.length - 90));
  return body.slice(start, start + 90).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '');
}

function createFind({ store, ledger, peers }) {
  function find(input, { limit = 5 } = {}) {
    const query = typeof input === 'string' ? input.trim() : '';
    const groups = [];
    if (!query) return { ok: true, query, groups };
    const terms = [...new Map(query.normalize('NFC').split(/\s+/).map((word) => [lower(word), word]))];
    const words = terms.map(([word]) => word);
    const size = Number.isSafeInteger(limit) ? Math.max(0, limit) : 5;
    const initials = words.filter((word) => INITIALS.test(word));
    const matches = (body, name = '') => {
      const text = lower(body);
      return words.filter((word) => text.includes(word) || (initials.includes(word) && seek.has(name, word)));
    };
    const hit = (item, body) => {
      const found = matches(body, item.title);
      return found.length ? { item, body, word: found[0], full: found.length === words.length } : null;
    };
    function group(id, label, rows) {
      const found = rows.filter(Boolean);
      if (!found.length) return;
      found.sort((a, b) => Number(b.full) - Number(a.full) || (b.item.at > a.item.at ? 1 : b.item.at < a.item.at ? -1 : 0));
      groups.push({ id, label, total: found.length, items: found.slice(0, size)
        .map(({ item, body, word }) => ({ ...item, snippet: excerpt(body, word) })) });
    }

    group('todos', '할 일', store.todos.list().map((row) => hit(
      { id: row.id, title: row.title, at: row.createdAt, status: row.status, due: row.due },
      bodyOf(row.note, row.title, row.customer)
    )));

    const feeds = new Map();
    for (const [, word] of terms) {
      for (const row of store.feeds.list({ query: word, limit: -1 })) feeds.set(row.id, row);
    }
    if (initials.length) {
      for (const row of store.feeds.list({ limit: -1, brief: true })) {
        if (!feeds.has(row.id) && initials.some((word) => seek.has(row.title, word))) feeds.set(row.id, store.feeds.get(row.id) || row);
      }
    }
    group('feeds', '자료', [...feeds.values()].map((row) => hit(
      { id: row.id, title: row.title || '자료', at: row.createdAt, kind: row.kind },
      bodyOf(row.title, row.text)
    )));

    const chats = new Map();
    for (const { session, content } of store.chat.archive.texts()) {
      const found = matches(content);
      if (!found.length) continue;
      const chat = chats.get(session) || { words: new Set(), best: [] };
      for (const word of found) chat.words.add(word);
      if (found.length > chat.best.length) { chat.best = found; chat.content = content; }
      chats.set(session, chat);
    }
    if (chats.size || initials.length) {
      group('chats', '대화', store.chat.archive.summaries({ includeMain: true }).flatMap(({ id, count, at, first }) => {
        const title = chatTitle(first);
        const chat = chats.get(id) || { words: new Set(), best: [], content: first };
        for (const word of initials) if (seek.has(title, word)) chat.words.add(word);
        return chat.words.size ? [{ item: { id, title, count, at }, body: plain(chat.content),
          word: chat.best[0] || '', full: chat.words.size === words.length }] : [];
      }));
    }

    let local;
    try { local = ledger?.get(); } catch { /* 팀 보관함 사본이 없으면 개인 자료만 찾는다. */ }
    if (local) {
      try {
        group('projects', '과제', local.projects({ all: true }).map((row) => hit(
          { id: row.id, title: row.name, at: row.lastAt || row.updatedAt || '', status: row.stage },
          bodyOf(row.name, row.aliases, row.customer, row.goal, row.tags)
        )));
      } catch { /* 과제 목록을 읽지 못해도 다른 묶음은 보인다. */ }
      try {
        const records = [];
        const batch = 500;
        for (let offset = 0; ; offset += batch) {
          const { items, total } = local.search({ anyWords: words, limit: batch, offset, sort: 'updated' });
          for (const row of items) records.push(hit({
            id: row.id, title: row.title || '과제 기록', at: row.updatedAt || row.day || '',
            projectId: row.projectId, project: row.projectName
          }, bodyOf(row.title, row.text, row.tags)));
          if (offset + batch >= total) break;
        }
        group('records', '과제 기록', records);
      } catch { /* 기록을 읽지 못해도 다른 묶음은 보인다. */ }
    }
    try {
      const s = peers?.get();
      if (s) {
        const said = (t) => [t.said, ...(t.items || []).flatMap((i) => [i.title, i.text])];
        group('peers', '동료', [
          ...s.people.list().map((p) => hit({ id: p.id, what: 'peer', title: p.role ? `${p.alias} · ${p.role}` : p.alias, at: '' }, bodyOf(p.alias, p.role, p.notes.flatMap((n) => [n.title, n.text])))),
          ...s.sent().map((x) => hit({ id: x.id, what: 'sent', title: x.q, at: x.at, alias: x.wide ? '모두에게' : x.to.map((t) => t.alias).join(', ') }, bodyOf(x.q, x.to.flatMap(said)))),
          ...s.got().map((g) => hit({ id: g.id, what: 'got', title: g.q, at: g.at, alias: g.alias }, bodyOf(g.q, g.said, g.gave)))
        ]);
      }
    } catch { /* 동료 기능을 못 읽어도 다른 묶음은 보인다. */ }
    return { ok: true, query, groups };
  }

  // 이 대화에서 찾는 말이 가장 많이 든 말(같으면 최근 것). back: 그 말부터 끝까지의 수. 없으면 null
  function locate(session, query) {
    const words = [...new Set(String(query || '').split(/\s+/).map(lower).filter(Boolean))];
    let best = null; let most = 0;
    store.chat.archive.rows(session).forEach(({ id, content }, i) => {
      const text = lower(content); const n = words.filter((w) => text.includes(w)).length;
      if (n > most) { most = n; best = { id, back: i + 1 }; }
    });
    return best;
  }

  return { find, locate };
}

module.exports = { createFind };
