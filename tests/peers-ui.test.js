'use strict';
// 동료 화면(카카오톡처럼 찾고, 방에서 묻고 답하기). 진짜 우편함에 이어 두고 화면만 흉내 낸다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { two, alpha, makeOffice } = require('./helpers/peers');
const { createMiniDom } = require('./helpers/minidom');
const { registerPeersIpc } = require('../app/main/peers/ipc');
const { createFind } = require('../app/main/find');
const R = require('../app/renderer/team/peers-rooms');

const TEAM = path.join(__dirname, '..', 'app', 'renderer', 'team');
const FILES = [...fs.readFileSync(path.join(TEAM, 'index.html'), 'utf8').matchAll(/<script src="((?:\.\.\/shared\/seek|ledger-ui|peers[\w-]*)\.js)"/g)].map((m) => m[1]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, run) => { for (let i = 0; i < 150; i += 1) { const v = run(); if (v) return v; await wait(20); } return assert.fail(what); };

// 한 PC의 동료 화면
async function screen(pc, { person = true } = {}) {
  const { doc, ui } = createMiniDom();
  Object.assign(ui, { createMascotController: () => ({ setState() {}, destroy() {} }), showToast: (slot, text) => toasts.push(text) });
  const toasts = [];
  for (const [tag, id] of [['div', 'peers'], ['section', 'view-peers'], ['button', 'tab-peers'], ['div', 'toastSlot']]) doc.body.appendChild(ui.el(tag, { id }));
  doc.getElementById('view-peers').hidden = false;
  const on = new Map();
  const opened = [];
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: pc.app, bus: pc.bus, ask: (text) => opened.push(['ask', text]), show: (at) => opened.push(['show', at]) });
  const call = (name) => async (p) => structuredClone(await on.get(`peers:${name}`)(structuredClone(p)));
  const peers = Object.fromEntries([...on.keys()].map((k) => [k.slice(6), call(k.slice(6))]));
  peers.accept = (id, number) => call('accept')({ id, number });
  const settings = { get: async () => ({ ok: true, item: structuredClone(pc.config) }), set: async (p) => { Object.assign(pc.config.team, p.team); pc.app.settingsChanged(); return { ok: true, item: structuredClone(pc.config) }; } };
  const window = { CEmongUI: ui, cemong: { peers, settings, ledger: {}, on() {}, app: {} }, addEventListener() {}, innerWidth: 1100, innerHeight: 760 };
  const context = vm.createContext({ window, document: doc, CSS: { escape: (x) => x }, setTimeout, clearTimeout, structuredClone, console });
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(TEAM, f), 'utf8'), context, { filename: f });
  const box = doc.getElementById('peers');
  await window.CEmongLedger.peers.show();
  const s = {
    box, toasts, opened, window, doc, text: () => box.textContent,
    rows: () => box.querySelectorAll('.pk-row').map((b) => b.querySelector('b').textContent),
    row: (name) => { const b = box.querySelectorAll('.pk-row').find((x) => x.querySelector('b').textContent.includes(name)); assert.ok(b, `"${name}" 줄이 없음: ${box.textContent}`); b.click(); },
    tab: (name) => box.querySelectorAll('.pk-tab').find((b) => b.textContent.startsWith(name)).click(),
    find: (word) => { const i = box.querySelector('.pk-find'); i.value = word; i.dispatch('input'); return i; },
    type: (text) => { const i = box.querySelector('.pk-input'); i.value = text; i.dispatch('input'); return i; },
    msgs: () => box.querySelectorAll('.pk-msg').map((m) => [m.classList.contains('is-mine') ? '나' : '상대', m.querySelector('.pk-bubble').textContent]),
    press: (label) => { const b = [...doc.body.querySelectorAll('button')].reverse().find((x) => x.textContent.startsWith(label)); assert.ok(b, `"${label}" 단추가 없음`); b.click(); },
    refresh: async () => { await window.CEmongPeers.reload(); }
  };
  if (person) s.tab('동료');
  return s;
}

