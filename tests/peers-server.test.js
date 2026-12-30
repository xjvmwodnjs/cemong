'use strict';
// 과제 저장 서버를 우편함으로 쓰기: 본인 번호로만 넣고 읽는지, 두 PC가 서버만으로 묻고 답하는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PROXY, server } = require('./helpers/server');
const { makeOffice } = require('./helpers/peers');
const { ledgerConnection } = require('../scripts/fake-storage');
const { openPost, letterName, LIMITS } = require('../app/main/peers/post');
const { createLedgerCaller } = require('../app/main/integrations/ledgerCall');
const { callApi } = require('../app/main/integrations/httpApi');
const { MAX, MOST } = require('../server/post');

// 앱이 쓰는 바로 그 연결 층으로 부른다
const callAs = (url, login) => {
  const entry = { ...ledgerConnection(`${url}/api/v1`), purpose: 'ledger', headers: { 'x-remote-user': login } };
  return async (name, args) => (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value;
};
const postAs = (url, login) => openPost({ kind: 'api', call: callAs(url, login), where: '과제 장부 저장소' });
const officeOn = (t, s, start) => {
  const office = makeOffice(t, { start });
  return { ...office, pc: (id, login, more) => office.pc(id, { ...more, teamDir: '', integrations: { ledger: { info: () => ({ key: s.url, label: '과제 장부 저장소', ready: true }), call: callAs(s.url, login) } }, api: true }) };
};

test('우편함: 명함, 쪽지, 묶음을 넣고 읽고 치우며, 앱과 서버의 크기 약속이 같다', async (t) => {
  const s = await server(t, PROXY);
  const [ja, na] = [postAs(s.url, 'ja'), postAs(s.url, 'na')];
  assert.deepEqual([MAX.card, MAX.letter, MAX.shelf], [LIMITS.card, LIMITS.letter, LIMITS.shelf]);
  assert.deepEqual(await ja.check(), { ok: true });
  assert.deepEqual(await ja.cards(), []);
  await ja.putCard('uJa', '{"명함":1}'); await na.putCard('uja', '{"명함":2}'); // 대소문자만 다른 번호
  assert.deepEqual((await ja.cards()).map((c) => [c.id, c.text]), [['uJa', '{"명함":1}'], ['uja', '{"명함":2}']]);
  const name = letterName('uJa', randomUUID());
  await ja.put('uja', name, '봉한 글');
  await ja.put('uja', name, '다시 보낸 글');
  assert.deepEqual(await na.names('uja'), [name]);
  assert.equal(await na.read('uja', name), '봉한 글', '같은 이름이 있으면 그대로 둔다');
  await na.drop('uja', name);
  assert.deepEqual([await na.names('uja'), await na.read('uja', name)], [[], null]);
  await ja.putShelf('uJa', 'A'.repeat(LIMITS.shelf));
  assert.equal((await na.shelf('uJa')).length, LIMITS.shelf);
  await ja.putShelf('uJa', ''); await ja.putCard('uJa', '');
  assert.equal(await na.shelf('uJa'), null);
  assert.deepEqual((await na.cards()).map((c) => c.id), ['uja']);
  assert.equal(await na.put('uJa', letterName('uja', randomUUID()), '글'), false, '명함을 거둔 사람에게는 넣지 않는다');
});

test('남의 이름으로 넣거나 남의 칸을 읽을 수 없고, 관리자도 마찬가지다', async (t) => {
  const s = await server(t, { ...PROXY, managers: ['boss'] });
  const mail = (login, body) => s.ask(login, 'POST /mail', { id: '', name: '', text: '', ...body });
  for (const [login, id] of [['ja', 'u1'], ['na', 'u2'], ['boss', 'u9']]) assert.equal((await mail(login, { do: 'card', id, text: '{}' })).status, 200);
  const name = letterName('u1', randomUUID());
  assert.equal((await mail('ja', { do: 'put', id: 'u2', name, text: '글' })).status, 200);
  for (const who of ['da', 'boss']) {
    assert.equal((await mail(who, { do: 'card', id: 'u1', text: '{}' })).status, 403, who);
    assert.equal((await mail(who, { do: 'shelf', id: 'u1', text: 'x' })).status, 403, who);
    assert.equal((await mail(who, { do: 'names', id: 'u2' })).status, 403, who);
    assert.equal((await mail(who, { do: 'read', id: 'u2', name })).status, 403, who);
    assert.equal((await mail(who, { do: 'drop', id: 'u2', name })).status, 403, who);
    assert.equal((await mail(who, { do: 'put', id: 'u2', name: letterName('u1', randomUUID()), text: '거짓' })).status, 403, who);
  }
  assert.equal((await mail('', { do: 'cards' })).status, 401);
  assert.equal((await mail('ja', { do: 'drop', id: 'u2', name })).status, 200, '보낸 사람은 안 읽힌 쪽지를 거둘 수 있다');
  assert.deepEqual((await mail('na', { do: 'names', id: 'u2' })).items, []);
  assert.equal((await s.add('da', 'u1/2026-12.jsonl')).status, 403, '우편함에서 짝지은 번호는 장부에서도 그 사람 것이다');
});

test('이상한 요청과 너무 큰 글은 받지 않고, 폴더 밖에 닿지 않는다', async (t) => {
  const s = await server(t, PROXY);
  const mail = (body) => s.ask('ja', 'POST /mail', body);
  const name = letterName('u1', randomUUID());
  await mail({ do: 'card', id: 'u1', name: '', text: '{}' });
  for (const body of [{}, { do: 'constructor' }, { do: 'card', id: '../x', text: 'x' }, { do: 'card', id: 'u1' }, { do: 'put', id: 'u1', name: '../../people.json', text: 'x' }, { do: 'put', id: 'u1', name, text: '' }, { do: 'put', id: ['u1'], name, text: 'x' }, { do: 'read', id: 'u1', name: 'x' }, { do: 'open', id: '' }]) assert.equal((await mail(body)).status, 400, JSON.stringify(body));
  assert.equal((await mail({ do: 'card', id: 'u1', text: 'x'.repeat(MAX.card + 1) })).status, 413);
  assert.equal((await mail({ do: 'put', id: 'u1', name, text: 'x'.repeat(MAX.letter + 1) })).status, 413);
  assert.equal((await mail({ do: 'put', id: 'u404', name, text: 'x' })).status, 409);
  assert.equal(fs.existsSync(path.join(s.data, 'post', 'box', 'u404')), false);
});

test('칸이 가득 차면 나중에 다시 넣으라고 답하고, 여럿이 한꺼번에 넣어도 상한을 넘지 않는다', async (t) => {
  const s = await server(t, PROXY);
  const people = ['ja', 'na', 'da', 'ra'];
  for (const [i, login] of people.entries()) await postAs(s.url, login).putCard(`u${i}`, '{}');
  const box = path.join(s.data, 'post', 'box', 'u0');
  fs.mkdirSync(box, { recursive: true });
  for (let n = 0; n < MOST - 2; n += 1) fs.writeFileSync(path.join(box, letterName('u9', randomUUID())), 'x');
  const put = (i, name = letterName(`u${i}`, randomUUID())) => postAs(s.url, people[i]).put('u0', name, '글');
  const kept = letterName('u1', randomUUID());
  assert.equal(await put(1, kept), true);
  const all = await Promise.all([1, 2, 3, 1, 2, 3].map((i) => put(i)));
  assert.deepEqual(all.sort(), ['full', 'full', 'full', 'full', 'full', true]);
  assert.equal(fs.readdirSync(box).length, MOST);
  assert.equal(await put(1, kept), true, '이미 넣은 것을 다시 보내면 가득 찼어도 된 것이다');
  assert.equal((await postAs(s.url, 'na').names('u1')).length, 0);
});

test('요청이 너무 많다고 거절당한 것을 우편함이 가득 찬 것으로 읽지 않는다', async () => {
  const answer = (status) => openPost({ kind: 'api', call: async () => { throw Object.assign(new Error('x'), { status }); } }).put('u1', letterName('u2', randomUUID()), '글');
  assert.deepEqual([await answer(409), await answer(423)], [false, 'full']);
  for (const status of [429, 500, 403]) await assert.rejects(answer(status), { status });
});

test('명함이 많으면 나눠 주고, 오래된 쪽지는 치우고, 누가 물어보는지는 접속 기록에 없다', async (t) => {
  const s = await server(t, PROXY);
  await s.add('ja', 'u0a1/2026-12.jsonl');
  const cards = path.join(s.data, 'post', 'cards');
  fs.mkdirSync(cards, { recursive: true });
  for (let n = 0; n < 60; n += 1) fs.writeFileSync(path.join(cards, `u${100 + n}.json`), `"${'가'.repeat(10000)}"`);
  fs.writeFileSync(path.join(cards, 'desktop.ini'), 'x');
  const got = await postAs(s.url, 'ja').cards();
  assert.deepEqual([got.length, new Set(got.map((c) => c.id)).size, got[0].id, got.at(-1).id], [60, 60, 'u100', 'u159']);
  await s.close();
  const [oldOne, newOne] = [letterName('u1', randomUUID()), letterName('u1', randomUUID())];
  const box = path.join(s.data, 'post', 'box', 'u100');
  fs.mkdirSync(box, { recursive: true });
  for (const n of [oldOne, newOne]) fs.writeFileSync(path.join(box, n), 'x');
  fs.utimesSync(path.join(box, oldOne), new Date(Date.now() - 40 * 86400000), new Date(Date.now() - 40 * 86400000));
  const again = await server(t, PROXY, s.dir);
  assert.deepEqual(await postAs(again.url, 'na').names('u100'), [newOne]);
  await again.ask('na', 'POST /mail', { do: 'names', id: 'u0a1' });
  await again.close();
  const log = fs.readdirSync(path.join(s.data, 'access')).map((f) => fs.readFileSync(path.join(s.data, 'access', f), 'utf8')).join('');
  assert.match(log, /POST \/segment\/append\t200/);
  assert.doesNotMatch(log, /POST \/mail\t200/);
  assert.match(log, /POST \/mail\t403/);
});

test('공유 폴더 없이 서버만으로도 두 PC가 묻고 답하고, 꺼진 PC의 맡겨 둔 자료를 읽는다', async (t) => {
  const s = await server(t, PROXY);
  const office = officeOn(t, s);
  const a = office.pc('ua00000001', 'ja', { alias: '설계 담당' });
  const b = office.pc('ub00000002', 'na', { alias: '공정 담당' });
  for (const p of [a, b]) { p.config.ledger.store = 'api'; p.app.settingsChanged(); }
  b.feed('알파 주간 보고', '알파 과제 수율이 88%에서 92%로 올랐다. 담당 김하늘 010-1234-5678');
  await b.tick(); await a.tick(); await b.tick({ people: 0 });
  assert.equal(a.app.status().on, true);
  assert.equal(b.peers.share.putTopic({ words: '알파', all: true, away: true, on: true }).ok, true);
  const r = await a.peers.ask({ to: 'ub00000002', text: '알파 수율 어떻게 됐어?' });
  assert.equal(r.ok, true, r.error);
  await b.tick(); await a.tick();
  const got = a.peers.find(r.item.id).to[0];
  assert.deepEqual([got.state, got.by], ['found', 'auto']);
  assert.match(got.items[0].text, /88%에서 92%/);
  const all = fs.readdirSync(path.join(s.data, 'post'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');
  assert.ok(all.length > 500);
  assert.doesNotMatch(all, /수율|92%|하늘/, '서버에는 읽을 수 있는 글이 없다');
  b.quit(true); // PC를 끔
  await a.tick({ people: 0 });
  const off = await a.peers.ask({ to: 'ub00000002', text: '알파 수율 알려줘' });
  await a.tick();
  const shelf = a.peers.find(off.item.id).to[0];
  assert.deepEqual([shelf.state, shelf.by], ['sent', 'shelf'], '맡겨 둔 것에서 먼저 답하고, 쪽지는 켜질 때까지 기다린다');
  assert.match(shelf.items[0].text, /92%/);
});

test('물어본 사람이 그사이 기능을 꺼도 다른 사람과 주고받는 일은 막히지 않는다', async (t) => {
  const s = await server(t, PROXY);
  const office = officeOn(t, s);
  const [a, b, c] = [['ua00000001', 'ja', '설계 담당'], ['ub00000002', 'na', '공정 담당'], ['uc00000003', 'da', '품질 담당']].map(([id, login, alias]) => office.pc(id, login, { alias }));
  for (const p of [a, b, c]) { p.config.ledger.store = 'api'; p.app.settingsChanged(); await p.tick(); }
  for (const p of [a, b, c]) await p.tick({ people: 0 });
  await a.peers.ask({ to: 'ub00000002', text: '베타 일정 알려줘' });
  await b.tick();
  await a.peers.withdraw();
  a.quit(true);
  assert.equal((await b.peers.answer(b.peers.got()[0].id, { said: '다음 주예요' })).ok, true);
  const r = await b.peers.ask({ to: 'uc00000003', text: '감마 일정 알려줘' });
  await b.tick();
  assert.equal(b.peers.status().error, '');
  assert.equal(r.item.to[0].state, 'sent');
  await c.tick();
  assert.equal(c.peers.got().length, 1);
  await c.peers.withdraw();
  const gone = await b.peers.ask({ to: 'uc00000003', text: '감마 말고 델타' });
  await b.tick();
  assert.equal(b.peers.find(gone.item.id).to[0].state, 'gone');
});

test('우편함이 없는 옛 연결이면 장부는 그대로 되고, 동료 기능은 무엇을 해야 하는지 말한다', async (t) => {
  const entry = { id: 'team_ledger', label: '과제 장부 저장소', purpose: 'ledger', binding: 'x' };
  const states = new Map([['team_ledger', { entry, list: [{ name: 'info' }] }]]);
  const ledger = createLedgerCaller({ states: () => states, enabled: () => true, ready: () => true, build: (_s, tool) => ({ run: async () => ({ text: tool.name }) }) });
  assert.deepEqual(await ledger.call('info', {}), { text: 'info' });
  await assert.rejects(ledger.call('mail', {}), /우편함\(mail\)이 없어.*align\.cmd apply/);
  const office = makeOffice(t);
  const a = office.pc('ua00000001', { alias: '설계 담당', teamDir: '', integrations: { ledger } });
  a.config.ledger.store = 'api'; a.app.settingsChanged();
  await a.tick();
  assert.match(a.app.status().why || a.app.status().error, /align\.cmd apply/);
  // 연결은 새것인데 서버가 옛 판이면 그런 길이 없다
  const old = openPost({ kind: 'api', call: async () => { throw Object.assign(new Error('없는 길'), { status: 404 }); }, where: '' });
  assert.match((await old.check()).error, /서버를 새 판으로/);
});
