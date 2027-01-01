'use strict';
// 과제 장부의 내 PC 사본(ledger.db). 저장소가 끊겨도 읽고 적을 수 있고, 다시 이어지면 못 보낸 것만 올린다.
// 저장소에서 다시 받을 수 있는 자료라 깨지면 새로 만든다. 아직 못 보낸 내 사건만 여기에 유일하게 있다.
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { foldProject, foldRecord } = require('./fold');
const { readLines, seed, parseName, projectOf, segmentName } = require('./log');

const TABLES = `
CREATE TABLE ev (id TEXT PRIMARY KEY, seg TEXT NOT NULL, author TEXT NOT NULL, clock INTEGER NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL,
  op TEXT NOT NULL, target TEXT NOT NULL, scope TEXT NOT NULL, data TEXT, salt TEXT NOT NULL, body TEXT NOT NULL, wait INTEGER NOT NULL DEFAULT 0, over TEXT NOT NULL DEFAULT '');
CREATE INDEX ev_target ON ev(target); CREATE INDEX ev_seg ON ev(seg); CREATE INDEX ev_wait ON ev(wait) WHERE wait = 1; CREATE INDEX ev_clock ON ev(clock); CREATE INDEX ev_over ON ev(target) WHERE over <> ''; CREATE INDEX ev_erase ON ev(target) WHERE op = 'record.erase';
CREATE TABLE seg (name TEXT PRIMARY KEY, size INTEGER NOT NULL, tag TEXT NOT NULL, used INTEGER NOT NULL, sum TEXT NOT NULL, lastSize INTEGER NOT NULL, lastHash TEXT NOT NULL,
  broken INTEGER NOT NULL, newer INTEGER NOT NULL, cut INTEGER NOT NULL);
CREATE TABLE project (id TEXT PRIMARY KEY, data TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE TABLE record (id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, day TEXT NOT NULL, due TEXT, author TEXT NOT NULL,
  mark TEXT, hidden TEXT NOT NULL, title TEXT NOT NULL, find TEXT NOT NULL, updatedAt TEXT NOT NULL, news INTEGER NOT NULL);
CREATE TABLE doc (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE INDEX record_project ON record(project, day); CREATE INDEX record_day ON record(day, updatedAt); CREATE INDEX record_sum ON record(hidden, project, day, updatedAt, news); CREATE INDEX record_open ON record(status, hidden, project, kind, due, title); CREATE INDEX record_mark ON record(mark) WHERE mark IS NOT NULL; CREATE INDEX record_news ON record(news);
CREATE TABLE wipe (id TEXT PRIMARY KEY, seg TEXT NOT NULL, over TEXT NOT NULL);
CREATE TABLE pick (id TEXT PRIMARY KEY, feedId TEXT NOT NULL, state TEXT NOT NULL, data TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;
const SCHEMA = 2; // 표의 모양을 바꾸면 올린다. 예전 사본은 버리고 저장소에서 다시 받는다
const flat = (value) => String(value).normalize('NFC').toLowerCase();

function openDatabase(file) {
  const make = () => {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; PRAGMA cache_size=-16000; PRAGMA wal_autocheckpoint=4000;');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version === 0) db.exec(`BEGIN; ${TABLES} PRAGMA user_version=${SCHEMA}; COMMIT;`);
    else if (version !== SCHEMA) { db.close(); throw Object.assign(new Error('과제 장부 사본의 버전이 달라.'), { code: 'LEDGER_VERSION' }); }
    return db;
  };
  try { return make(); } catch (error) {
    if (file === ':memory:' || /locked|busy/i.test(String(error.message))) throw error;
    console.error('[ledger] 사본을 새로 만듭니다.', error.message);
    for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
    return make();
  }
}

function openCache(file) {
  const db = openDatabase(file);
  const prepared = new Map();
  const sql = (text) => { let s = prepared.get(text); if (!s) { if (prepared.size >= 300) prepared.clear(); prepared.set(text, s = db.prepare(text)); } return s; };
  let depth = 0;
  let version = 0; // 접은 모습이 바뀔 때마다 오른다. 목록을 다시 셈할지 정하는 데 쓴다
  function tx(run) { // 겹쳐 불러도 바깥 것 하나로 묶는다
    if (depth) return run();
    db.exec('BEGIN IMMEDIATE'); depth += 1;
    try { const r = run(); db.exec('COMMIT'); return r; } catch (error) { db.exec('ROLLBACK'); version += 1; throw error; } finally { depth -= 1; }
  }
  const unpackEvent = (r) => r && { id: r.id, seg: r.seg, author: r.author, clock: r.clock, at: r.at, by: r.by, op: r.op, on: r.target, in: r.scope, set: r.data === null ? null : JSON.parse(r.data), salt: r.salt, body: r.body, wait: r.wait === 1, over: r.over };
  const eventsOf = (target) => sql('SELECT * FROM ev WHERE target = ?').all(target).map(unpackEvent);
  const meta = (key, fallback = null) => { const r = sql('SELECT value FROM meta WHERE key = ?').get(key); return r ? JSON.parse(r.value) : fallback; };
  let managers = new Set([...(meta('info')?.managers || []), ...(meta('info')?.former || [])]);
  const setMeta = (key, value) => { sql('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(key, JSON.stringify(value)); };

  function putEvent(e, seg, author, wait) {
    sql('INSERT OR REPLACE INTO ev (id, seg, author, clock, at, by, op, target, scope, data, salt, body, wait, over) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(e.id, seg, author, e.clock, e.at, e.by || '', e.op, e.on, e.in || '', e.set ? JSON.stringify(e.set) : null, e.salt || '', e.body || '', wait ? 1 : 0, e.over || '');
  }

  // 바뀐 것만 다시 접는다. news는 이 PC에 도착한 순서라 시계가 어긋난 PC의 기록도 "새 소식"으로 잡힌다.
  function refold(targets) {
    const changed = { projects: new Set(), records: new Set() };
    let news = meta('news', 0);
    version += 1;
    for (const target of targets) {
      const events = eventsOf(target);
      const old = sql('SELECT project, data FROM record JOIN doc USING (id) WHERE id = ?').get(target);
      if (events.some((e) => e.op.startsWith('project.')) || sql('SELECT 1 FROM project WHERE id = ?').get(target)) {
        const p = foldProject(events.filter((e) => e.op.startsWith('project.')), { managers });
        if (p) sql('INSERT OR REPLACE INTO project VALUES (?, ?, ?)').run(target, JSON.stringify(p), p.updatedAt);
        else sql('DELETE FROM project WHERE id = ?').run(target);
        changed.projects.add(target);
        continue;
      }
      const r = foldRecord(events, { managers });
      const data = r && JSON.stringify(r);
      if (old && old.data === data) continue;
      if (old) for (const t of ['record', 'doc']) sql(`DELETE FROM ${t} WHERE id = ?`).run(target);
      if (r) {
        news += 1;
        sql('INSERT INTO record (id, project, kind, status, day, due, author, mark, hidden, title, find, updatedAt, news) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(target, r.project, r.kind, r.status, r.day, r.due, r.author, r.mark || null, r.hidden, r.title, flat([r.title, r.text, ...r.tags].join('\n')), r.updatedAt, news);
        sql('INSERT INTO doc VALUES (?, ?)').run(target, data);
        changed.projects.add(r.project);
      }
      if (old) changed.projects.add(old.project);
      changed.records.add(target);
    }
    setMeta('news', news);
    return changed;
  }

  // 저장소에서 읽은 토막을 받아들인다. from이 0이면 그 파일을 통째로 다시 받은 것이라, 파일에 없는 옛 사건을 버린다.
  function absorb(name, bytes, { size, tag, from = 0, mine = false }) {
    return tx(() => {
      const { author, project } = parseName(name);
      const before = segment(name);
      const read = readLines(bytes, { name, prev: from > 0 ? before.sum : seed(name) });
      const touched = new Set();
      if (from === 0) {
        const kept = new Set(read.events.map((e) => e.id));
        for (const row of sql('SELECT id, target, wait FROM ev WHERE seg = ?').all(name)) {
          if (kept.has(row.id) || row.wait) continue;
          touched.add(row.target);
          // 저장소가 옛 백업으로 돌아가 내 사건이 사라졌으면 다시 보낸다. 남의 것은 저장소가 맞다.
          if (mine) sql('UPDATE ev SET wait = 1 WHERE id = ? AND data IS NOT NULL').run(row.id); else sql('DELETE FROM ev WHERE id = ?').run(row.id);
        }
      }
      for (const e of read.events) {
        if (project && projectOf(e) !== project) continue; // 다른 과제의 일을 이 과제의 파일에 적은 줄. 서버는 이름만 보고 내주므로 여기서 거른다
        const old = unpackEvent(sql('SELECT * FROM ev WHERE id = ?').get(e.id));
        if (old && old.author !== author) continue; // 남의 번호를 흉내 낸 줄
        if (old && !old.wait && Boolean(old.set) === Boolean(e.set)) continue;
        if (old && !old.set && e.set) { // 나는 지웠고 저장소에는 남아 있다. 저장소가 옛 백업으로 돌아간 것일 수 있어 내 것은 다시 지운다
          sql('UPDATE ev SET wait = 0 WHERE id = ?').run(e.id);
          if (mine) sql('INSERT OR REPLACE INTO wipe VALUES (?, ?, ?)').run(e.id, name, old.over);
          continue;
        }
        putEvent(e, name, author, false);
        touched.add(e.on);
      }
      const base = from > 0 ? before : { broken: 0, newer: 0, cut: 0, used: 0 };
      sql('INSERT OR REPLACE INTO seg VALUES (?,?,?,?,?,?,?,?,?,?)').run(name, size, tag, from + read.used, read.sum, read.last?.size ?? 0, read.last?.hash ?? '', base.broken + read.broken, base.newer + read.newer, base.cut + read.cut);
      return refold(touched);
    });
  }
  function record(id) { const r = sql('SELECT data FROM doc WHERE id = ?').get(id); return r ? JSON.parse(r.data) : null; }
  function segment(name) { return sql('SELECT * FROM seg WHERE name = ?').get(name) || null; }

  // 내 사건을 적는다. 시계는 지금까지 본 가장 큰 값 다음이라, 다른 사람의 변경을 본 뒤에 한 일은 언제나 나중이 된다.
  function add(events, author) {
    return tx(() => {
      let clock = Math.max(meta('clock', 0), sql('SELECT MAX(clock) AS c FROM ev').get().c || 0);
      for (const e of events) { clock += 1; e.clock = clock; putEvent(e, e.seg, author, true); }
      setMeta('clock', clock);
      return refold(new Set(events.map((e) => e.on)));
    });
  }

  // 내용을 바로 지우고, 저장소에서 지울 것은 목록에 남긴다. over는 기간이 다 돼 지우는 것이다(고쳐 쓰려고 지우는 것이 아니라).
  function purge(ids, { over = false } = {}) {
    return tx(() => {
      const touched = new Set();
      for (const id of ids) {
        const e = unpackEvent(sql('SELECT * FROM ev WHERE id = ?').get(id));
        if (!e || !e.set) continue;
        touched.add(e.on);
        const mark = over ? e.set.of || '1' : '';
        // 아직 안 보낸 것도 줄은 남긴다. 마침 보내는 중이었다면 되돌아온 내용을 다시 담지 않기 위해서다.
        sql("UPDATE ev SET data = NULL, by = '', salt = '', wait = 0, over = ? WHERE id = ?").run(mark, id);
        sql('INSERT OR REPLACE INTO wipe VALUES (?, ?, ?)').run(id, e.seg, mark);
      }
      return refold(touched);
    });
  }

  /* 저장소가 조직별로 나눠 보기를 켜거나 껐다. 파일 이름이 모두 달라지므로 처음부터 다시 받는다.
     아직 못 보낸 것과 지우기로 한 것만 남겨 새 이름으로 옮긴다. 접어 둔 모습은 다 받은 뒤 sweep이 맞춘다(같은 글이 새 소식으로 잡히지 않게). */
  function rehome(on) {
    tx(() => {
      sql('DELETE FROM ev WHERE wait = 0 AND id NOT IN (SELECT id FROM wipe)').run();
      for (const e of sql('SELECT * FROM ev').all().map(unpackEvent)) {
        const name = segmentName(e.author, e.at, on ? projectOf(e) || record(e.on)?.project || '' : '');
        sql('UPDATE ev SET seg = ? WHERE id = ?').run(name, e.id);
        sql('UPDATE wipe SET seg = ? WHERE id = ?').run(name, e.id);
      }
      sql('DELETE FROM seg').run();
      for (const [k, v] of [['org', on ? 'new' : ''], ['filled', false], ['fullDay', ''], ['sweep', true]]) setMeta(k, v);
    });
  }
  // 이제 볼 수 없거나 없어진 것을 접어 둔 모습에서도 뺀다.
  function sweep() {
    if (!meta('sweep')) return null;
    return tx(() => { setMeta('sweep', false); return refold(new Set(sql('SELECT id FROM project WHERE id NOT IN (SELECT target FROM ev) UNION SELECT id FROM record WHERE id NOT IN (SELECT target FROM ev)').all().map((r) => r.id))); });
  }

  const gone = (id) => !sql('SELECT 1 FROM project WHERE id = ?').get(id) && Boolean(sql("SELECT 1 FROM ev WHERE target = ? AND over <> '' AND op = 'project.add'").get(id)); // 기간이 지나 지워진 과제
  const erased = () => sql("SELECT DISTINCT target FROM ev WHERE op = 'record.erase' AND data IS NOT NULL").all().map((r) => r.target); // 관리자가 지웠다고 적은 기록
  // 남이 지운 것에 딸린 내 줄. 관리자가 지운 내 기록, 신고 기한이 다 된 내 기록(신고 뒤에 고쳐 썼으면 남긴다), 기간이 지나 지워진 과제에 남긴 것이다.
  function ended(author) {
    const ids = [];
    const own = (target) => eventsOf(target).filter((e) => e.set && e.author === author && e.op !== 'record.erase').map((e) => e.id); // 지웠다는 줄 자체는 남겨야 모두에게 지워진다
    for (const target of erased()) if (!sql('SELECT 1 FROM doc WHERE id = ?').get(target)) ids.push(...own(target));
    for (const { target, over } of sql("SELECT target, over FROM ev WHERE over <> '' AND op = 'record.hide'").all()) {
      const r = sql('SELECT data FROM doc WHERE id = ?').get(target);
      if (r && JSON.parse(r.data).rev === over) ids.push(...own(target));
    }
    for (const { target } of sql("SELECT DISTINCT target FROM ev WHERE over <> '' AND op = 'project.add'").all()) {
      if (gone(target)) ids.push(...sql('SELECT id FROM ev WHERE author = ? AND data IS NOT NULL AND (target = ? OR target IN (SELECT id FROM record WHERE project = ? AND author = ?))').all(author, target, target, author).map((r) => r.id));
    }
    return [...new Set(ids)];
  }

  const visible = "hidden = ''";
  function records({ project, projects, kind, kinds, status, author, query, anyWords, from, to, hidden = false, hiddenAs, limit = 100, offset = 0, sort = 'day', after, period, count = true } = {}) {
    const where = [];
    const args = [];
    const put = (text, ...values) => { where.push(text); args.push(...values); };
    const ids = projects || (project ? [project] : null);
    if (ids) put(`project IN (${ids.map(() => '?').join(',') || 'NULL'})`, ...ids);
    const ks = kinds || (kind ? [kind] : null);
    if (ks) put(`kind IN (${ks.map(() => '?').join(',') || 'NULL'})`, ...ks);
    if (status) put('status = ?', status);
    if (author) put('author = ?', author);
    if (from) put('day >= ?', from);
    if (to) put('day <= ?', to);
    if (after !== undefined) put('news > ?', after);
    if (period) put("((day >= ? AND day <= ?) OR status = 'open' OR kind = 'milestone')", ...period);
    if (hiddenAs) put('hidden = ?', hiddenAs);
    else if (!hidden) put("+hidden = ''"); // +는 이 칸의 색인을 쓰지 말라는 표시. 쓰면 줄마다 따로 찾아가 몇 배 느리다
    // 한 해치를 다 훑어도 0.1초쯤이라 따로 색인을 두지 않는다. 색인을 두면 처음 받는 시간이 몇 배로 길어진다.
    for (const word of flat(query || '').trim().split(/\s+/).filter(Boolean).slice(0, 6)) put('instr(find, ?) > 0', word);
    if (anyWords?.length) put('EXISTS (SELECT 1 FROM json_each(?) WHERE instr(find, value) > 0)', JSON.stringify(anyWords));
    const tail = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const by = { day: 'day DESC, updatedAt DESC, id', news: 'news DESC', due: 'due IS NULL, due, day, id', updated: 'updatedAt DESC, id', made: "(SELECT json_extract(data, '$.createdAt') FROM doc WHERE doc.id = record.id) DESC, id" }[sort] || 'day DESC, updatedAt DESC, id';
    const items = sql(`SELECT data FROM (SELECT id AS rid, ROW_NUMBER() OVER () AS n FROM (SELECT id FROM record ${tail} ORDER BY ${by} LIMIT ? OFFSET ?)) JOIN doc ON doc.id = rid ORDER BY n`).all(...args, limit, offset).map((r) => JSON.parse(r.data));
    return { items, total: count ? sql(`SELECT COUNT(*) AS n FROM record ${tail}`).get(...args).n : items.length };
  }

  // 처음 받을 때만 디스크를 덜 기다린다. 도중에 꺼져도 저장소에서 다시 받으면 되고, 끝나면 원래대로 돌린다.
  const bulk = (on) => db.exec(on ? 'PRAGMA synchronous=OFF;' : 'PRAGMA synchronous=NORMAL;');

  return {
    tx, bulk, meta, setMeta, absorb, add, purge, rehome, sweep, gone, ended, records, eventsOf,
    // 팀 설정과 관리자를 한 묶음으로 바꾼다. 다시 펼치다 실패하면 둘 다 예전대로 두어, 다음에 처음부터 다시 하게 한다.
    setInfo(info) {
      const next = new Set([...info.managers, ...(info.former || [])]);
      const old = managers;
      try {
        return tx(() => {
          setMeta('info', info);
          if (next.size === old.size && [...next].every((v) => old.has(v))) return null;
          managers = next;
          return refold(new Set(sql('SELECT DISTINCT target FROM ev').all().map((r) => r.target)));
        });
      } catch (error) { managers = old; throw error; }
    },
    segment, segments: () => sql('SELECT * FROM seg').all(),
    dropSegment(name) { return tx(() => { const t = new Set(sql('SELECT DISTINCT target FROM ev WHERE seg = ? AND wait = 0').all(name).map((r) => r.target)); sql('DELETE FROM ev WHERE seg = ? AND wait = 0').run(name); sql('DELETE FROM seg WHERE name = ?').run(name); return refold(t); }); },
    people: () => sql("SELECT author AS id, by AS alias, MAX(clock) AS last FROM ev WHERE by <> '' GROUP BY author ORDER BY by").all().map(({ id, alias }) => ({ id, alias })), // 기록을 적은 적이 있는 사람과 마지막 별명
    projects: () => sql('SELECT data FROM project').all().map((r) => JSON.parse(r.data)),
    project: (id) => { const r = sql('SELECT data FROM project WHERE id = ?').get(id); return r ? JSON.parse(r.data) : null; },
    record,
    // 가려 둔 기록도 찾는다. 빼면 신고돼서 가린 글이 같은 파일이나 메일에서 다시 들어온다.
    byMark: (mark) => { const r = sql('SELECT data FROM record JOIN doc USING (id) WHERE mark = ? LIMIT 1').get(mark); return r ? JSON.parse(r.data) : null; },
    // 과제마다 마지막 기록 날과 열린 일. 목록을 그릴 때 기록을 다 읽지 않게 한다.
    totals: () => sql(`SELECT project, COUNT(*) AS count, MAX(day) AS lastDay, MAX(updatedAt) AS lastAt, MAX(news) AS news FROM record WHERE ${visible} GROUP BY project`).all(),
    lastAt: () => new Map(sql('SELECT project, MAX(updatedAt) AS at FROM record GROUP BY project').all().map((r) => [r.project, r.at])), // 가려진 것까지 본 마지막 움직임
    open: () => sql(`SELECT project, kind, due, title FROM record WHERE status = 'open' AND ${visible}`).all(), version: () => version,
    waiting: () => sql('SELECT * FROM ev WHERE wait = 1 ORDER BY clock').all().map(unpackEvent),
    waitingCount: () => sql('SELECT COUNT(*) AS n FROM ev WHERE wait = 1').get().n,
    sent(ids) { tx(() => { for (const id of ids) sql('UPDATE ev SET wait = 0 WHERE id = ?').run(id); }); },
    wipes: () => sql('SELECT * FROM wipe').all(), wiped(ids) { tx(() => { for (const id of ids) sql('DELETE FROM wipe WHERE id = ?').run(id); }); },
    texts: () => sql('SELECT * FROM ev WHERE data IS NOT NULL ORDER BY clock').iterate(), read: unpackEvent, // 관리자 도구가 쌓인 글을 하나씩 다시 볼 때
    erased,
    mine: (author) => sql('SELECT * FROM ev WHERE author = ? AND data IS NOT NULL ORDER BY clock').all(author).map(unpackEvent),
    picks: { put: (p) => sql('INSERT OR REPLACE INTO pick VALUES (?,?,?,?,?)').run(p.id, p.feedId, p.state, JSON.stringify(p.data), p.createdAt),
      list: (state) => sql('SELECT * FROM pick WHERE state = ? ORDER BY createdAt DESC').all(state).map((r) => ({ ...r, data: JSON.parse(r.data) })),
      get: (id) => { const r = sql('SELECT * FROM pick WHERE id = ?').get(id); return r ? { ...r, data: JSON.parse(r.data) } : null; }, hasFeed: (feedId) => Boolean(sql('SELECT 1 FROM pick WHERE feedId = ?').get(feedId)),
      dropFeed: (feedId) => sql("DELETE FROM pick WHERE feedId = ? AND state = 'new'").run(feedId) },
    health: () => { const r = sql('SELECT COALESCE(SUM(broken),0) AS broken, COALESCE(SUM(newer),0) AS newer, COALESCE(SUM(cut),0) AS cut, COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM seg').get(); return { ...r, events: sql('SELECT COUNT(*) AS n FROM ev').get().n, records: sql('SELECT COUNT(*) AS n FROM record').get().n }; },
    reset() { tx(() => { for (const t of ['ev', 'seg', 'project', 'record', 'doc', 'wipe', 'pick', 'meta']) db.exec(`DELETE FROM ${t}`); }); db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;'); },
    close: () => db.close()
  };
}
module.exports = { openCache };
