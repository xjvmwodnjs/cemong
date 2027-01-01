'use strict';
/* 조직별로 나눠 보기(docs/ORG.md). 사내 Flask 서버와 여러 사람의 PC를 함께 켜, 볼 수 없는 기록이 그 PC에 아예 가지 않는지 본다.
   파이썬과 Flask가 있는 곳에서만 돈다(tests/helpers/flask.js). 서버 없이 되는 것은 tests/org-app.test.js에 있다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { PYTHON, HOME, ENV, scene, python, startFlask } = require('./helpers/flask');
const { ledgerConnection } = require('../scripts/fake-storage');
const { callApi } = require('../app/main/integrations/httpApi');
const { openCache } = require('../app/main/ledger/cache');
const { openStorage } = require('../app/main/ledger/storage');
const { createLedger } = require('../app/main/ledger/service');
const { createOrg } = require('../app/main/ledger/org');

const flask = (name, run) => test(name, { skip: !PYTHON && 'CEMONG_FLASK_PYTHON이 없어 건너뜀' }, run);
const RAW = { auth: { type: 'proxy' }, managers: ['hq'] };
const PEOPLE = '로그인,그룹,파트,역할\nga1,1그룹,A파트,담당자\nga2,1그룹,A파트,과제담당자\nga9,1그룹,A파트,파트장\ngb1,1그룹,B파트,담당자\ng19,1그룹,,그룹장\ngc1,2그룹,C파트,담당자\nboss,,,팀장\nstaff,,,스태프\n';

// 서버 하나와, 거기에 이어진 PC들
async function open(t, { people = PEOPLE, on = true } = {}) {
  const at = scene(t);
  const state = { dir: at.dir, file: path.join(at.dir, 'config.json'), data: path.join(at.dir, 'data'), s: null };
  const start = async () => { state.s = await startFlask(RAW, at.dir); state.url = `http://127.0.0.1:${state.s.port}`; };
  const stop = async () => { const s = state.s; state.s = null; await s?.close(); };
  at.onStop(stop);
  await start();
  const cli = (...args) => python(state.file, 'org', ...args);
  const turnOn = async () => {
    await stop();
    const said = cli('on', '공정팀');
    if (people) { fs.writeFileSync(path.join(at.dir, '명단.csv'), people); cli('people', path.join(at.dir, '명단.csv')); }
    await start();
    return said;
  };
  if (on) await turnOn();
  const pcs = new Map();
  function pc(login, id = `u-${login}`) {
    if (pcs.has(login)) return pcs.get(login);
    const cache = openCache(':memory:');
    const kv = new Map();
    const config = { user: { id, name: '' }, team: { alias: `${login} 담당` } };
    const call = async (name, args) => { const entry = { ...ledgerConnection(`${state.url}/api/v1`), purpose: 'ledger', headers: { 'x-remote-user': login } }; return (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value; };
    const storage = openStorage({ kind: 'api', call });
    const said = [];
    const org = createOrg({ call, cache, alias: () => config.team.alias, me: () => id, say: (b) => said.push(b.text) });
    const ledger = createLedger({ cache, getStorage: () => storage, getConfig: () => config, kv: { get: (k, d) => (kv.has(k) ? kv.get(k) : d), set: (k, v) => kv.set(k, v) }, org, waitMs: 20000 });
    at.onStop(async () => { await ledger.idle(); ledger.close(); });
    const me = {
      login, id, cache, org, ledger, call, said, config,
      sync: async () => { const r = await ledger.sync(); await org.refresh(); return r; },
      sees: async () => { const r = await me.sync(); assert.equal(r.ok, true, r.error); return ledger.projects().map((p) => p.name).sort(); },
      make: async (name, place) => { const r = await ledger.addProject({ name, place }); assert.deepEqual([r.ok, r.verified], [true, true], r.error || r.note); await org.refresh(); return r.id; },
      note: async (project, title) => { const r = await ledger.addRecord({ project, kind: 'progress', title, text: title }); return r; },
      titles: (project) => (ledger.open(project)?.records || []).map((r) => r.title).sort()
    };
    pcs.set(login, me);
    return me;
  }
  const raw = async (login, method, where, body) => { const r = await fetch(`${state.url}/api/v1${where}`, { method, headers: { 'x-remote-user': login, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  return Object.assign(state, { start, stop, cli, turnOn, pc, raw });
}
const unitOf = (me, name) => me.org.view().units.find((u) => u.name === name).id;

flask('파트끼리 보이고, 그룹장은 그룹을, 팀장과 스태프는 팀을 모두 본다. 못 보는 기록은 PC에 아예 오지 않는다', async (t) => {
  const s = await open(t);
  const [a1, a2, a9, b1, g1, c1, boss, staff] = ['ga1', 'ga2', 'ga9', 'gb1', 'g19', 'gc1', 'boss', 'staff'].map((n) => s.pc(n));
  for (const p of [a1, a2, b1, c1]) await p.sync();
  const alpha = await a1.make('알파 수율');
  const beta = await b1.make('베타 일정');
  await c1.make('감마 평가');
  await a1.note(alpha, '온도 350도로 결정');
  await a2.sync(); await a2.note(alpha, '샘플 출하');
  assert.deepEqual(await a1.sees(), ['알파 수율']);
  assert.deepEqual(await a2.sees(), ['알파 수율']);
  assert.deepEqual(await a9.sees(), ['알파 수율']);
  assert.deepEqual(await b1.sees(), ['베타 일정']);
  assert.deepEqual(await g1.sees(), ['베타 일정', '알파 수율']);
  assert.deepEqual(await boss.sees(), ['감마 평가', '베타 일정', '알파 수율']);
  assert.deepEqual(await staff.sees(), ['감마 평가', '베타 일정', '알파 수율']);
  assert.deepEqual(boss.titles(alpha), ['샘플 출하', '온도 350도로 결정']);
  assert.equal(b1.cache.eventsOf(alpha).length, 0);
  assert.equal(b1.cache.segments().some((x) => x.name.includes(alpha)), false);
  // 이름을 알아도 서버가 내주지 않고, 있는지도 말하지 않는다
  const name = a1.cache.segments().find((x) => x.name.includes(alpha)).name;
  assert.equal((await s.raw('gb1', 'GET', `/segment?name=${encodeURIComponent(name)}&from=0`)).status, 404);
  assert.equal((await s.raw('gb1', 'GET', `/segment?name=${encodeURIComponent(name.replace(alpha, randomUUID()))}&from=0`)).status, 404);
  assert.equal((await s.raw('ga2', 'GET', `/segment?name=${encodeURIComponent(name)}&from=0`)).status, 200);
  assert.doesNotMatch(JSON.stringify(await s.raw('gb1', 'GET', '/segments')), new RegExp(alpha));
  assert.doesNotMatch(JSON.stringify(await s.raw('gb1', 'POST', '/org', { do: 'scopes' })), new RegExp(alpha));
  // 번호를 알아도 그 과제에 적을 수 없다
  const r = await s.raw('gb1', 'POST', '/segment/append', { name: `u-gb1/2027-01~${alpha}.jsonl`, at: 0, text: '{"op":"record.add"}\n' });
  assert.equal(r.status, 403);
  assert.equal(beta === alpha, false);
});

flask('보이는 곳을 그룹으로 넓히면 옛 기록까지 보이고, 좁히면 다른 PC에서 사라진다. 아무나 바꾸지 못한다', async (t) => {
  const s = await open(t);
  const [a1, a2, b1, c1, g1] = ['ga1', 'ga2', 'gb1', 'gc1', 'g19'].map((n) => s.pc(n));
  for (const p of [a1, a2, b1, c1, g1]) await p.sync();
  const alpha = await a1.make('알파 수율');
  await a1.note(alpha, '첫 기록');
  await a2.sync();
  assert.deepEqual(a2.ledger.projects()[0].place, { id: unitOf(a2, 'A파트'), name: '1그룹 A파트', can: false });
  assert.equal((await a2.org.move(alpha, unitOf(a2, '1그룹'))).ok, false, '만든 사람도 조직장도 아니다');
  assert.equal((await b1.org.move(alpha, unitOf(b1, '1그룹'))).ok, false, '볼 수 없는 과제');
  assert.equal((await a1.org.move(alpha, unitOf(a1, 'B파트'))).ok, false, '옆 파트로는 못 보낸다');
  const moved = await a1.org.move(alpha, unitOf(a1, '1그룹'));
  assert.deepEqual(moved, { ok: true, place: { id: unitOf(a1, '1그룹'), name: '1그룹', can: true } });
  assert.deepEqual(await b1.sees(), ['알파 수율']);
  assert.deepEqual(b1.titles(alpha), ['첫 기록']);
  assert.deepEqual(await c1.sees(), []);
  assert.deepEqual([(await b1.note(alpha, 'B파트의 의견')).verified, (await a1.sees()).length, a1.titles(alpha).length], [true, 1, 2]);
  // 그룹장이 다시 좁힌다
  await g1.sync();
  assert.equal((await g1.org.move(alpha, unitOf(g1, 'A파트'))).ok, true);
  await b1.sync();
  assert.deepEqual(b1.cache.segments().filter((x) => x.name.startsWith('u-ga1')), [], '남의 기록은 PC에서 지운다');
  assert.equal(b1.ledger.projects().length, 0);
  assert.deepEqual(a1.titles(alpha).length, 2, '적어 둔 의견은 과제에 남는다');
  // 끊긴 사이에 적은 것이 갈 곳을 잃어도 나머지는 올라간다
  const own = await b1.make('베타');
  const e = b1.ledger.prepareRecord({ project: own, kind: 'note', title: '베타 메모' });
  assert.equal(e.ok, true);
  b1.cache.add([{ id: randomUUID(), op: 'record.add', on: randomUUID(), in: alpha, at: new Date().toISOString(), by: '', set: { project: alpha, kind: 'note', title: '늦은 글' }, salt: 'x', body: 'y', seg: `u-gb1/2027-01~${alpha}.jsonl`, author: 'u-gb1' }], 'u-gb1');
  assert.equal((await b1.note(own, '베타 메모')).verified, true);
  assert.equal(b1.ledger.status().refused, 1);
});

flask('조직장은 중앙 담당자만, 담당자는 그 위의 조직장도 확인한다. 로그인 이름은 답할 때까지만 둔다', async (t) => {
  const s = await open(t);
  const fresh = s.pc('new1', 'u0f1');
  const [a9, g1, b1, hq] = ['ga9', 'g19', 'gb1', 'hq'].map((n) => s.pc(n));
  const a1 = s.pc('ga1');
  await a1.sync(); await a1.make('알파 수율');
  assert.deepEqual(await fresh.sees(), []);
  const mine = await fresh.make('내 메모장');
  assert.equal(fresh.ledger.projects()[0].place.name, '나만');
  const [A, G] = [unitOf(fresh, 'A파트'), unitOf(fresh, '1그룹')];
  assert.equal((await fresh.org.ask({ unit: A, role: 'member', word: '새로 왔어요' })).ok, true);
  for (const p of [a9, g1, b1, hq]) await p.sync();
  assert.deepEqual([a9, g1, b1, hq].map((p) => p.org.view().waiting), [1, 1, 0, 1]);
  assert.deepEqual((await b1.org.asks()).items, []);
  const [ask] = (await a9.org.asks()).items;
  assert.deepEqual([ask.login, ask.alias, ask.word, ask.name, ask.now], ['new1', 'new1 담당', '새로 왔어요', '1그룹 A파트 담당자', []]);
  assert.match(fs.readFileSync(path.join(s.data, 'org.json'), 'utf8'), /new1/);
  assert.equal((await b1.org.answer(ask.id, true)).ok, false, '옆 파트 사람은 답하지 못한다');
  assert.equal((await fresh.org.answer(ask.id, true)).ok, false, '내 신청은 내가 답하지 못한다');
  assert.equal((await a9.org.answer(ask.id, true)).ok, true);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'org.json'), 'utf8').replace(/"alias": "[^"]*"/g, ''), /new1/);
  assert.deepEqual(await fresh.sees(), ['내 메모장', '알파 수율']);
  assert.match(fresh.said.join(), /확인됐어! 이제 1그룹 A파트/);
  await a1.sync();
  assert.equal(a1.ledger.project(mine).name, '내 메모장', '자리를 받기 전에 만든 과제도 그 파트에 보인다');

  // 파트장 신청은 그룹장도 답하지 못하고, 답을 기다리는 동안은 지금 자리 그대로다
  assert.equal((await fresh.org.ask({ unit: G, role: 'lead' })).ok, true);
  for (const p of [a9, g1, hq]) await p.sync();
  assert.deepEqual([a9, g1, hq].map((p) => p.org.view().waiting), [0, 0, 1]);
  const [lead] = (await hq.org.asks()).items;
  assert.equal(lead.name, '1그룹 그룹장');
  assert.deepEqual(lead.now, ['1그룹 A파트 담당자']);
  assert.equal((await g1.org.answer(lead.id, true)).ok, false);
  await b1.sync(); await b1.make('베타 일정');
  assert.deepEqual(await fresh.sees(), ['내 메모장', '알파 수율']);
  assert.equal((await hq.org.answer(lead.id, true)).ok, true);
  assert.deepEqual(await fresh.sees(), ['내 메모장', '베타 일정', '알파 수율']);
  // 거두기: 조직장은 중앙만
  const seat = (await hq.org.people()).items.find((x) => x.alias === 'new1 담당');
  assert.equal((await g1.org.remove(seat.id)).ok, false);
  assert.equal((await hq.org.remove(seat.id)).ok, true);
  assert.deepEqual(await fresh.sees(), ['내 메모장']);
  // 거절
  await fresh.org.ask({ unit: A, role: 'member' });
  assert.equal((await hq.org.answer((await hq.org.asks()).items[0].id, false)).ok, true);
  assert.deepEqual(await fresh.sees(), ['내 메모장']);
  assert.match(fresh.said.at(-1), /받지 못했어/);
});

flask('조직도는 중앙 담당자만 고치고, 사람이나 과제가 남은 조직은 지우지 못한다', async (t) => {
  const s = await open(t);
  const [hq, g1, a1] = ['hq', 'g19', 'ga1'].map((n) => s.pc(n));
  for (const p of [hq, g1, a1]) await p.sync();
  await a1.make('알파 수율');
  const units = hq.org.view().units;
  const more = [...units, { id: 'u-new', name: 'D파트', up: unitOf(hq, '2그룹') }];
  assert.equal((await g1.org.units(more)).ok, false);
  assert.equal((await hq.org.units(more)).ok, true);
  assert.equal(hq.org.view().units.length, units.length + 1);
  assert.match((await hq.org.units(more.filter((u) => u.name !== 'A파트'))).error, /남아 있는 조직/);
  assert.equal((await hq.org.units(units)).ok, true, '빈 조직은 지운다');
  for (const bad of [[], [...units, { id: 'x', name: '팀 둘', up: '' }], [...units, { id: 'x', name: '너무 깊음', up: unitOf(hq, 'A파트') }], [...units, { id: 'x', name: 'A파트', up: unitOf(hq, '1그룹') }], units.map((u) => (u.up ? { ...u, up: u.id } : u))]) assert.equal((await hq.org.units(bad)).ok, false);
  // 기간이 지나 내용을 모두 지운 과제는 아무도 볼 수 없다. 그것 때문에 조직을 못 지우지 않는다
  const [a2, a9] = [s.pc('ga2'), s.pc('ga9')];
  const seats = async () => (await hq.org.people()).items.filter((x) => x.name.includes('A파트'));
  for (const p of [a2, a9]) await p.sync();
  for (const x of await seats()) await hq.org.remove(x.id);
  const without = units.filter((u) => u.name !== 'A파트');
  assert.match((await hq.org.units(without)).error, /남아 있는 조직/, '과제가 있으면 못 지운다');
  const name = a1.cache.segments().find((x) => x.name.startsWith('u-ga1')).name;
  const was = await s.raw('ga1', 'GET', `/segment?name=${encodeURIComponent(name)}&from=0`);
  const text = was.text.split('\n').filter(Boolean).map((l) => { const { set, salt, ...e } = JSON.parse(l); return JSON.stringify({ ...e, gone: '2027-01-01', over: true }); }).join('\n') + '\n';
  assert.equal((await s.raw('ga1', 'POST', '/segment/replace', { name, tag: was.tag, text })).status, 200);
  assert.equal((await hq.org.units(without)).ok, true);
});

flask('이슈와 팀 지식도 올린 사람의 조직에만 보인다', async (t) => {
  const s = await open(t);
  const board = (login, body) => s.raw(login, 'POST', '/board', { shelf: 'issues', name: '', text: '', ...body });
  const at = `u-ga1/${randomUUID()}`;
  for (const login of ['ga1', 'gb1']) await s.pc(login).sync();
  assert.equal((await board('ga1', { do: 'put', name: at, text: '{"title":"알파 이슈"}' })).status, 200);
  const names = async (login) => (await board(login, { do: 'list' })).items.map((x) => x[0]);
  assert.deepEqual([await names('ga2'), await names('g19'), await names('staff'), await names('gb1'), await names('gc1')], [[at], [at], [at], [], []]);
  assert.equal((await board('gb1', { do: 'read', text: JSON.stringify([at]) })).items[0].text, '');
  assert.match((await board('ga2', { do: 'read', text: JSON.stringify([at]) })).items[0].text, /알파 이슈/);
  const a1 = s.pc('ga1'); await a1.sync();
  assert.equal((await a1.org.move(`issues/${at}`, unitOf(a1, '1그룹'))).ok, true);
  assert.deepEqual([await names('gb1'), await names('gc1')], [[at], []]);
  // 받아 둔 지문이 같으면 목록을 다시 주지 않지만, 보이는 것이 바뀌면 준다
  const { mark } = await board('gb1', { do: 'list' });
  assert.equal((await board('gb1', { do: 'list', text: mark })).same, true);
  await a1.org.move(`issues/${at}`, unitOf(a1, 'A파트'));
  assert.deepEqual((await board('gb1', { do: 'list', text: mark })).items, []);
  assert.equal((await board('ga1', { do: 'drop', name: at })).status, 200);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'org.json'), 'utf8'), new RegExp(at));
});

flask('쓰던 서버에서 켜면 기록이 과제별로 나뉘어 그대로 남고, 못 보낸 글도 잃지 않는다. 끄면 예전처럼 모두가 본다', async (t) => {
  const s = await open(t, { on: false });
  const [a1, b1] = [s.pc('ga1'), s.pc('gb1')];
  for (const p of [a1, b1]) await p.sync();
  const [alpha, beta] = [await a1.make('알파 수율'), await b1.make('베타 일정')];
  await a1.note(alpha, '첫 기록'); const moved = (await a1.note(alpha, '옮길 기록')).id;
  await b1.sync(); await b1.note(alpha, 'B가 적은 의견');
  await a1.sync();
  assert.equal((await a1.ledger.setRecord(moved, { project: beta })).verified, true);
  const gone = (await a1.note(alpha, '지운 기록')).id; await a1.ledger.eraseRecord(gone);
  assert.deepEqual(await a1.sees(), ['베타 일정', '알파 수율'], '켜기 전에는 모두가 모두의 것을 본다');
  assert.equal(a1.org.on(), false);

  await s.stop();
  const late = a1.ledger.addRecord({ project: alpha, kind: 'note', title: '끊긴 사이의 글' });
  assert.equal((await late).waiting, true);
  const said = await s.turnOn();
  assert.match(said, /과제 2개의 기록을/);
  assert.equal(fs.existsSync(path.join(s.data, 'log.before-org')), true);
  assert.match(s.cli('status'), /A파트: 담당자 2명, 조직장 1명/);

  assert.deepEqual(await a1.sees(), ['알파 수율']);
  assert.deepEqual(a1.titles(alpha), ['B가 적은 의견', '끊긴 사이의 글', '첫 기록']);
  assert.equal(a1.ledger.status().waiting, 0);
  assert.equal(a1.ledger.status().cut + a1.ledger.status().broken, 0, '이어지는 표시가 맞다');
  assert.deepEqual(await b1.sees(), ['베타 일정']);
  assert.deepEqual(b1.titles(beta), ['옮길 기록'], '옮긴 기록은 지금 과제를 따라간다');
  const boss = s.pc('boss');
  assert.deepEqual(await boss.sees(), ['베타 일정', '알파 수율']);
  assert.equal(boss.ledger.status().cut + boss.ledger.status().broken, 0);
  assert.equal(boss.cache.record(gone), null);
  assert.equal((await boss.sync()).got, 0, '두 번째부터는 바뀐 것만');

  await s.stop();
  assert.equal(spawnSync(PYTHON, [path.join(HOME, 'serve.py'), `--config=${s.file}`, 'org', 'off'], { env: ENV, encoding: 'utf8' }).status, 1, '한 번 더 묻는다');
  s.cli('off', '--yes');
  await s.start();
  assert.deepEqual(await b1.sees(), ['베타 일정', '알파 수율']);
  assert.equal((await b1.note(alpha, '끈 뒤의 글')).verified, true);
  await a1.sync();
  assert.equal(a1.titles(alpha).length, 4);
});

flask('공유 폴더에서 옮겨 온 기록은 본인이 들어오기만 해도 주인을 찾아 본인과 파트에 보인다. 남의 번호와 잠근 번호는 못 가져간다', async (t) => {
  const s = await open(t, { on: false });
  const [a1, b1, c1] = ['ga1', 'gb1', 'gc1'].map((n) => s.pc(n));
  for (const p of [a1, b1, c1]) await p.sync();
  const alpha = await a1.make('알파 수율'); await a1.note(alpha, '옛 기록');
  await b1.make('베타 일정');
  await c1.make('감마 평가');
  const post = `u-ga1/${randomUUID()}`;
  assert.equal((await s.raw('ga1', 'POST', '/board', { do: 'put', shelf: 'issues', name: post, text: '{"title":"알파 이슈"}' })).status, 200);
  await s.stop();
  // 옮겨 담으면 번호의 주인을 아무도 모른다. 떠난 사람의 번호는 잠가 둔다
  const file = path.join(s.data, 'people.json');
  const ids = () => JSON.parse(fs.readFileSync(file, 'utf8')).ids;
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ids: { 'u-gc1': 'sealed' } }));
  await s.turnOn();
  const a9 = s.pc('ga9');
  assert.deepEqual(await a9.sees(), [], '아직 누구의 것인지 모른다');
  // 이미 자기 기록이 있는 사람이 옮겨 온 남의 번호를 대도 넘어가지 않는다
  await b1.sync();
  assert.deepEqual(Object.keys(ids()).sort(), ['u-ga9', 'u-gb1', 'u-gc1']);
  const claim = (login, id) => s.raw(login, 'POST', '/org', { do: 'me', id, name: '', text: '' });
  for (const id of ['u-ga1', 'u-gc1', 'check-1', '../x']) { const r = await claim('gb1', id); assert.deepEqual([r.status, r.fresh], [200, false], id); }
  assert.deepEqual(Object.keys(ids()).sort(), ['u-ga9', 'u-gb1', 'u-gc1']);

  await a1.sync();
  assert.deepEqual(await a1.sees(), ['알파 수율']);
  assert.deepEqual([a1.titles(alpha), a1.ledger.projects()[0].place.name], [['옛 기록'], '1그룹 A파트']);
  assert.deepEqual([(await claim('ga1', 'u-ga1')).fresh, (await a1.org.refresh()).fresh], [false, false], '한 번만');
  assert.deepEqual(await a9.sees(), ['알파 수율'], '새 글을 적지 않아도 파트에 보인다');
  assert.equal((await s.raw('ga9', 'POST', '/board', { do: 'list', shelf: 'issues', name: '', text: '' })).items.length, 1);
  assert.deepEqual(await c1.sees(), [], '잠근 번호의 기록은 서버 담당이 풀어 줄 때까지 그대로다');
  // 떠난 사람의 과제는 중앙 담당자에게만 보이고, 중앙 담당자가 보이는 곳을 정한다
  const [hq, c2] = [s.pc('hq'), s.pc('staff')];
  assert.deepEqual([await hq.sees(), await c2.sees()], [['감마 평가', '베타 일정', '알파 수율'], ['베타 일정', '알파 수율']]);
  const gamma = hq.ledger.projects().find((p) => p.name === '감마 평가');
  assert.deepEqual([gamma.place.name, gamma.place.can], ['정하지 않음', true]);
  assert.equal((await hq.org.move(gamma.id, unitOf(hq, 'C파트'))).ok, true);
  assert.deepEqual([await c1.sees(), await c2.sees()], [['감마 평가'], ['감마 평가', '베타 일정', '알파 수율']]);
  assert.deepEqual(await b1.sees(), ['베타 일정']);
});

flask('합쳐 둔 과제는 켤 때 대표 과제와 같은 곳에 보인다', async (t) => {
  const s = await open(t, { on: false });
  const [a1, b1] = [s.pc('ga1'), s.pc('gb1')];
  for (const p of [a1, b1]) await p.sync();
  const [old, top] = [await b1.make('옛 이름'), await a1.make('새 이름')];
  await b1.note(old, 'B가 적은 글');
  await a1.sync(); assert.equal((await a1.ledger.mergeProject(old, top)).verified, true);
  await s.stop(); await s.turnOn();
  assert.deepEqual([await a1.sees(), a1.titles(top)], [['새 이름'], ['B가 적은 글']]);
  assert.equal(a1.org.at(old), a1.org.at(top));
  const g1 = s.pc('g19'); await g1.sync();
  assert.equal((await g1.ledger.move(top, unitOf(g1, '1그룹'))).ok, true);
  assert.deepEqual([await b1.sees(), b1.titles(top)], [['새 이름'], ['B가 적은 글']]);
});

flask('옛 CE몽은 켜진 서버에 올리지 못하고, org.json이 사라지면 모두에게 열지 않고 멈춘다', async (t) => {
  const s = await open(t);
  assert.equal((await s.raw('ga1', 'POST', '/segment/append', { name: 'u-ga1/2027-01.jsonl', at: 0, text: '{}\n' })).status, 403);
  assert.equal((await s.raw('ga1', 'GET', '/segments')).status, 200);
  const file = path.join(s.data, 'org.json');
  const kept = fs.readFileSync(file);
  fs.rmSync(file);
  assert.equal((await s.raw('ga1', 'GET', '/segments')).status, 503);
  fs.writeFileSync(file, '{"schema":1');
  assert.equal((await s.raw('ga1', 'GET', '/segments')).status, 503);
  fs.writeFileSync(file, kept);
  assert.equal((await s.raw('ga1', 'GET', '/segments')).status, 200);
});

flask('나누다 멈춘 저장 폴더는 받지 않고, 다시 켜면 처음부터 한다. 명단이 틀리면 아무것도 바꾸지 않는다', async (t) => {
  const s = await open(t, { on: false });
  const a1 = s.pc('ga1'); await a1.sync();
  const alpha = await a1.make('알파 수율');
  await s.stop();
  fs.renameSync(path.join(s.data, 'log'), path.join(s.data, 'log.before-org'));
  fs.writeFileSync(path.join(s.data, 'org-unfinished'), '');
  await assert.rejects(s.start(), /옮기다 멈춘 저장 폴더/);
  await s.turnOn();
  assert.deepEqual(await a1.sees(), ['알파 수율']);
  assert.equal(a1.ledger.projects()[0].place.name, '1그룹 A파트');
  assert.ok(alpha);
  const before = fs.readFileSync(path.join(s.data, 'org.json'), 'utf8');
  const bad = (text) => { const f = path.join(s.dir, 'bad.csv'); fs.writeFileSync(f, text); return spawnSync(PYTHON, [path.join(HOME, 'serve.py'), `--config=${s.file}`, 'org', 'people', f], { env: ENV, encoding: 'utf8' }); };
  for (const text of ['이름,부서\n가,나\n', '로그인,그룹,파트,역할\nx,,A파트,담당자\n', '로그인,그룹,파트,역할\nx,1그룹,,파트장\n', '로그인,그룹,파트,역할\nx,1그룹,A파트,대장\n']) { const r = bad(text); assert.notEqual(r.status, 0); assert.match(r.stderr, /칸 이름|번째 줄/); }
  assert.equal(fs.readFileSync(path.join(s.data, 'org.json'), 'utf8'), before);
});
