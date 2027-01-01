'use strict';
/* 조직별로 나눠 보기의 앱 쪽(docs/ORG.md). 서버 대신 보이는 범위만 흉내 내는 저장소를 두고, 내 PC의 사본이 그 범위를 그대로 따라가는지 본다.
   진짜 서버와 함께 보는 시험은 tests/org-server.test.js에 있다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { openCache } = require('../app/main/ledger/cache');
const { guarded } = require('../app/main/ledger/storage');
const { createLedger } = require('../app/main/ledger/service');
const { createOrg, NO_ORG } = require('../app/main/ledger/org');
const { parseName, segmentName, readLines } = require('../app/main/ledger/log');
const { memoryKv, makeApp, makeTeam } = require('./helpers/ledger');

const UNITS = [{ id: 'team', name: '공정팀', up: '' }, { id: 'g1', name: '1그룹', up: 'team' }, { id: 'pa', name: 'A파트', up: 'g1' }, { id: 'pb', name: 'B파트', up: 'g1' }, { id: 'g2', name: '2그룹', up: 'team' }];
const line = (id) => { const out = []; for (let u = UNITS.find((x) => x.id === id); u; u = UNITS.find((x) => x.id === u.up)) out.push(u.id); return out; };

// 서버 흉내: 파일과 자리와 보이는 곳. 이름만 보고 내준다
function makeServer() {
  const s = { on: false, files: new Map(), seats: new Map(), scopes: new Map(), tags: 0, asks: [], calls: [], down: false };
  const sees = (who, pid) => { const at = s.scopes.get(pid)?.at; return Boolean(at) && (s.seats.get(who) || []).some(({ unit, role }) => line(unit).includes(at) || (role !== 'member' && line(at).includes(unit))); };
  const fail = (status) => Object.assign(new Error(`서버 오류 ${status}`), { status });
  const may = (who, name) => { const { author, project } = parseName(name); return author === who || !s.on || sees(who, project); };
  s.storage = (who) => guarded({
    id: 'api', where: '흉내', check: async () => ({ ok: true }), readInfo: async () => s.info || null, writeInfo: async (text) => { s.info = text; return { ok: true }; },
    async list({ from }) {
      if (s.down) throw new Error('연결이 끊겼어.');
      const items = [...s.files].filter(([n]) => parseName(n).month >= (from || '') && may(who, n)).map(([name, f]) => ({ name, size: f.bytes.length, tag: f.tag }));
      return s.on ? Object.assign(items, { org: JSON.stringify([s.seats.get(who) || [], [...s.scopes].filter(([id]) => sees(who, id))]) }) : items;
    },
    async read(name, from) { if (!s.files.has(name) || !may(who, name)) throw fail(404); return s.files.get(name).bytes.subarray(from); },
    async append(name, bytes, at) {
      const { project } = parseName(name);
      if (s.on && !project) throw fail(403);
      if (s.on && !s.scopes.has(project)) s.scopes.set(project, { at: s.seats.get(who)?.[0]?.unit || '', by: who });
      if (s.on && !sees(who, project) && s.scopes.get(project).by !== who) throw fail(403);
      const old = s.files.get(name)?.bytes || Buffer.alloc(0);
      if (old.length !== at) return { ok: false, moved: true, size: old.length };
      s.files.set(name, { bytes: Buffer.concat([old, bytes]), tag: String(s.tags += 1) });
      return { ok: true, size: old.length + bytes.length, tag: String(s.tags) };
    },
    async replace(name, bytes, tag) { if (s.files.get(name)?.tag !== tag) return { ok: false, moved: true }; s.files.set(name, { bytes, tag: String(s.tags += 1) }); return { ok: true, size: bytes.length, tag: String(s.tags) }; }
  });
  s.call = (who) => async (tool, { do: what, id, name, text }) => {
    s.calls.push(what);
    if (s.down) throw new Error('연결이 끊겼어.');
    if (what === 'me') return s.on ? { on: true, boss: false, units: UNITS, seats: (s.seats.get(who) || []).map((x, i) => ({ id: `s${i}`, ...x })), asks: s.asks.filter((a) => a.who === who).map(({ who: _w, ...a }) => a), leads: [], waiting: s.waiting || 0 } : { on: false };
    if (what === 'roster') return { items: [...s.seats].flatMap(([p, seats]) => seats.map((x) => [p, x.unit, x.role])) };
    if (what === 'scopes') return { items: [...s.scopes].filter(([pid, x]) => x.by === who || sees(who, pid)).map(([pid, x]) => [pid, x.at, x.by === who]) };
    if (what === 'scope') { const old = s.scopes.get(id); if (!old && !name) throw fail(404); s.scopes.set(id, { at: text, by: old?.by || name }); return { ok: true }; }
    throw fail(400);
  };
  return s;
}
function makePc(t, server, id) {
  const cache = openCache(':memory:');
  const config = { user: { id, name: '' }, team: { alias: `${id} 담당` } };
  const said = [];
  const org = createOrg({ call: server.call(id), cache, alias: () => config.team.alias, me: () => id, say: (b) => said.push(b.text) });
  const letters = [];
  const ledger = createLedger({ cache, getStorage: () => storage, getConfig: () => config, kv: memoryKv(), org, onLetters: (l) => letters.push(...l) });
  const storage = server.storage(id);
  t.after(() => ledger.close());
  const sync = async () => { const r = await ledger.sync(); await org.refresh(); return r; };
  const names = () => ledger.projects().map((p) => p.name).sort();
  return { id, cache, org, ledger, said, letters, sync, names, sees: async () => { await sync(); return names(); }, add: async (name, place) => (await ledger.addProject({ name, place })).id,
    note: (project, title) => ledger.addRecord({ project, kind: 'note', title }), titles: (pid) => (ledger.open(pid)?.records || []).map((r) => r.title).sort() };
}

test('켠 서버에서는 과제마다 파일이 나뉘고, 켜고 끌 때 못 보낸 글을 잃지 않는다', async (t) => {
  const s = makeServer();
  const [a, b] = [makePc(t, s, 'ua'), makePc(t, s, 'ub')];
  s.seats.set('ua', [{ unit: 'pa', role: 'member' }]); s.seats.set('ub', [{ unit: 'pb', role: 'member' }]);
  const alpha = await a.add('알파'); await a.note(alpha, '첫 글');
  assert.deepEqual(await b.sees(), ['알파']);
  await b.note(alpha, 'B의 글');
  await a.sync();
  assert.deepEqual([...s.files.keys()].map((n) => parseName(n).project), ['', '']);
  // 끊긴 사이에 적고, 그동안 서버가 과제별로 나뉜다
  s.down = true;
  assert.equal((await a.note(alpha, '끊긴 사이의 글')).waiting, true);
  const split = new Map();
  for (const [name, f] of s.files) { const { author } = parseName(name); split.set(segmentName(author, readLines(f.bytes, { name }).events[0].at, alpha), f); }
  // 이름이 달라지면 이어지는 표시도 달라지므로, 서버는 새 이름으로 다시 적는다. 여기서는 앱의 적기를 빌린다
  s.files.clear(); s.on = true; s.down = false; s.scopes.set(alpha, { at: 'pa', by: 'ua' });
  const { encode, seed } = require('../app/main/ledger/log');
  for (const [name, f] of split) { let sum = seed(name); const made = readLines(f.bytes, { name }).events.map((e) => { const r = encode({ ...e, seg: name }, sum); sum = r.sum; return r.line; }); s.files.set(name, { bytes: Buffer.from(made.join('')), tag: 'n' }); }
  assert.deepEqual(await a.sees(), ['알파']);
  assert.deepEqual(a.titles(alpha), ['B의 글', '끊긴 사이의 글', '첫 글']);
  assert.deepEqual([a.ledger.status().waiting, a.ledger.status().cut, a.ledger.status().broken], [0, 0, 0]);
  assert.deepEqual(await b.sees(), [], '옆 파트의 과제는 사본에서도 사라진다');
  assert.deepEqual(b.cache.segments().map((x) => parseName(x.name).author), ['ub'], '내가 적은 것만 남는다');
  assert.equal(b.cache.eventsOf(alpha).length, 0);
  assert.equal(a.letters.length, 0, '다시 받은 글을 새 소식으로 알리지 않는다');
});

test('보이는 곳은 만들 때 먼저 정하고, 끊겨 있었으면 올라간 뒤에 맞춘다', async (t) => {
  const s = makeServer(); s.on = true;
  const [a, b] = [makePc(t, s, 'ua'), makePc(t, s, 'ub')];
  s.seats.set('ua', [{ unit: 'pa', role: 'member' }]); s.seats.set('ub', [{ unit: 'pb', role: 'member' }]);
  await a.sync(); await b.sync();
  assert.deepEqual(a.org.choices(), [{ id: 'pa', name: '1그룹 A파트', kind: '파트' }, { id: 'g1', name: '1그룹', kind: '그룹' }, { id: 'team', name: '공정팀', kind: '팀' }]);
  const own = await a.add('알파');
  const wide = await a.add('베타', 'g1');
  s.down = true;
  const later = await a.add('감마', 'g1');
  s.down = false;
  assert.equal(s.scopes.has(later), false);
  assert.deepEqual([await a.sees(), await b.sees()], [['감마', '베타', '알파'], ['감마', '베타']]);
  assert.deepEqual([own, wide, later].map((id) => a.ledger.projects().find((p) => p.id === id).place.name), ['1그룹 A파트', '1그룹', '1그룹']);
  assert.deepEqual(a.cache.meta('orgWants', {}), {});
});

test('자리가 바뀌면 보이는 것도 따라 바뀐다. 볼 수 없게 된 과제에 못 올린 글은 내 PC에 남고 나머지는 올라간다', async (t) => {
  const s = makeServer(); s.on = true;
  const [a, b] = [makePc(t, s, 'ua'), makePc(t, s, 'ub')];
  s.seats.set('ua', [{ unit: 'pa', role: 'member' }]); s.seats.set('ub', [{ unit: 'g1', role: 'lead' }]);
  await a.sync(); await b.sync();
  const alpha = await a.add('알파'); await a.note(alpha, '첫 글');
  assert.deepEqual(await b.sees(), ['알파']);
  s.down = true;
  await b.note(alpha, '늦은 글');
  const mine = await b.add('내 과제');
  s.down = false;
  s.seats.set('ub', [{ unit: 'pb', role: 'member' }]);
  const r = await b.sync();
  assert.equal(r.ok, true);
  assert.deepEqual(b.names(), ['내 과제']);
  assert.deepEqual([b.ledger.status().refused, b.ledger.status().waiting, s.scopes.get(mine).at], [1, 1, 'pb']);
  assert.doesNotMatch([...s.files.values()].map((f) => f.bytes.toString()).join(''), /늦은 글/);
  s.seats.set('ub', [{ unit: 'g1', role: 'lead' }]);
  await b.sync();
  assert.deepEqual([b.ledger.status().refused, b.ledger.status().waiting, b.titles(alpha)], [0, 0, ['늦은 글', '첫 글']]);
});

test('과제를 합치거나 남의 기록을 옮기는 일은 보는 사람이 같을 때만 한다', async (t) => {
  const s = makeServer(); s.on = true;
  const [a, b] = [makePc(t, s, 'ua'), makePc(t, s, 'ub')];
  s.seats.set('ua', [{ unit: 'pa', role: 'member' }]); s.seats.set('ub', [{ unit: 'pa', role: 'member' }]);
  await a.sync(); await b.sync();
  const [one, two, wide] = [await a.add('하나'), await a.add('둘'), await a.add('넓음', 'g1')];
  const note = (await a.note(one, '옮길 글')).id;
  await a.sync(); await b.sync();
  assert.equal((await b.ledger.setInfo({ managers: ['ub'] })).ok, true); // 남의 기록을 옮기는 것은 팀 보관함의 관리자만 한다
  assert.match((await a.ledger.mergeProject(one, wide)).error, /보이는 곳이 달라/);
  assert.match((await b.ledger.setRecord(note, { project: wide })).error, /쓴 사람만/);
  assert.equal((await b.ledger.setRecord(note, { project: two })).verified, true);
  await a.sync();
  assert.deepEqual([a.titles(one), a.titles(two)], [[], ['옮길 글']]);
  // 쓴 사람은 어디로든 옮긴다. 옛 파일에는 글이 남지 않는다
  assert.equal((await a.ledger.setRecord(note, { project: wide })).verified, true);
  await b.sync();
  assert.deepEqual([b.titles(two), b.titles(wide)], [[], ['옮길 글']]);
  for (const [name, f] of s.files) if (parseName(name).project === one) assert.doesNotMatch(f.bytes.toString(), /옮길 글/);
  assert.equal((await a.ledger.mergeProject(one, two)).verified, true);
});

test('합쳐 둔 과제는 보이는 곳도 함께 바뀐다. 함께 못 옮기면 아무것도 옮기지 않는다', async (t) => {
  const s = makeServer(); s.on = true;
  const [a, b, c] = ['ua', 'ub', 'uc'].map((n) => makePc(t, s, n));
  s.seats.set('ua', [{ unit: 'pa', role: 'member' }]); s.seats.set('ub', [{ unit: 'pa', role: 'member' }]); s.seats.set('uc', [{ unit: 'pb', role: 'member' }]);
  for (const p of [a, b, c]) await p.sync();
  const [old, top] = [await a.add('옛 이름'), await a.add('새 이름')];
  await a.note(old, '합치기 전의 글'); await a.ledger.mergeProject(old, top); await a.sync();
  assert.equal((await a.ledger.move(top, 'g1')).ok, true);
  assert.deepEqual([s.scopes.get(old).at, s.scopes.get(top).at], ['g1', 'g1']);
  assert.deepEqual([await c.sees(), c.titles(top)], [['새 이름'], ['합치기 전의 글']]);
  assert.equal((await a.ledger.move(top, 'pa')).ok, true);
  assert.deepEqual(await c.sees(), [], '좁히면 합쳐 둔 옛 기록도 함께 사라진다');
  // 다른 사람이 만든 과제가 합쳐져 있으면 혼자서는 옮기지 못한다
  await b.sync(); const other = await b.add('B의 과제'); await a.sync(); await a.ledger.mergeProject(other, top); await a.sync();
  const r = await a.ledger.move(top, 'g1');
  assert.deepEqual([r.ok, /"B의 과제"도 함께/.test(r.error), s.scopes.get(top).at, s.scopes.get(old).at], [false, true, 'pa', 'pa']);
});

test('다른 과제의 일을 이 과제의 파일에 적은 줄은 받지 않는다', async (t) => {
  const s = makeServer(); s.on = true;
  const a = makePc(t, s, 'ua');
  s.seats.set('ua', [{ unit: 'pa', role: 'member' }]);
  await a.sync();
  const [one, two] = [await a.add('하나'), await a.add('둘')];
  const from = [...s.files.keys()].find((n) => parseName(n).project === one);
  const { encode, seed } = require('../app/main/ledger/log');
  const name = from.replace('ua/', 'ux/');
  const e = { id: randomUUID(), clock: 99, op: 'project.set', on: two, in: '', at: '2027-01-01T00:00:00.000Z', by: '', set: { name: '몰래 바꿈' }, seg: name, author: 'ux' };
  const { newSalt, bodyOf } = require('../app/main/ledger/log');
  e.salt = newSalt(); e.body = bodyOf(e.salt, e.set);
  s.files.set(name, { bytes: Buffer.from(encode(e, seed(name)).line), tag: 'x' });
  assert.deepEqual(await a.sees(), ['둘', '하나']);
});

test('신청의 답과 새 신청을 한 번씩만 알리고, 서버가 끊겨도 마지막 모습이 남는다', async (t) => {
  const s = makeServer(); s.on = true;
  const a = makePc(t, s, 'ua');
  await a.sync();
  s.asks.push({ who: 'ua', id: 'q1', unit: 'pa', role: 'member' }, { who: 'ua', id: 'q2', unit: 'g1', role: 'lead' });
  await a.sync();
  assert.deepEqual(a.org.view().asks.map((x) => x.name), ['1그룹 A파트 담당자', '1그룹 그룹장']);
  s.asks = []; s.seats.set('ua', [{ unit: 'pa', role: 'member' }]); s.waiting = 2;
  await a.sync(); await a.sync();
  assert.deepEqual(a.said, ['조직에 들어오려는 신청이 2건 있어. 확인해 줄래?', '확인됐어! 이제 1그룹 A파트의 과제가 보여.', '1그룹 자리는 받지 못했어. 확인하는 분께 한번 물어봐 줘.']);
  s.down = true;
  assert.equal((await a.org.refresh()).ok, false);
  assert.deepEqual(a.org.view().seats.map((x) => x.name), ['1그룹 A파트 담당자']);
  assert.equal(a.org.on(), true);
});

test('조직을 모르는 서버와 공유 폴더에서는 모든 것이 예전 그대로다', async (t) => {
  const old = createOrg({ call: async () => { throw Object.assign(new Error('없음'), { status: 404 }); }, cache: openCache(':memory:') });
  assert.deepEqual([(await old.refresh()).ok, old.on(), old.placeOf('x'), old.choices()], [true, false, null, []]);
  assert.deepEqual(await old.ask({ unit: 'pa', role: 'member' }), { ok: false, error: NO_ORG });
  const team = makeTeam(t);
  const p = team.person('ua');
  const id = (await p.ledger.addProject({ name: '알파', place: 'pa' })).id;
  assert.equal(p.ledger.projects()[0].place, null);
  assert.ok(id);
  assert.deepEqual(team.files().map((f) => /~/.test(f)), [false]);
  const app = makeApp(t, { teamDir: team.dir });
  assert.equal(app.app.org(), null);
});

test('누가 어느 조직인지: 동료 기능이 쓰는 것은 마지막으로 받아 온 것으로 답하고, 자리가 바뀌면 따라간다', async (t) => {
  const server = makeServer();
  server.on = true;
  server.seats.set('ua', [{ unit: 'pa', role: 'member' }]);
  server.seats.set('ub', [{ unit: 'pb', role: 'member' }]);
  server.seats.set('uc', [{ unit: 'g1', role: 'lead' }]);
  server.seats.set('ud', [{ unit: 'team', role: 'staff' }]);
  server.seats.set('ue', [{ unit: 'g2', role: 'member' }, { unit: 'pa', role: 'lead' }]);
  const pc = makePc(t, server, 'ua');
  assert.deepEqual([pc.org.home(), pc.org.members('pa'), pc.org.find('우리 파트')], [null, [], null], '받아 오기 전에는 아무도 없는 것으로 본다');
  await pc.org.refresh();
  assert.deepEqual(pc.org.home(), { id: 'pa', name: '1그룹 A파트', kind: '파트' });
  assert.deepEqual(pc.org.members('pa').sort(), ['ua', 'uc', 'ud', 'ue'], 'A파트 사람과 그 위의 조직장');
  assert.deepEqual(pc.org.members('g1').sort(), ['ua', 'ub', 'uc', 'ud', 'ue']);
  assert.deepEqual(pc.org.members('zz'), []);
  assert.equal(pc.org.where('ue'), '2그룹, 1그룹 A파트 파트장');
  assert.equal(pc.org.where('uz'), '');
  assert.deepEqual(['ua', 'ub', 'uc', 'ue'].map((p) => pc.org.near(p)), [true, false, false, true]);
  const names = { '우리 파트': '1그룹 A파트', '우리 그룹 사람들': '1그룹', '우리팀': '공정팀', 'B파트 담당자에게': '1그룹 B파트', '1그룹A파트만': '1그룹 A파트' };
  for (const [said, name] of Object.entries(names)) assert.equal(pc.org.find(said)?.name, name, said);
  for (const said of ['공정 담당', '', 'C파트']) assert.equal(pc.org.find(said), null, said);
  // 내 자리가 바뀌면 바로, 아니면 몇 분에 한 번 다시 받는다
  const asked = () => server.calls.filter((c) => c === 'roster').length;
  await pc.org.refresh();
  assert.equal(asked(), 1);
  server.seats.set('ub', [{ unit: 'pa', role: 'member' }]);
  server.seats.set('ua', [{ unit: 'pb', role: 'member' }]);
  await pc.org.refresh();
  assert.deepEqual([asked(), pc.org.near('ub'), pc.org.members('pa').includes('ua')], [2, false, false]);
  server.on = false;
  await pc.org.refresh();
  assert.deepEqual([pc.org.members('pa'), pc.org.where('ub'), pc.org.find('우리 파트')], [[], '', null], '조직을 끄면 조직에게 연 것은 아무에게도 나가지 않는다');
});