test('동료 찾기: 별명, 맡은 일, 초성, 적는 중인 글자로 찾고 별명에 맞은 사람이 먼저 나온다', () => {
  const people = [
    { id: '1', alias: '품질 담당', role: '공정 불량 분석', notes: [], number: '1111-2222' },
    { id: '2', alias: '공정 담당', role: '알파 수율', notes: [{ title: '휴가', text: '금요일까지' }], number: '3333-4444' },
    { id: '3', alias: 'Mask Lab', role: '', notes: [], number: '5555-6666' }
  ];
  const names = (q) => R.findPeople(people, q).map((p) => p.alias);
  assert.deepEqual(names(''), people.map((p) => p.alias));
  assert.deepEqual(names('공정'), ['공정 담당', '품질 담당']);
  assert.deepEqual(names('ㄱㅈ'), ['공정 담당', '품질 담당']);
  assert.deepEqual(names('ㅍㅈㄷㄷ'), ['품질 담당']);
  assert.deepEqual(names('공저'), ['공정 담당', '품질 담당'], '받침을 적기 전');
  assert.deepEqual(names('공ㅈ'), ['공정 담당', '품질 담당']);
  assert.deepEqual(names('알파 공정'), ['공정 담당']);
  assert.deepEqual(names('mask'), ['Mask Lab']);
  assert.deepEqual(names('휴가'), ['공정 담당']);
  assert.deepEqual(names('3333'), ['공정 담당']);
  assert.deepEqual(names('고저'), [], '가운데 글자는 그대로 맞아야 한다');
  assert.deepEqual(names('없는말'), []);
});

test('방 모으기: 사람마다 한 방, 모두에게는 따로, 답은 온 때에 놓고 떨어져 있으면 무엇에 한 답인지 붙인다', () => {
  const at = (m) => `2026-12-24T09:${String(m).padStart(2, '0')}:00.000Z`;
  const people = [{ id: 'b', alias: '공정 담당', notes: [] }, { id: 'c', alias: '품질 담당', notes: [] }];
  const sent = [
    { id: 'q2', q: '둘째', wide: false, at: at(5), fresh: false, to: [{ peer: 'b', alias: '옛 별명', state: 'sent' }] },
    { id: 'q1', q: '첫째', wide: false, at: at(1), fresh: true, to: [{ peer: 'b', alias: '옛 별명', state: 'found', by: 'person', when: at(9), said: '늦은 답', items: [] }] },
    { id: 'q3', q: '모두?', wide: true, at: at(3), fresh: false, to: [{ peer: 'b', alias: '공정 담당', state: 'sent' }, { peer: 'c', alias: '품질 담당', state: 'found', when: at(4), items: [{ title: '알파', text: '92%' }] }] }
  ];
  const got = [{ id: 'g1', peer: 'gone', alias: '떠난 동료', q: '알려 줘', at: at(2), state: 'waiting' }, { id: 'g2', peer: 'b', alias: '공정 담당', q: '출하일', at: at(6), done: at(7), state: 'answered', by: 'person', said: '1/3' }];
  const rooms = R.roomsOf({ people, sent, got });
  assert.deepEqual(rooms.map((r) => [r.id, r.alias, r.unread]), [['b', '공정 담당', 1], ['all', '모두에게', 0], ['gone', '떠난 동료', 1]]);
  assert.deepEqual(rooms[0].events.map((e) => [e.kind, e.id, Boolean(e.quote)]), [['ask', 'q1', false], ['ask', 'q2', false], ['asked', 'g2', false], ['replied', 'g2', false], ['answer', 'q1', true]]);
  assert.equal(R.lastText(rooms[0]), '늦은 답');
  assert.equal(R.lastText(rooms[1]), '품질 담당: 자료 · 알파');
  assert.deepEqual(R.findTalks(rooms, '92%').map((x) => [x.room.id, x.event.kind]), [['all', 'answer']]);
  assert.equal(R.tintOf('b'), R.tintOf('b'));
  assert.deepEqual(R.roomsOf({}), []);
});

