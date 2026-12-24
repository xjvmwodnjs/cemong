'use strict';

const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { expire } = require('./retention');
const { createGuard, KEY: PRIVACY_KEY } = require('./guard');
const { scrub, compact } = require('./scrub');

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
  `
  ALTER TABLE memories ADD COLUMN title TEXT NOT NULL DEFAULT '';
  ALTER TABLE memories ADD COLUMN ref TEXT;
  ALTER TABLE memories ADD COLUMN updatedAt TEXT NOT NULL DEFAULT '';
  UPDATE memories SET updatedAt = createdAt WHERE updatedAt = '';
  CREATE UNIQUE INDEX memories_work_ref ON memories(category, ref) WHERE ref IS NOT NULL;
  CREATE INDEX memories_category_updated ON memories(category, updatedAt DESC);
  CREATE VIRTUAL TABLE memory_search USING fts5(
    title, text, content='memories', content_rowid='rowid', tokenize='trigram'
  );
  INSERT INTO memory_search(rowid, title, text) SELECT rowid, title, text FROM memories;
  CREATE TRIGGER memory_insert AFTER INSERT ON memories BEGIN
    INSERT INTO memory_search(rowid, title, text) VALUES (new.rowid, new.title, new.text);
  END;
  CREATE TRIGGER memory_delete AFTER DELETE ON memories BEGIN
    INSERT INTO memory_search(memory_search, rowid, title, text)
    VALUES ('delete', old.rowid, old.title, old.text);
  END;
  CREATE TRIGGER memory_update AFTER UPDATE ON memories BEGIN
    INSERT INTO memory_search(memory_search, rowid, title, text)
    VALUES ('delete', old.rowid, old.title, old.text);
    INSERT INTO memory_search(rowid, title, text) VALUES (new.rowid, new.title, new.text);
  END;
  `,
];

const newest = 'ORDER BY createdAt DESC, rowid DESC';
const newestMemory = 'ORDER BY updatedAt DESC, createdAt DESC, rowid DESC';
const todoFields = ['title', 'note', 'due', 'customer', 'status', 'feedId', 'remindedAt', 'doneAt'];

// 기존 category 'user' 자료를 사실(fact) 기억으로 일관되게 읽는다.
function unpackMemory(row) {
  if (!row) return undefined;
  return { ...row, kind: row.category === 'user' ? 'fact' : row.category };
}

// 기억 종류 필터에 기존 category 'user'를 fact에 포함시킨다.
function kindClause(kinds, args) {
  const list = [...new Set(kinds.flatMap((k) => (k === 'fact' ? ['fact', 'user'] : [k])))];
  args.push(...list);
  return `category IN (${list.map(() => '?').join(', ')})`;
}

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
function identify(now) {
  return { id: randomUUID(), createdAt: now().toISOString() };
}

