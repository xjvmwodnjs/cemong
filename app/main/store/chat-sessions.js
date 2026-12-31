'use strict';

// 지난 대화는 chat 표의 세션 이름으로만 구분한다.
const past = "session GLOB 'past:*' AND length(session) > 5 AND substr(session, 6) NOT GLOB '*[^a-z0-9]*'";
const visible = `(session = 'main' OR (${past}))`;

function createChatSessions({ all, get, run, guard, tally }) {
  return {
    has: (session) => Boolean(get('SELECT 1 FROM chat WHERE session = ? LIMIT 1', session)),
    hasUser: (session) => Boolean(get("SELECT 1 FROM chat WHERE session = ? AND role = 'user' LIMIT 1", session)),
    move: (from, to) => run('UPDATE chat SET session = ? WHERE session = ?', to, from),
    summaries({ includeMain = false, limit = -1 } = {}) {
      return all(`WITH sessions AS (
        SELECT session, count(*) AS count, max(rowid) AS last FROM chat
        WHERE ${includeMain ? visible : past} GROUP BY session
      )
      SELECT s.session AS id, s.count, c.createdAt AS at,
        (SELECT content FROM chat WHERE session = s.session AND role = 'user' ORDER BY rowid LIMIT 1) AS first
      FROM sessions s JOIN chat c ON c.rowid = s.last ORDER BY at DESC, s.last DESC LIMIT ?`, limit);
    },
    // 응답의 부가 정보와 글 ID는 검색에 필요하지 않다.
    texts: () => all(`SELECT session, content FROM chat WHERE ${visible} ORDER BY rowid DESC`),
    rows: (session) => all('SELECT id, content FROM chat WHERE session = ? ORDER BY rowid DESC', session),
    trim(limit) {
      run(`DELETE FROM chat WHERE session IN (
        SELECT c.session FROM (SELECT max(rowid) AS last FROM chat WHERE ${past} GROUP BY session) s
        JOIN chat c ON c.rowid = s.last ORDER BY c.createdAt DESC, s.last DESC LIMIT -1 OFFSET ?)`, limit);
    },
    clearPast() {
      const { count } = get(`SELECT count(DISTINCT session) AS count FROM chat WHERE ${past}`);
      run(`DELETE FROM chat WHERE ${past}`);
      return count;
    },
    snapshot: (session) => all('SELECT * FROM chat WHERE session = ? ORDER BY rowid', session),
    restore(rows) {
      for (const row of rows) run('INSERT INTO chat VALUES (?, ?, ?, ?, ?, ?)',
        row.id, guard.key(row.session), row.role, guard.text(row.content),
        JSON.stringify(guard.deep(JSON.parse(row.extra))), row.createdAt);
      tally();
    }
  };
}

module.exports = { createChatSessions };
