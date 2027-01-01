'use strict';
/* 조직장과 관리자가 하는 일(docs/ORG.md 5, 6절): 가입 요청의 차례, 초대 코드, 관리자 정하기와 넘기기, 후임 추천, 키, 백업과 되살리기.
   사내 Flask 서버와 여러 PC를 함께 켠다. 파이썬과 Flask가 있는 곳에서만 돈다(tests/helpers/flask.js). 서버 없이 되는 것은 tests/lead-app.test.js에 있다. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PYTHON, HOME, ENV, python, startFlask, scene } = require('./helpers/flask');
const { flask, open, unitOf } = require('./helpers/org-server');

const json = (s, name) => JSON.parse(fs.readFileSync(path.join(s.data, name), 'utf8'));
const write = (s, name, v) => fs.writeFileSync(path.join(s.data, name), JSON.stringify(v));
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const syncAll = async (...pcs) => { for (const p of pcs) await p.sync(); };
const PARTS = '로그인,그룹,파트,역할\nga1,1그룹,A파트,담당자\nga9,1그룹,A파트,파트장\ng19,1그룹,,그룹장\ngb1,1그룹,B파트,담당자\ngc1,2그룹,C파트,담당자\n';

flask('가입 요청은 팀, 그룹, 파트 어디에나 하고, 가까운 조직장에게 먼저 간 뒤 이틀이 지나면 위로 간다', async (t) => {
  const s = await open(t, { people: PARTS });
  const [fresh, a9, g1, c1, hq] = [s.pc('new1', 'u0f1'), ...['ga9', 'g19', 'gc1', 'hq'].map((n) => s.pc(n))];
  await syncAll(a9, g1, c1, hq, fresh);
  assert.deepEqual(fresh.org.view().heads[unitOf(fresh, 'A파트')], ['ga9 담당'], '누구에게 가는지 미리 보인다');
  const waits = async () => { await syncAll(a9, g1, c1, hq); return [a9, g1, c1, hq].map((p) => p.org.view().waiting); };
  const askTo = async (unit, role = 'member') => { assert.equal((await fresh.org.ask({ unit: unitOf(fresh, unit), role })).ok, true); };
  await askTo('A파트');
  assert.deepEqual([await waits(), fresh.org.view().asks[0].toName], [[1, 0, 0, 0], '1그룹 A파트']);
  await askTo('B파트'); // 파트장이 없는 파트는 그룹장에게. 같은 사람의 앞 신청은 그대로 두어도 된다
  assert.equal((await waits())[1], 1);
  await askTo('C파트'); // 그 위에 아무 장도 없으면 관리자에게
  assert.deepEqual((await waits()).slice(2), [0, 1]);
  await askTo('1그룹'); await askTo('공정팀');
  assert.ok((await waits())[1] >= 1);
  const items = (await hq.org.asks()).items;
  assert.equal(Object.keys(json(s, 'org.json').asks).length, 5);
  assert.match((await fresh.org.ask({ unit: unitOf(fresh, '2그룹'), role: 'member' })).error, /거두고 다시/, '앞의 신청을 말없이 밀어내지 않는다');
  assert.ok(items.some((x) => x.name === '공정팀 담당자' && x.due) && items.some((x) => !x.due), '관리자는 모두 보지만 남이 먼저 볼 것은 표시가 다르다');
  // 이틀이 지나면 위의 장과 관리자에게도 알린다
  const org = json(s, 'org.json');
  for (const a of Object.values(org.asks)) a.at = day(2);
  await s.stop(); write(s, 'org.json', org); await s.start();
  const after = await waits();
  assert.ok(after[1] === 3 && after[3] === Object.keys(org.asks).length, JSON.stringify(after));
  // 그룹 아래의 아무나 답하면 자리가 생기고, 그룹 담당자는 그룹에 연 것만 본다
  await syncAll(g1);
  const ask = (await g1.org.asks()).items.find((x) => x.name === '1그룹 담당자');
  assert.equal((await g1.org.answer(ask.id, true)).ok, true);
  await fresh.sync();
  assert.ok(fresh.org.view().seats.some((x) => x.name === '1그룹 담당자'));
});

flask('초대 코드를 넣으면 기다리지 않고 들어온다. 담당자 자리만 되고, 기한과 몫이 있고, 만든 사람이 내려오면 함께 죽는다', async (t) => {
  const s = await open(t, { people: PARTS });
  const [a9, a1, c1, hq] = ['ga9', 'ga1', 'gc1', 'hq'].map((n) => s.pc(n));
  const [n1, n2, n3] = ['new1', 'new2', 'new3'].map((n, i) => s.pc(n, `u0f${i}`));
  await syncAll(a9, a1, c1, hq, n1, n2, n3);
  const A = unitOf(a9, 'A파트');
  await a1.make('알파 수율');
  assert.equal((await a1.org.lead.code({ unit: A })).ok, false, '담당자는 초대하지 못한다');
  assert.equal((await a9.org.lead.code({ unit: unitOf(a9, 'B파트') })).ok, false, '옆 파트로는 초대하지 못한다');
  const made = await a9.org.lead.code({ unit: A, many: 2, days: 3 });
  assert.equal(made.ok, true, made.error);
  assert.match(made.code, /^CE-[2-9A-Z]{5}-[2-9A-Z]{5}$/);
  assert.match(made.text, /CE몽 초대장\] 1그룹 A파트[\s\S]*대화창에[\s\S]*2명까지/);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'org.json'), 'utf8'), new RegExp(made.code.slice(3, 8)), '서버에는 코드의 원문을 두지 않는다');
  const [mine] = (await a9.org.lead.codes()).items;
  assert.deepEqual([mine.code, mine.left, mine.name, mine.me], [made.code, 2, '1그룹 A파트', true]);
  const [theirs] = (await hq.org.lead.codes()).items;
  assert.deepEqual([theirs.code, theirs.id], [undefined, mine.id], '관리자도 원문은 못 본다. 지울 수는 있다');
  assert.deepEqual((await c1.org.lead.codes()).items, []);

  assert.deepEqual(await n1.org.lead.peek(made.code.toLowerCase().replaceAll('-', ' ')), { ok: true, admin: false, here: false, seated: false, name: '1그룹 A파트' });
  await n1.org.ask({ unit: A, role: 'member' });
  assert.deepEqual(await n1.org.lead.join({ code: made.code }), { ok: true, admin: false, name: '1그룹 A파트' });
  assert.deepEqual(await n1.sees(), ['알파 수율']);
  assert.equal(n1.org.view().asks.length, 0, '같은 곳에 한 신청은 함께 끝난다');
  assert.equal(n1.said.length, 0, '내가 방금 한 일은 알리지 않는다');
  assert.equal((await n1.org.lead.join({ code: made.code })).ok, true);
  assert.equal((await a9.org.lead.codes()).items[0].left, 1, '이미 들어온 사람은 몫을 쓰지 않는다');
  await a9.sync();
  assert.deepEqual(a9.said.slice(-1), ['new1 담당님이 초대 코드로 1그룹 A파트에 들어왔어.']);
  await a9.sync(); assert.equal(a9.said.length, 1, '한 번만 알린다');
  // 겸임하면 지금 자리도 남는다
  assert.equal((await c1.org.lead.peek(made.code)).seated, true);
  assert.equal((await c1.org.lead.join({ code: made.code, also: true })).ok, true);
  assert.deepEqual(c1.org.view().seats.map((x) => x.name), ['2그룹 C파트 담당자', '1그룹 A파트 담당자']);
  assert.match((await n2.org.lead.join({ code: made.code })).error, /없거나 기한이 지났어/, '몫이 다 찼다');
  // 기한이 지난 코드, 지운 코드, 만든 사람이 내려온 코드
  const [late, gone, orphan] = [await a9.org.lead.code({ unit: A }), await a9.org.lead.code({ unit: A }), await a9.org.lead.code({ unit: A })];
  assert.equal((await hq.org.lead.uncode(gone.id)).ok, true);
  const org = json(s, 'org.json');
  org.codes[Object.keys(org.codes).find((k) => k.startsWith(late.id))].until = day(1);
  await s.stop(); write(s, 'org.json', org); await s.start();
  for (const c of [late, gone]) assert.equal((await n2.org.lead.peek(c.code)).ok, false);
  assert.equal((await n2.org.lead.peek(orphan.code)).ok, true);
  const seat = (await hq.org.people()).items.find((x) => x.alias === 'ga9 담당');
  assert.equal((await hq.org.remove(seat.id)).ok, true);
  assert.equal((await n2.org.lead.peek(orphan.code)).ok, false);
  // 마구 넣어 볼 수 없다
  let slow = 0;
  for (let i = 0; i < 24; i += 1) if (/너무 많이/.test((await n3.org.lead.peek('CE-22222-22222')).error)) slow += 1;
  assert.ok(slow >= 4, String(slow));
});

flask('관리자는 앱에서 정하고 내려놓는다. 마지막 한 명은 못 내려놓고, 팀 설정의 관리자 번호도 함께 바뀐다', async (t) => {
  const s = await open(t, { people: PARTS });
  const [hq, a9, a1] = ['hq', 'ga9', 'ga1'].map((n) => s.pc(n));
  await syncAll(a1, a9, hq);
  await a1.make('알파 수율'); await (async () => hq.sync())();
  assert.equal((await a9.org.lead.admins()).ok, false);
  assert.match((await a9.org.lead.state()).error, /관리자만/);
  const seatOf = async (who) => (await hq.org.people()).items.find((x) => x.alias === `${who} 담당`);
  assert.match((await hq.org.lead.unadmin((await hq.org.lead.admins()).items[0].id)).error, /한 명뿐/);
  assert.equal((await a9.org.lead.admin({ id: (await seatOf('ga9')).id })).ok, false);
  assert.equal((await hq.org.lead.admin({ id: (await seatOf('ga9')).id })).ok, true);
  await a9.sync();
  assert.deepEqual([a9.org.view().boss, a9.said.at(-1)], [true, '이제 관리자야! 팀 보관함에 "관리" 탭이 생겼어.']);
  assert.deepEqual((await a9.org.lead.admins()).items.map((x) => [x.alias, x.from, x.me]), [['hq 담당', 'config', false], ['ga9 담당', 'app', true]]);
  assert.equal((await seatOf('ga9')).boss, true);
  const info = JSON.parse((await s.raw('hq', 'GET', '/info')).text);
  assert.ok(info.managers.includes('u-ga9'));
  // 설정 파일에 적힌 사람도 내려놓을 수 있고, 서버를 다시 켜도 그대로다
  const first = (await a9.org.lead.admins()).items.find((x) => x.from === 'config');
  assert.equal((await a9.org.lead.unadmin(first.id)).ok, true);
  await s.stop(); await s.start();
  await syncAll(hq, a9);
  assert.deepEqual([hq.org.view().boss, a9.org.view().boss], [false, true]);
  assert.deepEqual(await hq.sees(), []);
  const now = JSON.parse((await s.raw('ga9', 'GET', '/info')).text);
  assert.ok(!now.managers.includes('u-hq') && now.managers.includes('u-ga9'), JSON.stringify(now));
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'admins.json'), 'utf8'), /"hq"|"ga9"/, '로그인 이름은 적지 않는다');
  // 아직 자리가 없는 사람도 사람 번호로 정한다. 서버에 한 번도 안 온 사람은 안 된다
  const lone = s.pc('new1', 'u0f1'); await lone.sync(); await lone.make('내 메모장');
  assert.equal((await a9.org.lead.admin({ id: 'u0f1', name: '새 담당' })).ok, true);
  assert.match((await a9.org.lead.admin({ id: 'u-nobody', name: '아무개' })).error, /한 번 이어진 사람만/);
  const log = (await a9.org.lead.log()).items;
  assert.deepEqual(log.slice(0, 3).map((x) => [x.did, x.by, x.who]), [['관리자로 정했어', 'ga9 담당', '새 담당'], ['관리자에서 내려왔어', 'ga9 담당', 'hq 담당'], ['관리자로 정했어', 'hq 담당', 'ga9 담당']]);
});

flask('아무 관리자도 없어도 서버에서 만든 코드 한 번으로 다시 시작한다', async (t) => {
  const s = await open(t, { people: PARTS, raw: { managers: [] }, on: false });
  await s.stop();
  const no = spawnSync(PYTHON, [path.join(HOME, 'serve.py'), `--config=${s.file}`, 'org', 'on', '공정팀'], { env: ENV, encoding: 'utf8' });
  assert.notEqual(no.status, 0);
  assert.match(no.stderr + no.stdout, /admin code/);
  const code = /CE-\S+/.exec(python(s.file, 'admin', 'code'))[0];
  await s.start();
  const [a1, a9] = [s.pc('ga1'), s.pc('ga9')];
  await syncAll(a1, a9);
  assert.deepEqual(await a1.org.lead.peek(code), { ok: true, admin: true, here: false, seated: false, name: '' });
  assert.deepEqual(await a1.org.lead.join({ code }), { ok: true, admin: true, name: '' });
  assert.equal(a1.org.view().boss, true);
  assert.equal((await a9.org.lead.join({ code })).ok, false, '한 번만 쓸 수 있다');
  assert.match(python(s.file, 'admin', 'list'), /ga1 담당/);
  assert.equal((await a1.org.lead.state()).items.find((x) => x.id === 'admins').how, 'bad');
  await s.turnOn(); await a1.sync();
  assert.equal(a1.org.view().on, true);
});

flask('후임에게 한 번에 넘긴다. 조직장은 후임을 추천만 하고, 정하는 것은 관리자다', async (t) => {
  const s = await open(t, { people: PARTS });
  const [hq, g1, a9, a1, b1] = ['hq', 'g19', 'ga9', 'ga1', 'gb1'].map((n) => s.pc(n));
  await syncAll(hq, g1, a9, a1, b1);
  await a1.make('알파 수율'); await b1.make('베타 일정');
  const A = unitOf(hq, 'A파트');
  const seatOf = async (pc, who) => (await pc.org.people()).items.find((x) => x.alias === `${who} 담당`);
  // 추천
  const next = await seatOf(a9, 'ga1');
  assert.equal((await a9.org.lead.next({ id: next.id, unit: A, word: '잘 아는 분이에요' })).ok, true);
  assert.equal((await a9.org.lead.next({ id: next.id, unit: unitOf(a9, '1그룹') })).ok, false, '내가 맡지 않은 조직의 장은 추천하지 못한다');
  await syncAll(hq, g1);
  assert.deepEqual([hq.org.view().waiting, g1.org.view().waiting], [1, 0]);
  const [ask] = (await hq.org.asks()).items;
  assert.deepEqual([ask.alias, ask.by, ask.name], ['ga1 담당', 'ga9 담당', '1그룹 A파트 파트장']);
  assert.equal((await hq.org.answer(ask.id, true)).ok, true);
  await a1.sync();
  assert.deepEqual(a1.org.view().seats.map((x) => x.name), ['1그룹 A파트 파트장']);
  // 자리 옮기기: 조직장은 자기 아래의 담당자만, 아래 조직으로만
  const b = await seatOf(g1, 'gb1');
  assert.equal((await g1.org.lead.place({ id: b.id, unit: unitOf(g1, 'C파트'), role: 'member' })).ok, false);
  assert.equal((await g1.org.lead.place({ id: b.id, unit: A, role: 'lead' })).ok, false);
  assert.equal((await g1.org.lead.place({ id: b.id, unit: A, role: 'member' })).ok, true);
  await b1.sync();
  assert.deepEqual([b1.org.view().seats.map((x) => x.name), b1.said.at(-1)], [['1그룹 A파트 담당자'], '내 자리가 정해졌어. 이제 1그룹 A파트 담당자야.']);
  // 넘기기: 관리자이면서 그룹장인 사람이 한 번에
  const g = await seatOf(hq, 'g19');
  assert.equal((await hq.org.lead.admin({ id: g.id })).ok, true);
  await g1.sync();
  const heir = await seatOf(g1, 'ga1');
  assert.equal((await g1.org.lead.handover({ id: heir.id, leave: true })).ok, true);
  await syncAll(a1, g1);
  assert.deepEqual([a1.org.view().boss, a1.org.view().seats.map((x) => x.name).sort()], [true, ['1그룹 A파트 파트장', '1그룹 그룹장']]);
  assert.deepEqual([g1.org.view().boss, g1.org.view().seats], [false, []]);
  assert.equal((await g1.org.lead.handover({ id: heir.id })).ok, false);
  assert.match((await a1.org.lead.handover({ id: (await seatOf(a1, 'ga1')).id })).error, /찾지 못했어/, '나에게는 못 넘긴다');
});

flask('관리자의 자리는 기다리지 않고 바로 생긴다. 내 자리는 내가 내려놓는다', async (t) => {
  const s = await open(t, { people: PARTS });
  const hq = s.pc('hq'); await hq.sync();
  assert.equal((await hq.org.ask({ unit: unitOf(hq, '1그룹'), role: 'lead' })).ok, true);
  assert.deepEqual([hq.org.view().seats.map((x) => x.name), hq.org.view().asks], [['1그룹 그룹장'], []]);
  assert.equal((await hq.org.remove(hq.org.view().seats[0].id)).ok, true);
  assert.deepEqual([hq.org.view().seats, hq.said], [[], []]);
});

flask('키로 들어오는 서버에서는 관리자가 키와 자리를 함께 준다. 키를 없애면 자리와 관리자도 거둔다', async (t) => {
  const at = scene(t);
  const s = await startFlask({ auth: { type: 'token' } }, at.dir);
  at.onStop(() => s.close());
  const boss = s.tokens.add('첫 담당');
  const ask = async (token, what, more = {}) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/v1/org`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ do: what, id: '', name: '', text: '', ...more, ...(more.text ? { text: JSON.stringify(more.text) } : {}) }) }); return { status: r.status, ...(await r.json()) }; };
  const code = /CE-\S+/.exec(python(s.file, 'admin', 'code'))[0];
  assert.equal((await ask(boss.token, 'join', { text: { code, alias: '첫 담당' } })).admin, true);
  const made = await ask(boss.token, 'key', { text: { label: '식각 담당' } });
  assert.match(made.token, /^cml_/);
  assert.equal((await ask(made.token, 'me')).status, 200);
  assert.equal((await ask(made.token, 'keys')).status, 403);
  const keys = (await ask(boss.token, 'keys')).items;
  assert.deepEqual(keys.map((k) => [k.label, k.me]), [['첫 담당', true], ['식각 담당', false]]);
  assert.equal((await ask(boss.token, 'unkey', { id: keys[0].id })).status, 409, '내 키는 못 없앤다');
  assert.equal((await ask(boss.token, 'unkey', { id: made.id })).status, 200);
  assert.equal((await ask(made.token, 'me')).status, 401);
  assert.equal((await ask(boss.token, 'key', { text: { label: '' } })).status, 400);
});

flask('그날 처음 적기 바로 앞에 백업하고, 명령 하나로 파일이나 저장 폴더를 되살린다', async (t) => {
  const s = await open(t, { people: PARTS, raw: { backupDir: 'keep' } });
  const [a1, a9, hq] = ['ga1', 'ga9', 'hq'].map((n) => s.pc(n));
  await syncAll(a1, a9, hq);
  await a1.make('알파 수율');
  const small = path.join(s.data, 'backup');
  const dates = () => fs.readdirSync(small).filter((d) => /^\d{4}-/.test(d));
  assert.equal(dates().length, 1);
  assert.ok(fs.readdirSync(path.join(small, dates()[0])).includes('org.json'));
  const zips = () => { try { return fs.readdirSync(path.join(s.dir, 'keep')).filter((f) => f.endsWith('.zip')); } catch { return []; } };
  for (let i = 0; i < 100 && !zips().length; i += 1) await new Promise((r) => { setTimeout(r, 50); });
  assert.equal(zips().length, 1, '워커가 둘이어도 하나만 만든다');
  const look = (await hq.org.lead.state()).items;
  assert.deepEqual(['small', 'full'].map((id) => look.find((x) => x.id === id).how), ['ok', 'ok']);
  // org.json이 깨지면 백업에서 되돌린다. 백업 뒤에 생긴 과제도 만든 사람의 조직에 보인다
  await s.stop();
  fs.writeFileSync(path.join(s.data, 'org.json'), '{"schema"');
  const said = python(s.file, 'restore', 'org.json');
  assert.match(said, /되돌렸어요[\s\S]*과제 1개는 만든 사람의 조직에/);
  await s.start();
  assert.deepEqual(await a9.sees(), ['알파 수율']);
  assert.equal(fs.readdirSync(s.data).some((f) => f.startsWith('org.json.before-')), true, '깨진 것도 옆에 남긴다');
  // 저장 폴더를 통째로 잃었을 때
  const zip = /\S+\.zip/.exec(python(s.file, 'backup', path.join(s.dir, 'usb')))[0];
  await s.stop();
  fs.renameSync(s.data, `${s.data}-lost`); fs.mkdirSync(s.data);
  python(s.file, 'init');
  assert.match(python(s.file, 'restore', zip), /되살렸어요/);
  await s.start();
  assert.deepEqual([await a9.sees(), a9.org.view().seats.map((x) => x.name)], [['알파 수율'], ['1그룹 A파트 파트장']]);
  const bad = spawnSync(PYTHON, [path.join(HOME, 'serve.py'), `--config=${s.file}`, 'restore', zip], { env: ENV, encoding: 'utf8' });
  assert.notEqual(bad.status, 0, '비어 있지 않은 저장 폴더에는 풀지 않는다');
});

flask('서버의 판은 앱의 판과 같다', async () => {
  const text = fs.readFileSync(path.join(HOME, 'cemong_store/__init__.py'), 'utf8');
  assert.equal(/VERSION = '([^']+)'/.exec(text)[1], require('../package.json').version);
});