const NOT_MINE = { own: [] }; // 받은 자료에서는 내 이름도 [나]로 적는다
// 저장소 하나가 데이터베이스 수명과 버전 관리를 맡는다.
// onTodoDone: 할 일이 끝난 순간 한 번 불린다. 말풍선, 화면, 도구 어디서 끝내도 빠지지 않게 여기서 알린다.
// now는 시험에서 시계를 옮길 때만 바꾼다.
// 쓰는 글은 모두 guard(개인정보 문)를 지난다. privacy는 빼지 않을 내 호칭과 팀 정책의 추가 모양만 알려 줄 뿐, 문을 끄지는 못한다.
function openStore(filePath, { onTodoDone, now = () => new Date(), privacy } = {}) {
  const identity = () => identify(now);
  const guard = createGuard({ getOptions: privacy });
  const db = new DatabaseSync(filePath);
  let scrubbed = false; // 예전 자료를 새 규칙으로 다시 훑었나
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;'); // 지운 글이 파일에 남지 않게 0으로 덮는다
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version > migrations.length) throw new Error('더 최신 버전의 CE몽에서 이 데이터를 열어 줘.');
      for (let i = version; i < migrations.length; i += 1) {
        db.exec(migrations[i]);
        db.exec(`PRAGMA user_version = ${i + 1}`);
      }
    });
    scrubbed = scrub(db, guard, transaction);
  } catch (error) {
    db.close();
    throw error;
  }

  // 고정된 SQL에 값만 바인딩해 입력이 검색 문법으로 해석되지 않게 한다.
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  // 무엇을 몇 곳 뺐는지 수만 적어 둔다. 뺀 내용은 어디에도 남기지 않는다.
  const tally = (force = false) => { if (guard.changed() || force) run('INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', PRIVACY_KEY, JSON.stringify(guard.state())); };

  const feeds = {
    // UTF-16 서로게이트 중간에서 본문을 자르지 않는다.
    add({ title = '', source = '', kind = 'text', text = '', meta = {} }) {
      const entry = { ...identity(), title: guard.text(title, NOT_MINE), source: guard.text(source, NOT_MINE), kind: guard.key(String(kind).slice(0, 40)), text: guard.text(text, NOT_MINE).slice(0, 200000), meta: guard.deep(meta) };
      entry.text = entry.text.replace(/[\uD800-\uDBFF]$/, '');
      run('INSERT INTO feeds VALUES (?, ?, ?, ?, ?, ?, ?)',
        entry.id, entry.title, entry.source, entry.kind, entry.text, JSON.stringify(entry.meta), entry.createdAt);
      tally();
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
      const todo = { ...identity(), title: guard.text(title), note: guard.text(note), due, customer: guard.text(customer), status: 'open',
        feedId: guard.key(feedId), remindedAt: null, doneAt: null };
      run('INSERT INTO todos VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)',
        todo.id, todo.title, todo.note, due, todo.customer, todo.status, todo.feedId, todo.createdAt);
      tally();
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
      let finished = false;
      const result = transaction(db, () => {
        const todo = todos.get(id);
        if (!todo) return undefined;
        const before = todo.status;
        const due = todo.due;
        for (const field of todoFields) {
          if (Object.hasOwn(patch, field) && patch[field] !== undefined) todo[field] = ['title', 'note', 'customer'].includes(field) ? guard.text(patch[field]) : field === 'feedId' ? guard.key(patch[field]) : patch[field];
        }
        finished = todo.status === 'done' && before !== 'done';
        if (todo.status !== before) todo.doneAt = todo.status === 'done' ? now().toISOString() : null;
        if (todo.due !== due && !Object.hasOwn(patch, 'remindedAt')) todo.remindedAt = null;
        run(`UPDATE todos SET ${todoFields.map((field) => field + ' = ?').join(', ')} WHERE id = ?`,
          ...todoFields.map((field) => todo[field]), id);
        tally();
        return todo;
      });
      if (finished) onTodoDone?.({ ...result });
      return result;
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
    add({ text, category = 'general', kind, title = '', ref = null, createdAt, updatedAt }) {
      const cat = kind || category || 'general';
      const base = identity();
      const created = createdAt || base.createdAt;
      const entry = { id: base.id, text: guard.text(text), category: cat, createdAt: created, title: guard.text(title), ref: ref && guard.key(ref), updatedAt: updatedAt || created };
      run('INSERT INTO memories (id, text, category, createdAt, title, ref, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)', ...Object.values(entry));
      tally();
      return unpackMemory(entry);
    },
    // 단건 기억을 kind와 함께 돌려준다.
    get(id) {
      return unpackMemory(get('SELECT * FROM memories WHERE id = ?', id));
    },
    // 3자 이상 검색어는 FTS5 trigram을 쓰고, 2자 이하 한국어 단어는 LIKE로 보완한다.
    list({ query = '', kind, kinds, since, limit } = {}) {
      const clauses = [];
      const args = [];
      if (Array.isArray(kinds) && kinds.length) clauses.push(kindClause(kinds, args));
      else if (kind) clauses.push(kindClause([kind], args));
      if (since) {
        clauses.push('createdAt >= ?');
        args.push(since);
      }
      if (query) {
        if (query.includes('\0')) {
          clauses.push('(instr(title, ?) OR instr(text, ?) OR instr(category, ?))');
          args.push(query, query, query);
        } else if ([...query].length >= 3) {
          clauses.push("(rowid IN (SELECT rowid FROM memory_search WHERE memory_search MATCH ?) OR category LIKE ? ESCAPE '\\')");
          args.push('"' + query.replace(/"/g, '""') + '"', likePattern(query));
        } else {
          const pattern = likePattern(query);
          clauses.push("(title LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')");
          args.push(pattern, pattern, pattern);
        }
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const cap = typeof limit === 'number' ? 'LIMIT ?' : '';
      if (typeof limit === 'number') args.push(limit);
      return all(`SELECT * FROM memories ${where} ${newestMemory} ${cap}`, ...args).map(unpackMemory);
    },
    // 같은 기억을 갱신할 때 FTS5 색인 트리거도 함께 작동하게 한다.
    update(id, patch = {}) {
      return transaction(db, () => {
        const row = get('SELECT * FROM memories WHERE id = ?', id);
        if (!row) return undefined;
        const next = {
          ...row,
          text: Object.hasOwn(patch, 'text') ? guard.text(patch.text) : row.text,
          title: Object.hasOwn(patch, 'title') ? guard.text(patch.title) : row.title,
          category: patch.kind || (Object.hasOwn(patch, 'category') ? patch.category : row.category),
          updatedAt: patch.updatedAt || now().toISOString(),
        };
        run('UPDATE memories SET text = ?, title = ?, category = ?, updatedAt = ? WHERE id = ?',
          next.text, next.title, next.category, next.updatedAt, id);
        tally();
        return unpackMemory(next);
      });
    },
    // 업무 이력의 ref 중복 저장을 막기 위해 같은 ref가 있는지 먼저 찾는다.
    findByRef(ref, kind = 'work') {
      if (!ref) return undefined;
      return unpackMemory(get('SELECT * FROM memories WHERE category = ? AND ref = ?', kind, guard.key(ref)));
    },
    // 이력이 무한정 늘어나지 않게 최신 상한만 남기고 오래된 항목을 지운다.
    prune(kind, maxCount) {
      return run(
        `DELETE FROM memories WHERE id IN (
          SELECT id FROM memories WHERE category = ? ${newestMemory} LIMIT -1 OFFSET ?
        )`,
        kind, Math.max(0, maxCount)
      ).changes;
    },
    // 삭제 여부를 변경 행 수로 확인한다.
    remove(id) {
      return run('DELETE FROM memories WHERE id = ?', id).changes > 0;
    },
  };

  const chat = {
    // 추가 정보는 JSON으로 같이 보관한다.
    append({ session, role, content, extra = {} }) {
      const message = { ...identity(), session: guard.key(session), role, content: guard.text(content), extra: guard.deep(extra) };
      run('INSERT INTO chat VALUES (?, ?, ?, ?, ?, ?)',
        message.id, message.session, role, message.content, JSON.stringify(message.extra), message.createdAt);
      tally();
      return message;
    },
    // 최근 메시지부터 고른 뒤 대화 순서대로 넘긴다.
    list({ session: given, limit = 50, after } = {}) {
      const session = guard.key(given);
      if (session !== undefined && after !== undefined) {
        return all(`SELECT * FROM chat WHERE session = ? AND rowid > (SELECT rowid FROM chat WHERE id = ?) ${newest} LIMIT ?`, session, after, limit)
          .reverse().map((row) => unpack(row, 'extra'));
      }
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
      return run('DELETE FROM chat WHERE session = ?', guard.key(session)).changes;
    },
  };

  const kv = {
    // 저장된 null과 등록되지 않은 키를 구별한다.
    get(key, fallback) {
      const row = get('SELECT value FROM kv WHERE key = ?', guard.key(key));
      return row ? JSON.parse(row.value) : fallback;
    },
    // 같은 키의 값을 한 문장으로 교체한다.
    set(key, value) {
      run('INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        guard.key(key), JSON.stringify(guard.deep(value)));
      if (key !== PRIVACY_KEY) tally();
    },
  };
  // 화면과 점검이 보는 수. refuse는 사적인 자료를 아예 받지 않았을 때 센다.
  const shield = { state: guard.state, options: guard.options, key: guard.key, count: guard.count, refuse() { guard.refuse(); tally(); } };

  return {
    feeds, todos, memories, chat, kv, privacy: shield, scrubbed, compact: () => compact(db), cleaned() { guard.pending(false); tally(); },
    // 전체 데이터를 같은 시점의 JSON 형태로 읽는다.
    exportAll() {
      return transaction(db, () => ({
        feeds: feeds.list({ limit: -1 }),
        todos: todos.list(),
        memories: memories.list(),
        chat: chat.list({ limit: -1 }),
        kv: Object.fromEntries(all('SELECT * FROM kv WHERE key != ?', PRIVACY_KEY).map(({ key, value }) => [key, JSON.parse(value)])),
      }));
    },
    // 중간 실패가 나도 일부만 지워진 상태가 남지 않게 한다.
    wipe() {
      transaction(db, () => db.exec('DELETE FROM feeds; DELETE FROM todos; DELETE FROM memories; DELETE FROM chat; DELETE FROM kv;'));
      guard.reset(); tally(true);
    },
    expire: (days) => transaction(db, () => expire(run, now(), days)),
    // 종료 전에 SQLite 핸들을 돌려준다.
    close() {
      db.close();
    },
  };
}

module.exports = { openStore };
