'use strict';
// 팀 보관함이 지우면 안 되는 것을 지우거나, 지운 것을 되살리거나, 끝나지 않는 일이 없는지 본다.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { makeTeam } = require('./helpers/ledger');
const { readLines } = require('../app/main/ledger/log');
const { expired } = require('../app/main/ledger/keep');
const { openStorage } = require('../app/main/ledger/storage');
const { createLedgerAdmin } = require('../app/main/ledger/admin');

async function pair(t, options) {
  const team = makeTeam(t, options);
  const policy = {};
  const a = team.person('ua', { alias: '설계 담당', policy });
  const b = team.person('ub', { alias: '측정 담당' });
  const p = await a.ledger.addProject({ name: '고객A 샘플', customer: '고객A' });
  await b.ledger.sync();
  const fileOf = (id) => team.files().find((f) => path.basename(path.dirname(f)) === id);
  const keep = (months) => fs.writeFileSync(`${team.dir}/ledger/ledger.json`, JSON.stringify({ schema: 1, name: '우리 팀', managers: ['boss1'], keepMonths: months }));
  const boss = createLedgerAdmin({ storage: openStorage({ kind: 'folder', dir: team.dir }), getConfig: () => ({ user: { id: 'boss1', name: '', nickname: '' }, team: { alias: '관리 담당' }, ledger: {} }), policy: () => ({}), now: team.clock.now });
  return { ...team, a, b, policy, project: p.id, fileOf, keep, boss };
}
const lines = (file) => readLines(fs.readFileSync(file), { name: `${path.basename(path.dirname(file))}/${path.basename(file)}` });

test('만든 사람이 과제 글을 새 규칙으로 다시 쓰는 사이에 맞춰도, 다른 사람의 기록과 합친 과제를 지우지 않는다', async (t) => {
  const { a, b, policy, keep, clock, raw } = await pair(t);
  const { id: project } = await a.ledger.addProject({ name: 'PJT-AB12 평가' });
  await b.ledger.sync();
  const mine = await b.ledger.addProject({ name: '겹친 과제' });
  await b.ledger.addRecord({ project: mine.id, title: '측정 담당의 기록' });
  await b.ledger.addRecord({ project, title: '바로 남긴 기록' });
  await b.ledger.mergeProject(mine.id, project);
  keep(1);
  await a.ledger.sync();
  policy.redactPatterns = [{ type: '과제코드', pattern: 'PJT-[A-Z0-9]{4,}' }];
  a.cache.setMeta('guard', 0);
  clock.days(1);
  // 옛 줄은 지웠는데 새로 쓴 줄은 아직 못 올린 채 끊긴 순간
  const { append } = a.storage;
  a.storage.append = async () => { throw new Error('올리다가 끊김'); };
  await a.ledger.sync();
  for (let i = 0; i < 2; i += 1) { await b.ledger.sync({ full: true }); clock.days(1); }
  assert.match(raw(), /측정 담당의 기록/);
  assert.match(raw(), /바로 남긴 기록/);
  a.storage.append = append;
  await a.ledger.sync(); await b.ledger.sync();
  assert.doesNotMatch(raw(), /PJT-AB12/);
  assert.deepEqual(b.ledger.open(project).records.map((r) => r.title).sort(), ['바로 남긴 기록', '측정 담당의 기록']);
  assert.equal(b.ledger.projects({ all: true }).length, 2);
});

test('관리자가 지운 글은 쓴 사람이 못 본 사이 파일이 사라져도 다시 올라오지 않는다', async (t) => {
  const { a, b, project, fileOf, keep, clock, raw, boss } = await pair(t);
  keep(0);
  const bad = await a.ledger.addRecord({ project, title: '가려야 할 제목' });
  await a.ledger.addRecord({ project, title: '남아야 할 기록' });
  await b.ledger.sync(); await b.ledger.report(bad.id);
  clock.days(15); // a는 이 사이 한 번도 맞추지 못했다
  assert.match((await boss.run('keep', { yes: true })).lines.join('\n'), /지우고 다시 읽어 확인했어/);
  assert.doesNotMatch(raw(), /가려야 할 제목/);
  fs.rmSync(path.dirname(fileOf('ua')), { recursive: true });
  const seen = [];
  const { append } = a.storage;
  a.storage.append = async (name, bytes, at) => { seen.push(bytes.toString()); return append(name, bytes, at); };
  await a.ledger.sync({ full: true });
  assert.doesNotMatch(seen.join(''), /가려야 할 제목/, '잠깐이라도 올리지 않는다');
  assert.match(raw(), /남아야 할 기록/);
  assert.equal(a.ledger.record(bad.id), null);
});

