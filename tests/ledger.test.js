'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { makeTeam } = require('./helpers/ledger');
const { checkStorage } = require('../app/main/ledger/storage/contract');
const { openStorage } = require('../app/main/ledger/storage');
const { readLines } = require('../app/main/ledger/log');

async function pair(t) {
  const team = makeTeam(t);
  const a = team.person('ua', { alias: '설계 담당' });
  const b = team.person('ub', { alias: '측정 담당' });
  const p = await a.ledger.addProject({ name: '고객A 샘플', customer: '고객A', due: '2027-01-15' });
  assert.equal(p.ok && p.verified, true);
  await b.ledger.sync();
  return { ...team, a, b, project: p.id };
}

test('공유 폴더 저장소가 약속을 모두 지킨다', async (t) => {
  const { dir } = makeTeam(t);
  assert.deepEqual(await checkStorage(() => openStorage({ kind: 'folder', dir })), { ok: true, problems: [], steps: 14 });
});

test('한 사람이 남긴 기록을 다른 사람이 그대로 보고, 저장소에는 글자 줄만 쌓인다', async (t) => {
  const { a, b, project, raw } = await pair(t);
  const r = await a.ledger.addRecord({ project, kind: 'result', title: '1차 측정 완료', text: '모두 기준 안에 들어옴' });
  assert.deepEqual([r.ok, r.verified, r.waiting], [true, true, false]);
  await b.ledger.sync();
  const seen = b.ledger.open(project);
  assert.equal(seen.records[0].title, '1차 측정 완료');
  assert.equal(seen.records[0].by, '설계 담당');
  assert.equal(seen.records[0].mine, false);
  for (const line of raw().trim().split('\n')) assert.equal(typeof JSON.parse(line).set, 'object');
});

test('이름·연락처는 저장소에 가기 전에 빠지고, 사적인 내용은 받지 않는다', async (t) => {
  const { dir } = makeTeam(t);
  const team = makeTeam(t);
  const a = team.person('ua', { name: '홍길동', alias: '홍길동' });
  assert.ok(dir);
  const p = await a.ledger.addProject({ name: '고객A 샘플' });
  const r = await a.ledger.addRecord({ project: p.id, kind: 'ask', title: '김민수 책임에게 회신', text: '연락처 010-1234-5678, minsu@corp.example\n홍길동이 정리함' });
  assert.equal(r.ok, true);
  assert.ok(r.removed >= 3);
  const text = team.raw();
  assert.doesNotMatch(text, /김민수|010-1234|minsu@|홍길동/);
  assert.match(text, /\[작성자\]/);
  assert.match(text, /"by":"팀원 [0-9A-Z]+"/, '실명을 팀 이름으로 적으면 번호로만 보인다');
  const pay = await a.ledger.addRecord({ project: p.id, title: '급여 명세서', text: '월 지급액 3,850,000원' });
  assert.equal(pay.ok, false);
  assert.match(pay.error, /사적인/);
  assert.doesNotMatch(team.raw(), /3,850,000|급여/);
});

test('남의 기록은 끝났다고만 표시할 수 있고, 파일에 직접 끼워 넣은 변경도 무시한다', async (t) => {
  const { a, b, project } = await pair(t);
  const risk = await a.ledger.addRecord({ project, kind: 'risk', title: '장비 점검으로 지연 우려' });
  await b.ledger.sync();
  assert.equal((await b.ledger.setRecord(risk.id, { title: '바꿔치기' })).ok, false);
  assert.equal((await b.ledger.setRecord(risk.id, { status: 'done' })).verified, true);
  // 앱을 거치지 않고 자기 파일에 남의 기록을 고치는 줄을 넣은 경우
  const { newSalt, bodyOf, segmentName } = require('../app/main/ledger/log');
  const set = { title: '몰래 고침', status: 'open' };
  const salt = newSalt();
  const at = '2026-12-24T09:00:00.000Z';
  b.cache.add([{ id: 'forged-1', op: 'record.set', on: risk.id, in: project, at, by: '측정 담당', set, salt, body: bodyOf(salt, set), seg: segmentName('ub', at), author: 'ub' }], 'ub');
  await b.ledger.sync();
  await a.ledger.sync();
  const r = a.ledger.record(risk.id);
  assert.equal(r.title, '장비 점검으로 지연 우려');
  assert.equal(r.status, 'open', '끝남 표시는 누구나 되돌릴 수 있다');
  const h = a.ledger.open(project).history.map((x) => x.text);
  assert.ok(h.includes('상태: 열림 → 끝') && h.includes('상태: 끝 → 열림'));
});

