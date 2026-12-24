'use strict';
// 팀 보관함이 자료를 잃거나 두 번 적지 않는지: 겹쳐 쓰기, 꺼짐, 사라진 파일, 끊긴 줄, 서로 합치기, 확인했다는 말.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { makeTeam } = require('./helpers/ledger');
const { readLines } = require('../app/main/ledger/log');
const { expired } = require('../app/main/ledger/keep');

async function pair(t, options) {
  const team = makeTeam(t, options);
  const a = team.person('ua', { alias: '설계 담당' });
  const b = team.person('ub', { alias: '측정 담당' });
  const p = await a.ledger.addProject({ name: '고객A 샘플', customer: '고객A' });
  await b.ledger.sync();
  const fileOf = (id) => team.files().find((f) => path.basename(path.dirname(f)) === id);
  return { ...team, a, b, project: p.id, fileOf };
}
const times = (text, word) => text.split(word).length - 1;
// 파일을 처음부터 읽어 깨지거나 빠지거나 두 번 적힌 줄이 없는지 본다.
function whole(file) {
  const r = readLines(fs.readFileSync(file), { name: `${path.basename(path.dirname(file))}/${path.basename(file)}` });
  assert.deepEqual([r.broken, r.cut, r.events.length], [0, 0, new Set(r.events.map((e) => e.id)).size]);
}

test('관리자의 뒷정리와 겹쳐 방금 적은 줄이 덮여도, 쓴 사람의 PC가 다시 보낸다', async (t) => {
  const { a, b, project, fileOf } = await pair(t);
  const old = fs.readFileSync(fileOf('ua')); // 관리자가 바꾸기 직전에 읽어 둔 내용
  assert.equal((await a.ledger.addRecord({ project, title: '덮인 줄' })).verified, true);
  fs.writeFileSync(fileOf('ua'), old);
  await a.ledger.sync();
  assert.equal(times(fs.readFileSync(fileOf('ua'), 'utf8'), '덮인 줄'), 1);
  whole(fileOf('ua'));
  await b.ledger.sync();
  assert.equal(b.ledger.open(project).records[0].title, '덮인 줄');
});

test('글을 새 규칙으로 다시 쓰다가 꺼져도 기록을 잃지 않고 다음에 마저 한다', async (t) => {
  const team = makeTeam(t);
  const policy = {};
  const a = team.person('ua', { policy });
  const { id } = await a.ledger.addProject({ name: '고객A 샘플' });
  const r = await a.ledger.addRecord({ project: id, text: 'PJT-AB12 두께 확정' });
  policy.redactPatterns = [{ type: '과제코드', pattern: 'PJT-[A-Z0-9]{4,}' }];
  a.cache.setMeta('guard', 0);
  team.clock.days(1);
  const add = a.cache.add;
  a.cache.add = () => { throw new Error('여기서 꺼짐'); };
  await assert.rejects(a.ledger.sync(), /꺼짐/);
  assert.match(a.ledger.record(r.id).text, /두께 확정/);
  await assert.rejects(a.ledger.rewriteRecord(r.id, { text: '고쳐 쓴 글' }), /꺼짐/);
  assert.match(a.ledger.record(r.id).text, /두께 확정/);
  a.cache.add = add;
  await a.ledger.sync();
  assert.equal(a.ledger.record(r.id).text, '[과제코드] 두께 확정');
  assert.ok(!team.raw().includes('PJT-AB12') && team.raw().includes('두께 확정'));
});