test('신고를 받고 고쳐 쓴 글은 관리자의 뒷정리와 엇갈려도 남는다', async (t) => {
  const { a, b, project, keep, clock, boss } = await pair(t);
  keep(0);
  const r = await a.ledger.addRecord({ project, title: '가려야 할 제목' });
  await b.ledger.sync(); await b.ledger.report(r.id); await a.ledger.sync();
  a.box.offline = true;
  await a.ledger.rewriteRecord(r.id, { title: '고쳐 쓴 제목' });
  clock.days(15);
  await boss.run('keep', { yes: true });
  a.box.offline = false;
  await a.ledger.sync(); await b.ledger.sync();
  assert.equal(b.ledger.record(r.id).title, '고쳐 쓴 제목');
});

test('가려진 최근 기록도 과제의 마지막 움직임으로 친다', async (t) => {
  const { a, b, project, clock } = await pair(t);
  await a.ledger.setProject(project, { stage: 'done' });
  clock.days(60);
  const r = await a.ledger.addRecord({ project, title: '오늘 남긴 기록' });
  await b.ledger.sync(); await b.ledger.report(r.id); await a.ledger.sync();
  assert.equal(expired({ cache: a.cache, root: a.ledger.root, now: clock.now, keepMonths: 1 }).projects, 0);
});

test('보존 기간은 PC의 시간대가 달라도 같은 때에 끝난다', () => {
  const { addMonths } = require('../app/main/ledger/keep');
  const old = process.env.TZ;
  try {
    const ends = ['Asia/Seoul', 'UTC', 'America/New_York'].map((zone) => { process.env.TZ = zone; return addMonths('2026-01-30T16:00:00.000Z', 1).toISOString(); });
    assert.deepEqual(new Set(ends), new Set(['2026-02-28T16:00:00.000Z']));
    assert.equal(addMonths('2026-12-24T01:00:00.000Z', 24).toISOString(), '2028-12-24T01:00:00.000Z');
  } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
});

test('여러 번 부딪힌 끝에 줄바꿈만 빠진 줄을 만나도 두 번 적지 않는다', async (t) => {
  const { a, project, fileOf } = await pair(t);
  const { append, list } = a.storage;
  let bumps = 0;
  let line = null;
  a.storage.append = async (name, bytes, at) => { if (bumps < 3) { bumps += 1; line = bytes; return { ok: false, moved: true, size: at }; } return append(name, bytes, at); };
  a.storage.list = async (o) => { if (bumps === 3 && line) { fs.appendFileSync(fileOf('ua'), line.subarray(0, -1)); line = null; } return list(o); };
  await a.ledger.addRecord({ project, title: '한 번만 쌓일 기록' });
  for (let i = 0; i < 2; i += 1) await a.ledger.sync();
  const r = lines(fileOf('ua'));
  assert.deepEqual([r.cut, r.broken, r.events.length], [0, 0, 2]);
  assert.equal(a.ledger.status().waiting, 0);
});

test('새로 적는 것이 없어도 줄바꿈만 빠진 끝 줄을 이어서 읽는다', async (t) => {
  const { a, project, fileOf, person } = await pair(t);
  await a.ledger.addRecord({ project, title: '끝 줄' });
  const file = fileOf('ua');
  fs.writeFileSync(file, fs.readFileSync(file).subarray(0, -1));
  const again = person('ua'); // 같은 사람이 사본을 새로 받는 경우
  await again.ledger.sync();
  assert.equal(again.ledger.open(project).records[0].title, '끝 줄');
  assert.equal(lines(file).events.length, 2);
});

test('하나뿐이던 파일이 사라져도 팀 설정이 남아 있으면 같은 저장소로 보고 다시 만든다', async (t) => {
  const { a, project, fileOf, keep, raw, dir } = await pair(t);
  await a.ledger.addRecord({ project, title: '혼자 남긴 기록' });
  keep(0);
  fs.rmSync(path.dirname(fileOf('ua')), { recursive: true });
  await a.ledger.sync({ full: true });
  assert.match(raw(), /혼자 남긴 기록/);
  // 설정까지 통째로 없으면 저장소를 잘못 고른 것일 수 있어 그대로 둔다.
  fs.rmSync(path.join(dir, 'ledger'), { recursive: true });
  await a.ledger.sync({ full: true });
  assert.equal(raw(), '');
  assert.equal(a.ledger.open(project).total, 1);
});

test('보내는 사이에 계속 적어도 한 번의 맞추기는 끝난다', async (t) => {
  const { a, project } = await pair(t);
  const { append } = a.storage;
  let more = 0;
  a.storage.append = async (...args) => { if (more < 50) { more += 1; a.ledger.addRecord({ project, title: `이어 적기 ${more}` }); } return append(...args); };
  a.ledger.addRecord({ project, title: '처음' });
  const r = await a.ledger.sync();
  assert.equal(r.ok, true);
  assert.ok(more < 10, `한 번에 ${more}건까지 따라가면 안 된다`);
  await a.ledger.idle();
  assert.equal(a.ledger.status().waiting, 0);
  assert.equal(a.ledger.open(project).total, 51);
});