test('맡은 일: 프로필에 적으면 동료에게 별명 밑에 보이고, 그 말로 찾고 부를 수 있다', async (t) => {
  const { a, b } = await two(t);
  b.config.pet.character = 'cat';
  const mine = await screen(b);
  assert.match(mine.text(), /맡은 일을 적어 두면/);
  mine.row('공정 담당');
  mine.press('프로필 고치기');
  await until('고치는 창', () => mine.doc.querySelector('.sheet'));
  const [, job] = mine.doc.querySelector('.sheet').querySelectorAll('input');
  job.value = '알파 수율, 식각 조건 010-1234-5678';
  mine.press('저장');
  await until('창이 닫힘', () => !mine.doc.querySelector('.sheet'));
  assert.match(mine.text(), /알파 수율, 식각 조건/);
  assert.doesNotMatch(mine.text(), /1234/, '연락처는 빠진다');
  await b.tick(); await a.tick({ people: 0 });
  const [p] = a.peers.people.list();
  assert.match(p.role, /^알파 수율/);
  assert.equal(p.look, 'cat');
  assert.deepEqual(a.peers.people.match('식각 담당').map((x) => x.alias), ['공정 담당'], '맡은 일로 부르기');
  assert.deepEqual(a.peers.people.match('설비 담당'), []);
  const s = await screen(a);
  s.find('식각');
  assert.deepEqual(s.rows(), ['공정 담당', '"식각" 모두에게 물어보기']);
  assert.match(s.box.querySelector('.pk-row img')?.getAttribute('src') || '', /cat\/idle\.webp$/);
  // 비우면 사라진다. 알려 둔 것 목록에는 섞이지 않는다
  assert.equal((await mine.window.cemong.peers.all({})).notes.length, 0);
  assert.equal((await mine.window.cemong.peers.setRole({ text: ' ' })).ok, true);
  assert.equal((await mine.window.cemong.peers.all({})).role, '');
  assert.equal((await mine.window.cemong.peers.setRole({ text: ' ' })).ok, true, '없는 것을 또 비워도 된다');
});

test('맡은 일: 옛 판에서 같은 제목으로 길게 적어 둔 글은 숨기거나 덮지 않는다', async (t) => {
  const { a, b } = await two(t);
  const long = '알파 수율\n장비 조건은 월요일에 바뀐다';
  b.peers.share.putNote({ title: '맡은 일', text: long });
  assert.equal(b.peers.share.setRole('식각 조건').ok, true);
  assert.deepEqual(b.peers.share.notes().map((n) => n.text).sort(), [long, '식각 조건'].sort());
  await b.tick(); await a.tick({ people: 0 });
  const [p] = a.peers.people.list();
  assert.equal(p.role, '식각 조건');
  const mine = await screen(b, { person: false });
  assert.deepEqual((await mine.window.cemong.peers.all({})).notes.map((n) => n.text), [long]);
  b.peers.share.setRole('');
  assert.deepEqual(b.peers.share.notes().map((n) => n.text), [long]);
});

