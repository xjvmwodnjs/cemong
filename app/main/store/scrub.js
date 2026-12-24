'use strict';
// 이미 쌓인 자료 청소. 개인정보 규칙이 생기기 전이나 약할 때 저장된 글을, 규칙 버전이 오른 뒤 처음 켤 때 한 번 다시 훑는다.
// 사적인 자료는 지우고, 나머지는 가린 글로 바꾼 뒤 파일의 빈자리까지 정리한다. 옛 백업은 open.js가 지운다.
const { VERSION, KEY } = require('./guard');
const { clean } = require('../privacy/clean');
const { isPrivate, cleanEvent, cleanMeta, fingerprint, sourceName, toTag } = require('../privacy/intake');

const parse = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };

function kvValue(key, value, options) {
  if (key.startsWith('sync:') && value && typeof value === 'object') return { ...value, seen: (Array.isArray(value.seen) ? value.seen : []).map((v) => toTag(String(v))) };
  if (key === 'calendar' && value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([source, items]) => [source, (Array.isArray(items) ? items : []).map((e) => cleanEvent({ ...e, id: toTag(String(e.id || '')) }, options))]));
  }
  return value;
}

// 고치기 전 글이 파일의 빈자리에 남지 않게 새로 쓴다. 못 하면 남은 일로 적어 두고 다음에 켤 때 다시 한다.
function compact(db) { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);'); return true; } catch { return false; } }

function scrub(db, guard, transaction) {
  const saved = parse(db.prepare('SELECT value FROM kv WHERE key = ?').get(KEY)?.value, null);
  guard.load(saved);
  if (saved?.version >= VERSION) { if (guard.pending()) compact(db); return guard.pending(); }
  const had = ['feeds', 'todos', 'memories', 'chat', 'kv'].some((t) => db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get());
  const rows = (table, key = 'id') => db.prepare(`SELECT ${key} AS id FROM ${table}`).all().map((r) => r.id);
  transaction(db, () => {
    const options = guard.options();
    for (const id of had ? rows('feeds') : []) {
      const row = db.prepare('SELECT * FROM feeds WHERE id = ?').get(id);
      if (isPrivate(row)) { guard.refuse(); db.prepare('DELETE FROM feeds WHERE id = ?').run(id); continue; }
      const raw = parse(row.meta, {}) || {};
      const known = clean([raw.from, raw.to, raw.cc].filter(Boolean).join('\n'), { ...options, label: true }).names;
      const text = guard.text(row.text, { known, own: [] });
      const meta = cleanMeta(raw, { name: options.me, options });
      const title = guard.text(row.title, { known, own: [] });
      db.prepare('UPDATE feeds SET title = ?, source = ?, text = ?, meta = ? WHERE id = ?')
        .run(title, guard.text(sourceName(row.source)), text, JSON.stringify({ ...meta, hash: fingerprint(meta, text, title) }), id);
    }
    for (const id of had ? rows('todos') : []) {
      const row = db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
      db.prepare('UPDATE todos SET title = ?, note = ?, customer = ?, feedId = ? WHERE id = ?').run(guard.text(row.title), guard.text(row.note), guard.text(row.customer), guard.key(row.feedId), id);
    }
    for (const id of had ? rows('memories') : []) {
      const row = db.prepare('SELECT * FROM memories WHERE id = ?').get(id);
      db.prepare('UPDATE memories SET title = ?, text = ? WHERE id = ?').run(guard.text(row.title), guard.text(row.text), id);
    }
    for (const id of had ? rows('chat') : []) {
      const row = db.prepare('SELECT * FROM chat WHERE id = ?').get(id);
      db.prepare('UPDATE chat SET session = ?, content = ?, extra = ? WHERE id = ?').run(guard.key(row.session), guard.text(row.content), JSON.stringify(guard.deep(parse(row.extra, {}))), id);
    }
    for (const key of had ? rows('kv', 'key') : []) {
      const value = parse(db.prepare('SELECT value FROM kv WHERE key = ?').get(key).value, null);
      const next = key.startsWith('mailFolder:') ? `mailFolder:${toTag(key.slice(11))}` : guard.key(key);
      db.prepare('DELETE FROM kv WHERE key = ?').run(key);
      if (value !== null) db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(next, JSON.stringify(guard.deep(kvValue(key, value, options))));
    }
    if (had) db.exec("INSERT INTO feed_search(feed_search) VALUES('rebuild'); INSERT INTO memory_search(memory_search) VALUES('rebuild');");
    if (had) guard.pending(true);
    guard.changed();
    db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(KEY, JSON.stringify(guard.state()));
  });
  if (had) compact(db);
  return had;
}
module.exports = { scrub, compact };