test('지우면 저장소 파일에서 내용이 사라지고, 다른 PC 사본에서도 없어지고, 사슬은 이어진다', async (t) => {
  const { a, b, project, raw, files } = await pair(t);
  const r = await a.ledger.addRecord({ project, title: '잘못 적은 비밀 과제 이야기', text: '지워질 글' });
  await a.ledger.addRecord({ project, title: '남을 기록' });
  await b.ledger.sync();
  assert.ok(b.ledger.record(r.id));
  const e = await a.ledger.eraseRecord(r.id);
  assert.deepEqual([e.ok, e.verified], [true, true]);
  assert.doesNotMatch(raw(), /지워질 글|잘못 적은/);
  await b.ledger.sync();
  assert.equal(b.ledger.record(r.id), null);
  assert.equal(b.ledger.open(project).records.length, 1);
  assert.equal(JSON.stringify(b.cache.eventsOf(r.id)).includes('지워질 글'), false);
  const file = files().find((f) => f.split(/[\\/]/).slice(-2).some((p) => p.includes('ua')));
  const read = readLines(fs.readFileSync(file), { name: 'ua/2026-12.jsonl' });
  assert.deepEqual([read.broken, read.cut], [0, 0]);
});

test('끊겨 있으면 내 PC에 적어 두고, 이어지면 보낸다', async (t) => {
  const { a, b, project } = await pair(t);
  a.box.offline = true;
  const r = await a.ledger.addRecord({ project, title: '비행기 안에서 적은 기록' });
  assert.deepEqual([r.ok, r.verified, r.waiting], [true, false, true]);
  assert.equal(a.ledger.open(project).records.length, 1);
  assert.equal(a.ledger.status().waiting, 1);
  assert.match(a.ledger.status().error, /끊겼어/);
  a.box.offline = false;
  await a.ledger.sync();
  assert.equal(a.ledger.status().waiting, 0);
  await b.ledger.sync();
  assert.equal(b.ledger.open(project).records.length, 1);
});

test('보냈는데 답을 못 받아도 두 번 쌓이지 않는다', async (t) => {
  const { a, project, raw } = await pair(t);
  const real = a.storage.append;
  let once = true;
  a.storage.append = async (...args) => { const r = await real(...args); if (once) { once = false; throw new Error('답을 받기 전에 끊김'); } return r; };
  const r = await a.ledger.addRecord({ project, title: '한 번만 쌓일 기록' });
  assert.equal(r.waiting, true);
  await a.ledger.sync();
  assert.equal(a.ledger.status().waiting, 0);
  assert.equal(raw().split('한 번만 쌓일 기록').length - 1, 1);
});

test('저장소가 옛 백업으로 돌아가면 내 기록을 다시 보낸다', async (t) => {
  const { a, project, files, raw } = await pair(t);
  const file = files().find((f) => f.split(/[\\/]/).slice(-2).some((p) => p.includes('ua')));
  const old = fs.readFileSync(file);
  await a.ledger.addRecord({ project, title: '백업 뒤에 적은 기록' });
  fs.writeFileSync(file, old);
  await a.ledger.sync({ full: true });
  assert.match(raw(), /백업 뒤에 적은 기록/);
});

test('저장소가 옛 백업으로 돌아가도 내가 지운 내용은 다시 지운다', async (t) => {
  const { a, b, project, person, files, raw } = await pair(t);
  const made = await a.ledger.addRecord({ project, kind: 'note', text: '지울 글이야' });
  const [file] = files();
  const old = fs.readFileSync(file);
  assert.equal((await a.ledger.eraseRecord(made.id)).verified, true);
  await b.ledger.sync();
  fs.writeFileSync(file, old);
  await b.ledger.sync();
  assert.equal(b.ledger.search({ query: '지울 글' }).total, 0);
  await a.ledger.sync();
  assert.ok(!raw().includes('지울 글이야'));
  const c = person('uc');
  await c.ledger.sync();
  assert.equal(c.ledger.search({ query: '지울 글' }).total, 0);
});