test('많은 기록을 새 규칙으로 나눠서 다시 보는 사이에 규칙이나 글이 또 바뀌어도, 마지막 규칙으로 모두 가린다', async (t) => {
  const team = makeTeam(t);
  const policy = {};
  const a = team.person('ua', { policy });
  const { id } = await a.ledger.addProject({ name: '고객A 샘플' });
  await a.ledger.addRecords(Array.from({ length: 40 }, (_, i) => ({ project: id, title: `측정 ${i}`, text: i % 20 ? `두께 ${i}` : `PJT-AB${10 + i} 두께 ${i}` })));
  a.cache.setMeta('guard', 0);
  team.clock.days(1);
  // 앞쪽을 이미 깨끗하다고 본 뒤에 규칙이 늘어난다
  let asked = 0;
  Object.defineProperty(policy, 'redactPatterns', { get: () => ((asked += 1) > 60 ? [{ type: '과제코드', pattern: 'PJT-[A-Z0-9]{4,}' }] : []) });
  await a.ledger.sync();
  assert.ok(asked > 60);
  assert.doesNotMatch(team.raw(), /PJT-AB/);
  const texts = a.ledger.open(id, { limit: 100 }).records.map((r) => r.text);
  assert.equal(texts.length, 40);
  assert.equal(texts.filter((x) => x.startsWith('[과제코드] 두께')).length, 2);
});

test('두 사람이 같은 때에 서로 반대로 합쳐도 과제가 사라지지 않고 모두 같은 하나를 본다', async (t) => {
  const { a, b, project } = await pair(t);
  const other = await a.ledger.addProject({ name: 'A사 시제품' });
  await a.ledger.addRecord({ project: other.id, title: '저쪽 기록' });
  await a.ledger.addRecord({ project, title: '이쪽 기록' });
  await b.ledger.sync();
  a.box.offline = true; b.box.offline = true;
  await a.ledger.mergeProject(project, other.id);
  await b.ledger.mergeProject(other.id, project);
  a.box.offline = false; b.box.offline = false;
  for (const p of [a, b, a]) await p.ledger.sync();
  const [x, y] = [a, b].map((p) => p.ledger.projects({ all: true }).map((v) => v.id));
  assert.equal(x.length, 1);
  assert.deepEqual(x, y);
  for (const id of [project, other.id]) assert.deepEqual(b.ledger.open(id).records.map((r) => r.title).sort(), ['이쪽 기록', '저쪽 기록']);
  // 한쪽을 되돌리면 다시 풀린다.
  await b.ledger.mergeProject(x[0], '');
  assert.equal(b.ledger.projects({ all: true }).length, 1);
  await b.ledger.mergeProject(x[0] === project ? other.id : project, '');
  assert.equal(b.ledger.projects({ all: true }).length, 2);
});

test('여러 번 이어 합친 과제도 마지막 과제 하나로 모인다', async (t) => {
  const { a, project } = await pair(t);
  const ids = [project];
  for (let i = 0; i < 13; i += 1) ids.push((await a.ledger.addProject({ name: `이어 합칠 과제 ${String.fromCharCode(65 + i)}` })).id);
  await a.ledger.addRecord({ project, title: '맨 처음 과제의 기록' });
  for (let i = 0; i < 13; i += 1) await a.ledger.mergeProject(ids[i], ids[i + 1]);
  assert.deepEqual(a.ledger.projects({ all: true }).map((p) => [p.id, p.count]), [[ids.at(-1), 1]]);
});

test('저장소에서 내 파일이 사라지면 내 PC에 있는 것으로 다시 만든다', async (t) => {
  const { a, b, project, fileOf, clock } = await pair(t, { start: '2026-12-20T09:00:00' });
  await b.ledger.addRecord({ project, title: '다른 사람의 기록' });
  await a.ledger.addRecord({ project, title: '십이월 기록' });
  const gone = await a.ledger.addRecord({ project, title: '지운 기록' });
  await a.ledger.eraseRecord(gone.id);
  // 지난달에 끊긴 채 적은 것이 남아 있는데 그 파일이 사라진 경우. 이번 달 기록까지 막히면 안 된다.
  a.box.offline = true;
  await a.ledger.addRecord({ project, title: '끊긴 채 적은 기록' });
  clock.days(20);
  fs.rmSync(path.dirname(fileOf('ua')), { recursive: true });
  a.box.offline = false;
  assert.equal((await a.ledger.addRecord({ project, title: '일월 기록' })).verified, true);
  assert.equal(a.ledger.status().waiting, 0);
  const c = b.ledger;
  await c.sync({ full: true });
  assert.deepEqual(c.open(project).records.map((r) => r.title).sort(), ['끊긴 채 적은 기록', '다른 사람의 기록', '십이월 기록', '일월 기록']);
  // 새로 적는 것이 없어도 하루 한 번 전체를 볼 때 알아챈다.
  fs.rmSync(path.dirname(fileOf('ua')), { recursive: true });
  await a.ledger.sync({ full: true });
  whole(fileOf('ua'));
  await c.sync({ full: true });
  assert.equal(c.open(project).total, 4);
});

