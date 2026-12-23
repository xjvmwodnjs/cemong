'use strict';

const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const migrations = [
  `
  CREATE TABLE feeds (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL,
    kind TEXT NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE INDEX feed_hash ON feeds(json_extract(meta, '$.hash'));
  CREATE VIRTUAL TABLE feed_search USING fts5(
    title, text, content='feeds', content_rowid='rowid', tokenize='trigram'
  );
  CREATE TRIGGER feed_insert AFTER INSERT ON feeds BEGIN
    INSERT INTO feed_search(rowid, title, text) VALUES (new.rowid, new.title, new.text);
  END;
  CREATE TRIGGER feed_delete AFTER DELETE ON feeds BEGIN
    INSERT INTO feed_search(feed_search, rowid, title, text)
    VALUES ('delete', old.rowid, old.title, old.text);
  END;
  CREATE TABLE todos (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL, due TEXT,
    customer TEXT NOT NULL, status TEXT NOT NULL, feedId TEXT, remindedAt TEXT,
    createdAt TEXT NOT NULL, doneAt TEXT
  );
  CREATE TABLE memories (
    id TEXT PRIMARY KEY, text TEXT NOT NULL, category TEXT NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE TABLE chat (
    id TEXT PRIMARY KEY, session TEXT NOT NULL, role TEXT NOT NULL,
    content TEXT NOT NULL, extra TEXT NOT NULL, createdAt TEXT NOT NULL
  );
  CREATE INDEX chat_session ON chat(session);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
];

const newest = 'ORDER BY createdAt DESC, rowid DESC';
const todoFields = ['title', 'note', 'due', 'customer', 'status', 'feedId', 'remindedAt', 'doneAt'];

// 데이터와 스키마 버전을 함께 바꿔 실패 시 다시 시도할 수 있게 한다.
function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// 호출부에 SQLite 행과 JSON 문자열을 그대로 넘기지 않는다.
function unpack(row, field) {
  return row && { ...row, [field]: JSON.parse(row[field]) };
}

// LIKE에서 사용자가 입력한 와일드카드를 글자 그대로 찾는다.
function likePattern(query) {
  return '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
}

// 같은 밀리초에 작성된 항목도 UUID로 구분한다.
function identity() {
  return { id: randomUUID(), createdAt: new Date().toISOString() };
}

// 저장소 하나가 데이터베이스 수명과 버전 관리를 맡는다.
function openStore(filePath) {
  const db = new DatabaseSync(filePath);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version > migrations.length) throw new Error('더 최신 버전의 CE몽에서 이 데이터를 열어 줘.');
      for (let i = version; i < migrations.length; i += 1) {
        db.exec(migrations[i]);
        db.exec(`PRAGMA user_version = ${i + 1}`);
      }
    });
  } catch (error) {
    db.close();
    throw error;
  }

  // 고정된 SQL에 값만 바인딩해 입력이 검색 문법으로 해석되지 않게 한다.
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  const feeds = {
    // UTF-16 서로게이트 중간에서 본문을 자르지 않는다.
    add({ title = '', source = '', kind = 'text', text = '', meta = {} }) {
      const entry = { ...identity(), title, source, kind, text: text.slice(0, 200000), meta };
      entry.text = entry.text.replace(/[\uD800-\uDBFF]$/, '');
      run('INSERT INTO feeds VALUES (?, ?, ?, ?, ?, ?, ?)',
        entry.id, title, source, kind, entry.text, JSON.stringify(meta), entry.createdAt);
      return entry;
    },
    // JSON 메타데이터를 원래 형태로 돌려준다.
    get(id) {
      return unpack(get('SELECT * FROM feeds WHERE id = ?', id), 'meta');
    },
    // 짧은 검색어는 trigram으로 찾을 수 없어 LIKE를 사용한다.
    list({ limit = 50, query = '', hash } = {}) {
      let where = '';
      const args = [];
      if (hash !== undefined) {
        where = "WHERE json_extract(meta, '$.hash') = ?";
        args.push(hash);
      } else if (query.includes('\0')) {
        where = 'WHERE instr(title, ?) OR instr(text, ?)';
        args.push(query, query);
      } else if ([...query].length >= 3) {
        where = 'WHERE rowid IN (SELECT rowid FROM feed_search WHERE feed_search MATCH ?)';
        args.push('"' + query.replace(/"/g, '""') + '"');
      } else if (query) {
        where = "WHERE title LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\'";
        args.push(likePattern(query), likePattern(query));
      }
      return all(`SELECT * FROM feeds ${where} ${newest} LIMIT ?`, ...args, limit)
        .map((row) => unpack(row, 'meta'));
    },
    // 삭제 트리거가 검색 색인도 함께 정리한다.
    remove(id) {
      return run('DELETE FROM feeds WHERE id = ?', id).changes > 0;
    },
    // 중복 확인 시 본문을 읽지 않는다.
    hasHash(hash) {
      return Boolean(get("SELECT 1 FROM feeds WHERE json_extract(meta, '$.hash') = ? LIMIT 1", hash));
    },
  };

  const todos = {
    // 새 할 일은 열린 상태에서 시작한다.
    add({ title, due = null, note = '', customer = '', feedId = null }) {
      const todo = { ...identity(), title, note, due, customer, status: 'open',
        feedId, remindedAt: null, doneAt: null };
      run('INSERT INTO todos VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)',
        todo.id, title, note, due, customer, todo.status, feedId, todo.createdAt);
      return todo;
    },
    // 일반 객체로 돌려주고 없는 ID는 undefined로 둔다.
    get(id) {
      const row = get('SELECT * FROM todos WHERE id = ?', id);
      return row && { ...row };
    },
    // 상태 필터를 생략하면 전체를 보여준다.
    list({ status } = {}) {
      const rows = status
        ? all(`SELECT * FROM todos WHERE status = ? ${newest}`, status)
        : all(`SELECT * FROM todos ${newest}`);
      return rows.map((row) => ({ ...row }));
    },
    // 허용된 필드만 고치고 완료 시각은 상태가 바뀔 때 기록한다.
    update(id, patch) {
      return transaction(db, () => {
        const todo = todos.get(id);
        if (!todo) return undefined;
        const before = todo.status;
        const due = todo.due;
        for (const field of todoFields) {
          if (Object.hasOwn(patch, field) && patch[field] !== undefined) todo[field] = patch[field];
        }
        if (todo.status !== before) todo.doneAt = todo.status === 'done' ? new Date().toISOString() : null;
        if (todo.due !== due && !Object.hasOwn(patch, 'remindedAt')) todo.remindedAt = null;
        run(`UPDATE todos SET ${todoFields.map((field) => field + ' = ?').join(', ')} WHERE id = ?`,
          ...todoFields.map((field) => todo[field]), id);
        return todo;
      });
    },
    // 없는 할 일은 변경 행 수로 구분한다.
    remove(id) {
      return run('DELETE FROM todos WHERE id = ?', id).changes > 0;
    },
    // 마감이 지났고 아직 알리지 않은 열린 할 일만 가져온다.
    dueForReminder(nowIso) {
      return all(`SELECT * FROM todos WHERE status = 'open' AND due <= ? AND remindedAt IS NULL
        ORDER BY due, rowid`, nowIso).map((row) => ({ ...row }));
    },
  };

  const memories = {
    // 카테고리를 지정하지 않아도 짧은 메모를 저장할 수 있다.
    add({ text, category = 'general' }) {
      const memory = { ...identity(), text, category };
      run('INSERT INTO memories VALUES (?, ?, ?, ?)', memory.id, text, category, memory.createdAt);
      return memory;
    },
    // 메모는 본문과 카테고리에서 글자 그대로 찾는다.
    list({ query = '' } = {}) {
      const pattern = likePattern(query);
      return all(`SELECT * FROM memories WHERE text LIKE ? ESCAPE '\\'
        OR category LIKE ? ESCAPE '\\' ${newest}`, pattern, pattern).map((row) => ({ ...row }));
    },
    // 삭제 여부를 변경 행 수로 확인한다.
    remove(id) {
      return run('DELETE FROM memories WHERE id = ?', id).changes > 0;
    },
  };

  const chat = {
    // 추가 정보는 JSON으로 같이 보관한다.
    append({ session, role, content, extra = {} }) {
      const message = { ...identity(), session, role, content, extra };
      run('INSERT INTO chat VALUES (?, ?, ?, ?, ?, ?)',
        message.id, session, role, content, JSON.stringify(extra), message.createdAt);
      return message;
    },
    // 최근 메시지부터 고른 뒤 대화 순서대로 넘긴다.
    list({ session, limit = 50 } = {}) {
      const rows = session === undefined
        ? all(`SELECT * FROM chat ${newest} LIMIT ?`, limit)
        : all(`SELECT * FROM chat WHERE session = ? ${newest} LIMIT ?`, session, limit);
      return rows.reverse().map((row) => unpack(row, 'extra'));
    },
    // 최근에 메시지가 추가된 세션을 먼저 보여준다.
    sessions() {
      return all('SELECT session FROM chat GROUP BY session ORDER BY max(rowid) DESC')
        .map((row) => row.session);
    },
    // 지정한 대화에만 삭제를 적용한다.
    clear(session) {
      return run('DELETE FROM chat WHERE session = ?', session).changes;
    },
  };

  const kv = {
    // 저장된 null과 등록되지 않은 키를 구별한다.
    get(key, fallback) {
      const row = get('SELECT value FROM kv WHERE key = ?', key);
      return row ? JSON.parse(row.value) : fallback;
    },
    // 같은 키의 값을 한 문장으로 교체한다.
    set(key, value) {
      run('INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key, JSON.stringify(value));
    },
  };

  return {
    feeds, todos, memories, chat, kv,
    // 전체 데이터를 같은 시점의 JSON 형태로 읽는다.
    exportAll() {
      return transaction(db, () => ({
        feeds: feeds.list({ limit: -1 }),
        todos: todos.list(),
        memories: memories.list(),
        chat: chat.list({ limit: -1 }),
        kv: Object.fromEntries(all('SELECT * FROM kv').map(({ key, value }) => [key, JSON.parse(value)])),
      }));
    },
    // 중간 실패가 나도 일부만 지워진 상태가 남지 않게 한다.
    wipe() {
      transaction(db, () => db.exec('DELETE FROM feeds; DELETE FROM todos; DELETE FROM memories; DELETE FROM chat; DELETE FROM kv;'));
    },
    // 종료 전에 SQLite 핸들을 돌려준다.
    close() {
      db.close();
    },
  };
}

module.exports = { openStore };