test('방에서 묻기: 찾아서 누르고 엔터를 치면 말풍선이 생기고, 답이 오면 그 밑에 붙는다', async (t) => {
  const { a, b } = await two(t);
  b.feed('알파 주간 보고', '알파 과제 수율이 92%로 올랐다.');
  alpha(b);
  const s = await screen(a);
  const find = s.find('ㄱㅈ');
  find.dispatch('keydown', { key: 'Enter' });
  assert.match(s.box.querySelector('.pk-head').textContent, /공정 담당/);
  s.type('').dispatch('keydown', { key: 'Enter' });
  assert.match(s.toasts.at(-1), /무엇을 물어볼지/);
  await wait(5);
  const input = s.type('알파 수율이 얼마야?');
  input.dispatch('keydown', { key: 'Enter', isComposing: true });
  input.dispatch('keydown', { key: 'Enter', shiftKey: true });
  assert.deepEqual(s.msgs(), [], '글자를 짜는 중이거나 줄 바꿈이면 보내지 않는다');
  input.dispatch('keydown', { key: 'Enter' });
  await until('내 말풍선', () => s.msgs().length === 1);
  assert.deepEqual(s.msgs(), [['나', '알파 수율이 얼마야?']]);
  assert.equal(input.value, '');
  s.type('다음에 물어볼 것'); // 적는 중에 답이 온다
  await b.tick(); await a.tick();
  await s.refresh();
  assert.equal(s.msgs().length, 2);
  assert.match(s.msgs()[1][1], /알파 주간 보고.*92%/);
  assert.match(s.text(), /허락해 둔 자료에서 찾았어/);
  assert.equal(s.box.querySelector('.pk-input').value, '다음에 물어볼 것', '적던 글은 그대로다');
  assert.equal(a.peers.sent()[0].fresh, false, '보고 있으면 읽은 것이 된다');
  s.press('본인에게도 물어보기');
  assert.equal(s.box.querySelector('.pk-input').value, '알파 수율이 얼마야?');
  assert.equal(s.box.querySelector('.pk-only').querySelector('input').checked, true);
  // 못 보내면 적은 글을 돌려주고, 그 사이에 새로 적은 글은 덮지 않는다
  const real = s.window.cemong.peers.ask;
  let fail = null;
  s.window.cemong.peers.ask = () => new Promise((r) => { fail = () => r({ ok: false, error: '아직 안 돼.' }); });
  s.press('물어보기');
  assert.equal(s.box.querySelector('.pk-input').value, '');
  fail(); await until('돌려받은 글', () => s.box.querySelector('.pk-input').value === '알파 수율이 얼마야?');
  assert.equal(s.box.querySelector('.pk-only').querySelector('input').checked, true);
  assert.match(s.toasts.at(-1), /아직 안 돼/);
  await wait(5);
  s.press('물어보기'); s.type('새로 적은 글');
  fail(); await wait(20);
  assert.equal(s.box.querySelector('.pk-input').value, '새로 적은 글');
  // 못 보낸 질문은 버리지 않고 위에 남긴다. 누르면 적던 글과 자리를 바꾼다
  assert.match(s.box.querySelector('.pk-re').textContent, /못 보낸 질문 외 1개: 알파 수율이 얼마야/);
  s.press('다시 적기');
  assert.equal(s.box.querySelector('.pk-input').value, '알파 수율이 얼마야?');
  assert.equal(s.box.querySelector('.pk-only').querySelector('input').checked, true);
  assert.match(s.box.querySelector('.pk-re').textContent, /적던 질문 외 1개: 다음에 물어볼 것/, '앞서 비켜 준 것도 남아 있다');
  await wait(5); s.press('다시 적기'); await wait(5); s.press('다시 적기');
  assert.equal(s.box.querySelector('.pk-input').value, '새로 적은 글', '누를 때마다 돌아가며 나온다');
  s.window.cemong.peers.ask = real;
  s.type('알파 수율이 얼마야?');
  // 다른 방에 갔다 와도 방마다 적던 글이 남는다
  s.find(''); s.row('모두에게'); s.type('모두에게 적던 글');
  s.row('공정 담당');
  assert.equal(s.box.querySelector('.pk-input').value, '알파 수율이 얼마야?');
  s.row('모두에게');
  assert.equal(s.box.querySelector('.pk-input').value, '모두에게 적던 글');
  assert.equal(s.box.querySelector('.pk-write-tools').classList.contains('hidden'), true, '모두에게는 본인 답을 청하지 않는다');
});