test('줄바꿈만 못 적고 끊긴 줄은 이어 주기만 하고 두 번 적지 않는다', async (t) => {
  const { a, b, project, fileOf } = await pair(t);
  const real = a.storage.append;
  let once = true;
  a.storage.append = async (name, bytes, at) => { if (!once) return real(name, bytes, at); once = false; await real(name, bytes.subarray(0, -1), at); throw new Error('마지막 한 글자 앞에서 끊김'); };
  assert.equal((await a.ledger.addRecord({ project, title: '한 번만 쌓일 기록' })).waiting, true);
  assert.equal((await a.ledger.addRecord({ project, title: '그다음 기록' })).verified, true);
  assert.equal(times(fs.readFileSync(fileOf('ua'), 'utf8'), '한 번만 쌓일 기록'), 1);
  whole(fileOf('ua'));
  await b.ledger.sync();
  assert.equal(b.ledger.open(project).total, 2);
  assert.equal(b.ledger.status().cut + b.ledger.status().broken, 0);
});

test('아직 못 보낸 것은 같은 값으로 다시 저장해도 확인했다고 말하지 않는다', async (t) => {
  const { a, project } = await pair(t);
  const { id } = await a.ledger.addRecord({ project, title: '처음 제목' });
  a.box.offline = true;
  for (const run of [() => a.ledger.setRecord(id, { title: '고친 제목' }), () => a.ledger.setProject(project, { goal: '새 목표' })]) {
    for (let i = 0; i < 2; i += 1) { const r = await run(); assert.deepEqual([r.ok, r.verified, r.waiting], [true, false, true]); }
  }
  a.box.offline = false;
  const r = await a.ledger.setRecord(id, { title: '고친 제목' });
  assert.deepEqual([r.ok, r.verified, r.same], [true, true, true]);
  assert.equal(a.ledger.status().waiting, 0);
});

test('팀 설정은 저장소에서 다시 읽은 것이 같을 때만 저장했다고 말한다', async (t) => {
  const { a } = await pair(t);
  assert.equal((await a.ledger.setInfo({ name: '우리 팀' })).verified, true);
  const { writeInfo } = a.storage;
  a.storage.writeInfo = async () => ({ ok: true }); // 받았다고만 하고 적지 않는 저장소
  assert.equal((await a.ledger.setInfo({ name: '새 이름' })).ok, false);
  a.storage.writeInfo = async (text) => { await writeInfo(text); a.box.offline = true; };
  assert.equal((await a.ledger.setInfo({ name: '우리 팀' })).ok, false, '적은 뒤 다시 읽지 못하면 확인했다고 하지 않는다');
  assert.equal((await a.ledger.setInfo({ name: '우리 팀' })).ok, false, '끊겨 있으면 옛 설정을 보고 덮어쓰지 않는다');
});

test('저장소를 닫기 전에 뒷정리로 이어지는 일까지 기다린다', async (t) => {
  const { a, b, project, raw, clock } = await pair(t);
  const r = await a.ledger.addRecord({ project, title: '가려야 할 제목' });
  await b.ledger.sync(); await b.ledger.report(r.id); await a.ledger.sync();
  clock.days(15);
  const job = a.ledger.sync();
  await a.ledger.idle();
  assert.equal(a.cache.wipes().length, 0);
  assert.doesNotMatch(raw(), /가려야 할 제목/);
  await job;
});

