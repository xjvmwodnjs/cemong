'use strict';
// SQLite 파일(.db, .sqlite). 읽기만, 옆에 다른 파일을 만들지 않게 연다. 암호화된 것은 열지 않는다(열리지도 않는다). 표마다 앞부분만 글로 옮긴다.
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const [TABLES, ROWS, CELL] = [60, 300, 300];
const isSqlite = (b) => b.toString('latin1', 0, 16) === 'SQLite format 3\0';
const quote = (name) => `"${String(name).replaceAll('"', '""')}"`;
const cell = (v) => (v === null ? '' : v instanceof Uint8Array ? `(자료 ${v.length}바이트)` : String(v).replace(/\s+/g, ' ').slice(0, CELL));

function sqliteText(file) {
  if (!file || !fs.existsSync(file)) throw Object.assign(new Error('sqlite'), { say: '압축 속의 데이터베이스 파일은 바로 못 읽어. 꺼내서 줘.' });
  const { DatabaseSync } = require('node:sqlite');
  const at = pathToFileURL(file); at.search = '?mode=ro&immutable=1';
  const db = new DatabaseSync(at, { readOnly: true, allowExtension: false });
  try {
    const names = db.prepare("select name from sqlite_master where type in ('table','view') and name not like 'sqlite_%' order by name").all().map((r) => r.name);
    const parts = names.slice(0, TABLES).map((name) => {
      try {
        const rows = db.prepare(`select * from ${quote(name)} limit ${ROWS + 1}`).all(); const cols = db.prepare(`pragma table_info(${quote(name)})`).all().map((c) => c.name);
        return `[표: ${name}]${rows.length > ROWS ? ` 앞의 ${ROWS}줄만` : ''}\n${cols.join('\t')}\n${rows.slice(0, ROWS).map((r) => cols.map((c) => cell(r[c])).join('\t')).join('\n')}`;
      } catch { return `[표: ${name}] 읽지 못했음`; }
    });
    return [`[데이터베이스] 표 ${names.length}개${names.length > TABLES ? `. 앞의 ${TABLES}개만` : ''}`, ...parts].join('\n\n');
  } finally { db.close(); }
}
module.exports = { isSqlite, sqliteText };