test('방에서 답하기: 보낼 글을 먼저 보여 주고, 고치면 다시 보여 준 뒤에만 보낸다', async (t) => {
  const { a, b } = await two(t);
  b.feed('알파 출하 계획', '알파 출하일은 1월 3일이다.');
  const { item } = await a.peers.ask({ to: ['ub00000002'], text: '알파 출하일이 언제야?' });
  await b.tick();
  const s = await screen(b, { person: false });
  assert.deepEqual(s.rows(), ['설계 담당'], '기다리는 질문이 있으면 대화 목록부터 보인다');
  s.window.CEmongLedger.peers.go({ what: 'got', id: item.id }); // 말풍선의 "답할래"
  await s.refresh();
  await until('답하는 칸', () => s.box.querySelector('.pk-re'));
  s.type('1/3이야. 010-1234-5678로 연락 줘').dispatch('keydown', { key: 'Enter' });
  const peek = await until('미리 보기', () => { const p = s.box.querySelector('.pr-peek'); return p && !p.classList.contains('hidden') && p; });
  assert.match(peek.textContent, /설계 담당에게 이렇게 보여.*1\/3이야/);
  assert.doesNotMatch(peek.textContent, /1234/);
  assert.equal(b.peers.got()[0].state, 'waiting', '보여 주기만 했다');
  s.type('1월 3일이야');
  assert.equal(s.box.querySelector('.pr-peek').classList.contains('hidden'), true, '고치면 다시 보여 준다');
  s.press('보낼 글 보기');
  await until('다시 미리 보기', () => !s.box.querySelector('.pr-peek').classList.contains('hidden'));
  s.press('이대로 보내기');
  await until('답한 말풍선', () => s.msgs().length === 2);
  assert.deepEqual(s.msgs()[1], ['나', '1월 3일이야']);
  assert.equal(s.box.querySelector('.pk-re'), null, '묻는 칸으로 돌아온다');
  await a.tick();
  const back = await screen(a);
  back.row('공정 담당');
  assert.deepEqual(back.msgs().map((m) => m[1]), ['알파 출하일이 언제야?', '1월 3일이야']);
});

test('답하는 사이에 마음이 바뀌어도: 그만두면 바로 적을 수 있고, 늦게 온 준비는 지금 칸을 바꾸지 않는다', async (t) => {
  const { a, b } = await two(t);
  for (const text of ['첫 질문이야', '둘째 질문이야']) await a.peers.ask({ to: ['ub00000002'], text });
  await b.tick();
  const s = await screen(b, { person: false });
  s.row('설계 담당');
  const api = s.window.cemong.peers; const real = { answer: api.answer, suggest: api.suggest };
  const input = () => s.box.querySelector('.pk-input');
  // 준비가 오기 전에 다른 방에 갔다 온다
  let ready = null;
  api.suggest = (id) => new Promise((r) => { ready = async () => r(await real.suggest(id)); });
  s.press('답하기'); s.tab('동료'); s.row('모두에게'); s.row('설계 담당');
  await ready(); await wait(20);
  assert.equal(s.box.querySelector('.pk-re'), null, '묻는 칸 그대로다');
  api.suggest = real.suggest;
  s.press('답하기');
  await until('답하는 칸', () => s.box.querySelector('.pk-re'));
  s.type('확인해 볼게'); s.press('보낼 글 보기');
  await until('미리 보기', () => !s.box.querySelector('.pr-peek').classList.contains('hidden'));
  let sent = null;
  api.answer = (v) => (v.peek ? real.answer(v) : new Promise((r) => { sent = async () => r(await real.answer(v)); }));
  s.press('이대로 보내기');
  assert.equal(input().readOnly, true);
  input().dispatch('keydown', { key: 'Escape' });
  assert.equal(input().readOnly, false, '그만두면 바로 적을 수 있다');
  s.type('그런데 하나 물어볼게');
  await sent(); await until('답한 말풍선', () => s.msgs().length === 3);
  assert.equal(input().value, '그런데 하나 물어볼게');
  assert.equal(input().readOnly, false);
  // 답을 보내는 중에 다른 질문의 "답하기"로 옮겨도 바로 적을 수 있다
  await a.peers.ask({ to: ['ub00000002'], text: '셋째 질문이야' }); await b.tick(); await s.refresh();
  const replies = () => s.box.querySelectorAll('button').filter((x) => x.textContent === '답하기');
  replies()[0].click(); await until('답하는 칸', () => s.box.querySelector('.pk-re') && s.box.querySelector('.pk-write').classList.contains('is-reply'));
  s.type('이것도 볼게'); s.press('보낼 글 보기'); await until('미리 보기', () => !s.box.querySelector('.pr-peek').classList.contains('hidden'));
  s.press('이대로 보내기'); assert.equal(input().readOnly, true); replies().at(-1).click();
  await until('바뀐 답하는 칸', () => input().readOnly === false && s.box.querySelector('.is-reply')); s.type('다음 답을 적는 중');
  await sent(); await wait(30); assert.equal(input().value, '다음 답을 적는 중'); assert.equal(input().readOnly, false);
});