test('쓰다 끊긴 반쪽 줄이 있어도 앞뒤 기록이 모두 읽힌다', async (t) => {
  const { a, b, project, files } = await pair(t);
  fs.appendFileSync(files().find((f) => f.split(/[\\/]/).slice(-2).some((p) => p.includes('ua'))), '{"v":1,"id":"반쪽');
  await a.ledger.sync({ full: true });
  assert.equal((await a.ledger.addRecord({ project, title: '끊긴 뒤 기록' })).verified, true);
  await b.ledger.sync({ full: true });
  assert.equal(b.ledger.open(project).records[0].title, '끊긴 뒤 기록');
  assert.equal(b.ledger.status().broken, 0, '반쪽 줄은 쓴 사람의 PC가 잘라 낸다');
});

test('앱 밖에서 내용을 고친 줄은 읽지 않고, 더 새 버전이 쓴 줄은 세어 둔다', async (t) => {
  const { a, b, project, files } = await pair(t);
  await a.ledger.addRecord({ project, title: '원래 제목' });
  const file = files().find((f) => f.split(/[\\/]/).slice(-2).some((p) => p.includes('ua')));
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('원래 제목', '바꾼 제목') + '{"v":9,"id":"x"}\n');
  await b.ledger.sync({ full: true });
  assert.equal(b.ledger.open(project).records.length, 0);
  assert.deepEqual([b.ledger.status().broken, b.ledger.status().newer], [1, 1]);
});

test('두 사람이 끊긴 채 같은 과제를 고쳐도 모두 같은 모습이 된다', async (t) => {
  const { a, b, project, clock } = await pair(t);
  a.box.offline = true; b.box.offline = true;
  await a.ledger.setProject(project, { stage: 'hold', goal: '목표 하나' });
  clock.at += 1000;
  await b.ledger.setProject(project, { stage: 'done' });
  a.box.offline = false; b.box.offline = false;
  await a.ledger.sync(); await b.ledger.sync(); await a.ledger.sync();
  const [x, y] = [a, b].map((p) => { const { follow, fresh, ...rest } = p.ledger.projects({ all: true })[0]; return rest; });
  assert.deepEqual(x, y);
  assert.equal(x.goal, '목표 하나');
});

test('겹친 과제를 합치면 기록이 한 곳에 모이고, 되돌릴 수 있다', async (t) => {
  const { a, b, project } = await pair(t);
  assert.match((await b.ledger.addProject({ name: '고객A샘플' })).error, /이미 있어/);
  const other = await b.ledger.addProject({ name: 'A사 시제품' });
  await b.ledger.addRecord({ project: other.id, title: '저쪽 기록' });
  await a.ledger.sync();
  assert.equal((await a.ledger.mergeProject(other.id, project)).ok, true);
  assert.deepEqual(a.ledger.projects().map((p) => p.name), ['고객A 샘플']);
  assert.equal(a.ledger.open(project).records[0].title, '저쪽 기록');
  assert.equal((await a.ledger.mergeProject(project, other.id)).ok, false, '서로 합치는 고리를 만들지 않는다');
  await a.ledger.mergeProject(other.id, '');
  assert.equal(a.ledger.projects().length, 2);
});

test('개인정보 신고는 바로 가려지고 쓴 사람에게 알려지며, 새로 쓰면 예전 글은 저장소에서도 사라진다', async (t) => {
  const { a, b, project, raw } = await pair(t);
  const r = await a.ledger.addRecord({ project, title: '담당은 드문이름 이라고 함', text: '연락 바람' });
  await b.ledger.sync();
  assert.equal((await b.ledger.report(r.id)).verified, true);
  assert.equal(b.ledger.open(project).records.length, 0);
  await a.ledger.sync();
  assert.deepEqual(a.letters.map((l) => l.kind), ['report']);
  const fixed = await a.ledger.rewriteRecord(r.id, { title: '담당 확인됨' });
  assert.equal(fixed.verified, true);
  assert.doesNotMatch(raw(), /드문이름/);
  await b.ledger.sync();
  assert.equal(b.ledger.open(project).records[0].title, '담당 확인됨');
});