test('보존 기간은 달력으로 세고, 시계가 느린 PC가 고쳐도 마지막 움직임이 옛날로 돌아가지 않는다', async (t) => {
  const { a, b, project, clock } = await pair(t, { start: '2027-01-01T09:00:00' });
  const other = await a.ledger.addProject({ name: '다른 과제' });
  await a.ledger.setProject(project, { stage: 'done' });
  await b.ledger.sync();
  const last = a.ledger.project(project).updatedAt;
  clock.days(-20);
  await b.ledger.mergeProject(project, other.id);
  await b.ledger.mergeProject(project, '');
  clock.days(20);
  await a.ledger.sync();
  assert.equal(a.ledger.project(project).updatedAt, last);
  const due = () => expired({ cache: a.cache, root: a.ledger.root, now: clock.now, keepMonths: 1 }).projects;
  clock.days(30.9);
  assert.equal(due(), 0, '2월 1일 새벽은 아직 한 달이 아니다');
  clock.days(0.2);
  assert.equal(due(), 1);
  clock.at = new Date('2027-01-31T09:00:00').getTime();
  await a.ledger.setProject(project, { goal: '다시 열었다가 닫음' });
  clock.at = new Date('2027-02-28T08:00:00').getTime();
  assert.equal(due(), 0);
  clock.at = new Date('2027-02-28T10:00:00').getTime();
  assert.equal(due(), 1, '31일이 없는 달은 그 달의 마지막 날로 센다');
});

test('저장소가 연결되지 않았으면 새로 쓰기가 옛 글을 지우지 않는다', async (t) => {
  const { a, project } = await pair(t);
  const { id } = await a.ledger.addRecord({ project, title: '남아야 할 글' });
  const { createLedger } = require('../app/main/ledger/service');
  const alone = createLedger({ cache: a.cache, getStorage: () => null, getConfig: () => a.config, kv: { get: (k, d) => d, set() {} } });
  assert.equal((await alone.rewriteRecord(id, { title: '새 글' })).ok, false);
  assert.equal(a.ledger.record(id).title, '남아야 할 글');
});

test('뒷정리 뒤에 이어서 받은 소식도 빠뜨리지 않고 알린다', async (t) => {
  const { a, b, project, clock } = await pair(t);
  const bad = await a.ledger.addRecord({ project, title: '가려야 할 제목' });
  const good = await a.ledger.addRecord({ project, title: '고마운 기록' });
  await b.ledger.sync(); await b.ledger.report(bad.id); await a.ledger.sync();
  clock.days(15);
  a.letters.length = 0;
  let once = true;
  a.storage.list = ((list) => async (...args) => { const r = await list(...args); if (once) { once = false; await b.ledger.thank(good.id); } return r; })(a.storage.list); // 첫 목록을 받은 직후에 온 소식
  await a.ledger.sync();
  assert.deepEqual(a.letters.map((l) => l.kind), ['thank']);
});

test('합쳐진 쪽 과제가 기간이 지나 먼저 지워지면, 합친 쪽에 남은 글도 보이지 않고 지워진다', async (t) => {
  const { a, b, project, raw, clock, dir } = await pair(t);
  const other = await b.ledger.addProject({ name: '겹친 과제' });
  await b.ledger.addRecord({ project: other.id, title: '겹친 쪽 기록' });
  await b.ledger.mergeProject(other.id, project);
  await a.ledger.sync();
  await a.ledger.setProject(project, { stage: 'done' });
  fs.writeFileSync(`${dir}/ledger/ledger.json`, JSON.stringify({ schema: 1, name: '우리 팀', keepMonths: 6 }));
  clock.days(200);
  await a.ledger.sync();
  const c = b.ledger;
  b.cache.setMeta('keptDay', c.today()); // 오늘 뒷정리는 이미 한 PC
  await c.sync();
  assert.deepEqual(c.projects({ all: true }), []);
  assert.equal(c.open(other.id), null);
  clock.days(1);
  await c.sync();
  assert.doesNotMatch(raw(), /고객A 샘플|겹친/);
});