test('팀 설정을 저장하는 중이면 저장소를 닫지 않고 기다린다', async (t) => {
  const { a } = await pair(t);
  const { writeInfo } = a.storage;
  let saved = false;
  a.storage.writeInfo = async (text) => { await new Promise((r) => { setTimeout(r, 60); }); await writeInfo(text); saved = true; };
  const job = a.ledger.setInfo({ name: '우리 팀' });
  await new Promise((r) => { setTimeout(r, 30); });
  await a.ledger.idle();
  assert.equal(saved, true);
  assert.equal((await job).verified, true);
});

test('관리자 목록을 바꾸다 실패하면 바꾸기 전으로 돌아가고, 다음에 다시 바꾼다', async (t) => {
  const { a, b, project, dir } = await pair(t);
  const r = await a.ledger.addRecord({ project, title: '지울 기록' });
  await b.ledger.sync();
  const team = (managers) => fs.writeFileSync(`${dir}/ledger/ledger.json`, JSON.stringify({ schema: 1, name: '', managers, keepMonths: 0 }));
  team(['ub']);
  await b.ledger.sync();
  assert.equal((await b.ledger.eraseRecord(r.id)).ok, true);
  team([]);
  await a.ledger.sync();
  assert.equal(a.ledger.record(r.id).title, '지울 기록', '관리자가 아닌 사람의 지우기는 듣지 않는다');
  team(['ub']);
  // 관리자를 바꾼 뒤 기록을 다시 펼치다가 한 번 실패한다.
  const { DatabaseSync } = require('node:sqlite');
  const { prepare } = DatabaseSync.prototype;
  let fail = true;
  DatabaseSync.prototype.prepare = function patched(sql) {
    const s = prepare.call(this, sql);
    if (!fail || !/SELECT DISTINCT target FROM ev$/.test(sql)) return s;
    return { all: () => { if (fail) { fail = false; throw new Error('디스크가 가득 참'); } return s.all(); } };
  };
  t.after(() => { DatabaseSync.prototype.prepare = prepare; });
  assert.equal((await a.ledger.sync()).ok, false);
  assert.equal(a.ledger.record(r.id).title, '지울 기록');
  assert.equal((await a.ledger.sync()).ok, true);
  assert.equal(a.ledger.record(r.id), null, '다음에는 관리자의 지우기가 반영된다');
});

test('팀 설정이 깨져 있으면 처음 보는 PC가 관리자가 될 수 없고, 관리자가 저장하면 고쳐진다', async (t) => {
  const { a, dir, person } = await pair(t);
  assert.equal((await a.ledger.setInfo({ name: '우리 팀', keepMonths: 24 })).verified, true);
  fs.writeFileSync(`${dir}/ledger/ledger.json`, '{"schema":1,"name":"우리');
  const c = person('uc');
  await c.ledger.sync();
  assert.match((await c.ledger.setInfo({ name: '내 팀' })).error, /깨져/);
  const fixed = await a.ledger.setInfo({ name: '우리 팀 둘' });
  assert.deepEqual([fixed.verified, fixed.info.keepMonths, fixed.info.managers], [true, 24, ['ua']]);
});

test('규칙이 새로워져도 치워 둔 과제나 아직 못 받은 과제에 남긴 기록은 지우지 않는다', async (t) => {
  const { a, b, project, clock, raw } = await pair(t);
  const other = await a.ledger.addProject({ name: '치워 둘 과제' });
  await b.ledger.sync();
  const one = await b.ledger.addRecord({ project: other.id, title: '치운 과제의 기록' });
  const two = await b.ledger.addRecord({ project, title: '못 받은 과제의 기록' });
  await a.ledger.hideProject(other.id);
  await b.ledger.sync();
  b.cache.dropSegment('ua/2026-12.jsonl'); // 과제를 만든 사람의 파일을 아직 못 받은 상태
  b.cache.setMeta('guard', 0);
  clock.days(1);
  const { list } = b.storage;
  b.storage.list = async (o) => (await list(o)).filter((f) => !f.name.startsWith('ua/'));
  await b.ledger.sync();
  b.storage.list = list;
  await b.ledger.sync({ full: true });
  assert.match(raw(), /치운 과제의 기록/);
  assert.match(raw(), /못 받은 과제의 기록/);
  assert.ok(b.ledger.record(one.id) && b.ledger.record(two.id));
});

