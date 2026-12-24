'use strict';
// 개인 자료 표의 모양. migrations의 줄은 고치지 않고 뒤에 더하기만 한다(이미 만들어진 자료가 이 순서로 올라온다).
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

// 빨리 찾기 위한 색인. 자료의 모양은 그대로라 버전을 올리지 않는다. 예전 버전으로 되돌려도 그대로 열린다.
const INDEXES = `
  CREATE INDEX IF NOT EXISTS feeds_created ON feeds(createdAt);
  CREATE INDEX IF NOT EXISTS chat_session_created ON chat(session, createdAt);
  CREATE INDEX IF NOT EXISTS todos_status_created ON todos(status, createdAt);
`;
const ready = (db) => db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name IN ('feeds_created', 'chat_session_created', 'todos_status_created')").get().n === 3;
module.exports = { migrations, addIndexes(db) { if (!ready(db)) db.exec(INDEXES); } };