test('막힌 때: 확인 번호가 바뀐 사람과 떠난 사람에게는 적는 칸 대신 까닭을 보이고, 기다리던 질문이 없어지면 묻는 칸으로 돌아온다', async (t) => {
  const { office, a, b } = await two(t);
  await a.peers.ask({ to: ['ub00000002'], text: '알파 수율' });
  b.quit();
  const again = office.pc('ub00000002', { alias: '공정 담당' }); // PC를 새로 깔았다
  await again.tick(); await again.peers.takeOver(); await a.tick({ people: 0 });
  const s = await screen(a);
  s.row('공정 담당');
  assert.match(s.box.querySelector('.pk-pins').textContent, /확인 번호가 바뀌었어/);
  assert.equal(s.box.querySelector('.pk-write-line').classList.contains('hidden'), true);
  s.press('본인이 맞대');
  await until('다시 이어짐', () => !s.box.querySelector('.pk-write-line').classList.contains('hidden'));
  again.config.capabilities.peers = false; again.app.settingsChanged(); again.app.get();
  await until('명함을 거둠', () => office.cards().length === 1);
  await a.tick({ people: 0 }); await s.refresh();
  assert.match(s.text(), /지금은 목록에 없는 동료야/);
  assert.match(s.box.querySelector('.pk-stop').textContent, /지금은 물어볼 수 없어/);
  assert.equal(s.msgs().length, 1, '나눈 이야기는 남는다');
});

test('모두 찾기: 동료와 나눈 이야기도 나오고, 누르면 그 방으로 간다', async (t) => {
  const { a, b } = await two(t);
  b.feed('알파 주간 보고', '알파 과제 수율이 92%로 올랐다.');
  alpha(b); b.peers.share.setRole('알파 장비');
  await b.tick(); await a.tick({ people: 0 });
  const { item } = await a.peers.ask({ to: ['ub00000002'], text: '알파 수율 알려 줘' });
  await b.tick(); await a.tick();
  const found = createFind({ store: a.store, peers: a.app }).find('알파').groups.find((g) => g.id === 'peers');
  assert.deepEqual(found.items.map((x) => [x.what, x.id]).sort(), [['peer', 'ub00000002'], ['sent', item.id]]);
  a.config.capabilities.peers = false; a.app.settingsChanged();
  assert.equal(createFind({ store: a.store, peers: a.app }).find('알파').groups.some((g) => g.id === 'peers'), false);
  a.config.capabilities.peers = true; a.app.settingsChanged();
  const s = await screen(a);
  await s.window.cemong.peers.open({ what: 'sent', id: item.id });
  assert.deepEqual(s.opened, [['show', { what: 'sent', id: item.id }]]);
  await s.window.cemong.peers.open({ what: '<이상한 값>', id: {} });
  assert.equal(s.opened[1][1].what, '');
  s.window.CEmongLedger.peers.go({ what: 'sent', id: item.id });
  await s.refresh();
  assert.ok(s.box.querySelectorAll('.is-here').length);
});

test('120명이 있어도 목록을 바로 그리고, 옛 판의 명함은 별명 첫 글자로 보인다', async (t) => {
  const office = makeOffice(t);
  const a = office.pc('ua00000001', { alias: '설계 담당' });
  const s = await screen(a);
  assert.match(s.text(), /아직 동료 기능을 켠 사람이 없어/);
  const many = Array.from({ length: 120 }, (_, i) => ({ id: `u${i}`, alias: `공정 ${i}`, role: i % 2 ? '알파' : '', notes: [], number: '', changed: false, twin: false, look: '' }));
  const P = s.window.CEmongPeers;
  const all = P.S.data;
  s.window.cemong.peers.all = async () => ({ ...all, people: many, sent: [], got: [] });
  const from = performance.now();
  await s.refresh();
  assert.equal(s.rows().length, 122);
  s.find('ㄱㅈ 11');
  assert.ok(s.rows().length < 20);
  assert.ok(performance.now() - from < 1500);
  assert.equal(s.box.querySelector('.pk-row').querySelector('.pk-face').textContent, '공');
});