test('신고를 14일 동안 두면 내용이 저절로 지워진다', async (t) => {
  const { a, b, project, raw, clock } = await pair(t);
  const r = await a.ledger.addRecord({ project, title: '가려야 할 제목' });
  await b.ledger.sync(); await b.ledger.report(r.id); await a.ledger.sync();
  clock.days(15);
  await a.ledger.sync();
  assert.doesNotMatch(raw(), /가려야 할 제목/);
});

test('보존 기간이 지난 끝난 과제만 내용이 지워진다', async (t) => {
  const { a, b, project, raw, clock, dir } = await pair(t);
  const live = await a.ledger.addProject({ name: '계속하는 과제' });
  await a.ledger.addRecord({ project: live.id, title: '오래된 진행 기록' });
  await a.ledger.addRecord({ project, title: '끝난 과제의 기록' });
  await b.ledger.sync();
  await b.ledger.addRecord({ project, title: '다른 사람의 기록' });
  await a.ledger.setProject(project, { stage: 'done' });
  fs.writeFileSync(`${dir}/ledger/ledger.json`, JSON.stringify({ schema: 1, name: '우리 팀', keepMonths: 6 }));
  clock.days(150);
  await a.ledger.sync(); await b.ledger.sync();
  assert.match(raw(), /끝난 과제의 기록/);
  clock.days(60);
  await a.ledger.sync(); await b.ledger.sync(); await a.ledger.sync({ full: true });
  assert.doesNotMatch(raw(), /끝난 과제의 기록|다른 사람의 기록|고객A 샘플/);
  assert.match(raw(), /오래된 진행 기록/);
  assert.deepEqual(a.ledger.projects({ all: true }).map((p) => p.name), ['계속하는 과제']);
});

test('고마움, 답글, 끝났다는 소식은 쓴 사람에게 한 번만 간다', async (t) => {
  const { a, b, project } = await pair(t);
  const ask = await a.ledger.addRecord({ project, kind: 'ask', title: '측정 조건 알려 주세요' });
  await b.ledger.sync();
  await b.ledger.thank(ask.id);
  assert.equal((await b.ledger.thank(ask.id)).ok, false);
  await b.ledger.addRecord({ project, title: '25도에서 했어요', reply: ask.id });
  await b.ledger.setRecord(ask.id, { status: 'done' });
  await a.ledger.sync();
  assert.deepEqual(a.letters.map((l) => l.kind).sort(), ['done', 'reply', 'thank']);
  await a.ledger.sync({ full: true });
  assert.equal(a.letters.length, 3);
  assert.equal(b.letters.length, 0);
});

test('사본을 지우고 다시 받아도 같은 모습이고, 옛일을 새 소식으로 알리지 않는다', async (t) => {
  const { a, b, project } = await pair(t);
  const ask = await a.ledger.addRecord({ project, kind: 'ask', title: '확인 부탁', tags: ['측정'] });
  await b.ledger.sync(); await b.ledger.thank(ask.id); await a.ledger.sync();
  const before = a.ledger.open(project);
  a.ledger.reset(); a.letters.length = 0;
  await a.ledger.sync();
  assert.deepEqual(a.ledger.open(project).records, before.records);
  assert.deepEqual(a.letters, []);
});

test('찾기: 두 글자, 세 글자, 종류, 기간, 상태', async (t) => {
  const { a, project } = await pair(t);
  await a.ledger.addRecords([
    { project, kind: 'decision', title: '식각 조건 확정', text: '온도 25도로 하기로 함', day: '2026-12-20' },
    { project, kind: 'risk', title: '납기 지연 우려', day: '2026-12-22' },
    { project, kind: 'note', title: '100%_완료 표시', day: '2026-12-23' }]);
  const find = (f) => a.ledger.search(f).items.map((r) => r.title);
  assert.deepEqual(find({ query: '식각' }), ['식각 조건 확정']);
  assert.deepEqual(find({ query: '하기로 온도' }), ['식각 조건 확정']);
  assert.deepEqual(find({ query: '%_' }), ['100%_완료 표시']);
  assert.deepEqual(find({ kinds: ['risk'], status: 'open' }), ['납기 지연 우려']);
  assert.deepEqual(find({ from: '2026-12-21', to: '2026-12-22' }), ['납기 지연 우려']);
  assert.equal(a.ledger.search({ project, limit: 1 }).total, 3);
});