test('이미 고쳐 쓴 글에는 옛 글을 보고 한 신고가 걸리지 않고, 새 글도 다시 신고할 수 있다', async (t) => {
  const { a, b, project, clock } = await pair(t);
  const r = await a.ledger.addRecord({ project, title: '가려야 할 제목' });
  await b.ledger.sync();
  b.box.offline = true;
  await a.ledger.rewriteRecord(r.id, { title: '고쳐 쓴 제목' });
  await b.ledger.report(r.id); // 끊긴 채 옛 글을 보고 신고한다
  b.box.offline = false;
  for (const p of [b, a, b]) await p.ledger.sync();
  for (const p of [a, b]) assert.deepEqual([p.ledger.record(r.id).title, p.ledger.record(r.id).hidden], ['고쳐 쓴 제목', '']);
  assert.equal((await b.ledger.report(r.id)).verified, true);
  await a.ledger.sync();
  assert.equal(a.ledger.record(r.id).hidden, 'privacy');
  clock.days(15);
  await a.ledger.sync();
  assert.equal(a.ledger.record(r.id), null);
});

test('관리자가 직접 지웠거나 보존 기간이 지난 글도, 파일이 사라진 뒤에 잠깐이라도 다시 올리지 않는다', async (t) => {
  const { a, b, project, fileOf, keep, clock, raw, boss } = await pair(t);
  keep(6);
  const seen = [];
  const { append } = a.storage;
  a.storage.append = async (name, bytes, at) => { seen.push(bytes.toString()); return append(name, bytes, at); };
  const gone = await a.ledger.addRecord({ project, title: '관리자가 지울 글' });
  const old = await a.ledger.addProject({ name: '오래전에 끝난 과제' });
  await a.ledger.addRecord({ project: old.id, title: '오래된 과제의 글' });
  await a.ledger.setProject(old.id, { stage: 'done' });
  const lead = b.ledger; // 관리자의 앱
  fs.writeFileSync(path.join(path.dirname(path.dirname(path.dirname(fileOf('ua')))), 'ledger.json'), JSON.stringify({ schema: 1, name: '우리 팀', managers: ['boss1', 'ub'], keepMonths: 6 }));
  await lead.sync();
  assert.equal((await lead.eraseRecord(gone.id)).ok, true);
  a.box.offline = true;
  clock.days(200);
  await a.ledger.addRecord({ project, title: '끊긴 동안 새로 적은 글' });
  assert.equal((await boss.run('keep', { yes: true })).ok, true);
  assert.doesNotMatch(raw(), /관리자가 지울 글|오래전에 끝난|오래된 과제의 글/);
  fs.rmSync(path.dirname(fileOf('ua')), { recursive: true });
  a.cache.setMeta('keptDay', a.ledger.today()); // 하루 한 번 하는 정리는 이미 한 날
  seen.length = 0;
  a.box.offline = false;
  await a.ledger.sync({ full: true });
  assert.match(seen.join(''), /끊긴 동안 새로 적은 글/);
  assert.doesNotMatch(seen.join('') + raw(), /관리자가 지울 글|오래전에 끝난|오래된 과제의 글/);
});

test('예전 모양의 사본은 새로 만들어 저장소에서 다시 받는다', (t) => {
  const { openCache } = require('../app/main/ledger/cache');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cemong-old-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE ev (id TEXT PRIMARY KEY, seg TEXT NOT NULL); PRAGMA user_version=1;');
  db.close();
  const cache = openCache(file);
  assert.deepEqual([cache.waiting(), cache.ended('ua')], [[], []]);
  cache.close();
});

test('관리자가 지우는 것과 쓴 사람이 고쳐 쓰는 것이 겹치면 언제나 지워진다', async (t) => {
  const { a, b, project, dir, raw } = await pair(t);
  fs.writeFileSync(`${dir}/ledger/ledger.json`, JSON.stringify({ schema: 1, name: '', managers: ['ub'], keepMonths: 0 }));
  for (const late of ['고친 뒤 지움', '지운 뒤 고침']) {
    const r = await a.ledger.addRecord({ project, title: '옛 제목' });
    await b.ledger.sync();
    a.box.offline = true; b.box.offline = true;
    if (late === '지운 뒤 고침') for (let i = 0; i < 3; i += 1) await a.ledger.setProject(project, { goal: `시계를 앞세움 ${i}` });
    await a.ledger.rewriteRecord(r.id, { title: '고쳐 쓴 제목' });
    await b.ledger.eraseRecord(r.id);
    a.box.offline = false; b.box.offline = false;
    for (const p of [a, b, a, b]) await p.ledger.sync();
    for (const p of [a, b]) assert.equal(p.ledger.record(r.id), null, late);
    assert.doesNotMatch(raw(), /고쳐 쓴 제목|옛 제목/, late);
  }
});
