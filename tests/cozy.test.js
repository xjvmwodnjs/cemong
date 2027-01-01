'use strict';
// 되돌리기, 옷장, 놀이와 쉬기, 습관 알아채기, 마음 엽서
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCozy } = require('./helpers/cozy');
const { createBubblePress } = require('../app/main/bubblePress');
const { createPlay } = require('../app/main/care/play');
const postcard = require('../app/main/care/postcard');
const { WARDROBE, DRESSES, wear } = require('../app/assets/characters/catalog');
const { KEY } = require('../app/main/proactive/habits');

test('되돌리기: 지운 할 일, 바꾼 마감, 끝낸 일이 그대로 돌아온다', async () => {
  const { store, undo, tell, changed } = makeCozy();
  const t = store.todos.add({ title: '고객A 로그 회신', due: '2026-12-29T01:00:00.000Z', customer: '고객A' });
  const before = store.todos.get(t.id);
  undo.during(() => store.todos.remove(t.id)); assert.equal(store.todos.get(t.id), undefined);
  assert.match((await tell('방금 거 되돌려 줘')).content, /"고객A 로그 회신"을 다시 넣었어/);
  assert.deepEqual(store.todos.get(t.id), before); assert.deepEqual(changed, ['todo']);
  const { undo: moved } = undo.during(() => store.todos.update(t.id, { due: null })); assert.equal(undo.run(moved).ok, true); assert.equal(store.todos.get(t.id).due, before.due);
  const { undo: done } = undo.during(() => store.todos.update(t.id, { status: 'done' })); assert.match(undo.run(done).did[0], /다시 남은 할 일로/); assert.deepEqual(store.todos.get(t.id), before);
});

test('되돌리기: 그 뒤에 또 바뀐 칸은 건드리지 않고, 30분이 지나면 못 되돌린다', () => {
  const { store, undo, pass } = makeCozy();
  const t = store.todos.add({ title: '자료 정리' });
  const { undo: first } = undo.during(() => store.todos.update(t.id, { title: '자료 모으기', note: '표' }));
  store.todos.update(t.id, { title: '자료 보내기' });
  undo.run(first); assert.equal(store.todos.get(t.id).title, '자료 보내기'); assert.equal(store.todos.get(t.id).note, '');
  const { undo: late } = undo.during(() => store.todos.remove(t.id)); pass(31 * 60000);
  assert.deepEqual([undo.run(late).ok, store.todos.get(t.id)], [false, undefined]);
});

test('되돌리기: 먹인 자료와 기억도 되살리고, 전부 지우기는 되돌리지 않는다', () => {
  const { store, undo } = makeCozy();
  const f = store.feeds.add({ title: '점검 메모', source: 'test', kind: 'text', text: '보정값 확인' }); const row = store.feeds.get(f.id);
  const { undo: back } = undo.during(() => store.feeds.remove(f.id)); assert.equal(undo.run(back).ok, true); assert.deepEqual(store.feeds.get(f.id), row);
  assert.equal(store.feeds.list({ query: '보정값', limit: 5 }).length, 1);
  const { undo: gone } = undo.during(() => store.feeds.remove(f.id)); store.wipe(); assert.equal(undo.run(gone).ok, false); assert.equal(store.feeds.get(f.id), undefined);
  // 말이 끝나기 전에 전부 지워도, 그 말이 지운 것이 되살아나지 않는다
  const secret = store.todos.add({ title: '남기지 않을 일' }); const settle = undo.begin(); store.todos.remove(secret.id); store.wipe(); assert.equal(settle(), ''); assert.equal(undo.run().code, 'none'); assert.equal(store.todos.get(secret.id), undefined);
  // 넣은 뒤에 고친 것은 통째로 지우지 않는다
  const added = undo.during(() => store.todos.add({ title: '처음 적은 일' })); store.todos.update(added.result.id, { note: '나중에 적은 메모' });
  const kept = undo.run(added.undo); assert.equal(kept.ok, false); assert.match(kept.error, /그대로 뒀어/); assert.equal(store.todos.get(added.result.id).note, '나중에 적은 메모');
  const plain = undo.during(() => store.memories.add({ text: '그대로인 기억', kind: 'fact' })); assert.equal(undo.run(plain.undo).ok, true); assert.equal(store.memories.get(plain.result.id), undefined);
});

test('되돌리기: 다른 시스템에 보낸 일과 창에서 한 일은 되돌렸다고 하지 않는다', async () => {
  const { store, undo, tell } = makeCozy({ riskOf: (name) => (name === 'erp_write' ? 'external' : 'personal') });
  const t = store.todos.add({ title: '예전 일' }); undo.during(() => store.todos.remove(t.id));
  const end = undo.begin(); undo.saw({ type: 'tool', name: 'erp_write', status: 'done' }); end();
  const answer = await tell('방금 거 취소해 줘'); assert.match(answer.content, /내가 되돌릴 수 없어/); assert.equal(store.todos.get(t.id), undefined);
  assert.deepEqual(answer.chips.map((c) => c.say), ['그 전에 한 거 되돌려 줘']); await tell(answer.chips[0].say); assert.ok(store.todos.get(t.id));
  const none = undo.begin(); undo.saw({ type: 'tool', name: 'erp_write', status: 'failed' }); assert.equal(none(), '');
});

test('되돌리기: 무엇을 취소하라는지 모르는 말은 AI에게 넘기고, 스스로 바뀐 것은 담지 않는다', async () => {
  const { store, undo, tell } = makeCozy();
  assert.equal(await tell('회의 취소해 줘'), null); assert.equal(await tell('취소해 줘'), null);
  const t = store.todos.add({ title: '알림' }); store.todos.update(t.id, { remindedAt: '2026-12-28T01:00:00.000Z' }); assert.match((await tell('방금 거 되돌려 줘')).content, /되돌릴 게 없어/);
  undo.during(() => store.todos.remove(t.id)); assert.match((await tell('취소해 줘')).content, /다시 넣었어/);
});

test('옷장: 함께한 날만큼 열리고, 안 열린 것과 잠긴 것은 입지 못한다', async () => {
  const { cozy, config, tell } = makeCozy({ visits: 5 });
  assert.deepEqual(cozy.wardrobe.get().items.filter((i) => i.open).map((i) => i.id), ['bow', 'beret']); assert.deepEqual(cozy.wardrobe.get().next, { name: '밀짚모자', left: 2 });
  assert.equal(cozy.wardrobe.wear('crown').ok, false); assert.equal(cozy.wardrobe.wear('../x').ok, false); assert.equal(config.pet.dress, 'auto');
  assert.match((await tell('리본 달아 줘')).content, /짠/); assert.equal(config.pet.dress, 'bow'); await tell('모자 벗어'); assert.equal(config.pet.dress, 'none');
  assert.match((await tell('왕관 써 줘')).content, /95일만 더/);
  const closed = makeCozy({ visits: 5, locked: ['pet.dress'] }); assert.equal(closed.cozy.wardrobe.wear('bow').ok, false); assert.equal(closed.cozy.nudge(new Date(2026, 11, 28, 10, 30)), null);
});

test('옷장: 새로 열리면 한 번만 알려 주고, 단추로 바로 써 본다', () => {
  const { cozy, config, said } = makeCozy({ visits: 2 }); const later = new Date(2026, 11, 28, 10, 30);
  const first = cozy.nudge(later); assert.match(first.text, /리본/); assert.equal(cozy.nudge(later), null);
  const [kind, value] = first.actions[0].id.split(':'); assert.equal(cozy.press(kind, value), true); assert.equal(config.pet.dress, 'bow'); assert.equal(said.at(-1).event, 'dressed');
  const many = makeCozy({ visits: 14 }).cozy.nudge(later); assert.equal(many.actions[0].id, 'ask:옷장 열어 줘');
});

test('옷장 그림: 모든 모자에 그림과 자리가 있고, 계절 모자는 "계절 따라"일 때만 쓴다', () => {
  const fs = require('node:fs'); const path = require('node:path');
  for (const h of WARDROBE) { assert.ok(fs.existsSync(path.join(__dirname, '../app/assets/characters/props', `${h.id}.webp`)), h.id); assert.equal(h.at.length, 4); assert.equal(h.leaf.length, 4); }
  assert.deepEqual(WARDROBE.map((h) => h.days), [...WARDROBE.map((h) => h.days)].sort((a, b) => a - b)); assert.equal(new Set(DRESSES).size, DRESSES.length);
  const xmas = new Date(2026, 11, 24); assert.deepEqual([wear({ dress: 'auto' }, xmas), wear({ dress: 'none' }, xmas), wear({ dress: 'bow' }, xmas), wear({ dress: 'x' }, xmas), wear({}, new Date(2026, 5, 1))], ['santa', '', 'bow', '', '']);
});

test('놀이: 가위바위보는 걸어 둔 동안만 짧은 말을 알아듣고, 뽑기는 겹치지 않는다', async () => {
  const { tell } = makeCozy();
  assert.equal(await tell('보'), null); assert.deepEqual((await tell('가위바위보 하자')).chips.map((c) => c.say), ['가위', '바위', '보']); assert.match((await tell('보')).content, /^나는 (가위|바위|보)!/);
  const drawn = (await tell('8명 중 3명 뽑아 줘')).content.match(/\d+(?=번)/g).map(Number); assert.equal(new Set(drawn).size, 3); assert.ok(drawn.every((n) => n >= 1 && n <= 8));
  assert.equal(await tell('1안, 2안 중에 골라 줘'), null, '까닭을 묻는 말일 수 있다'); assert.equal(await tell('3명 중에 3명 뽑아 줘'), null);
  let hand = 0; const play = createPlay({ store: { kv: { get: () => null, set() {} } }, random: () => hand }); const say = (a) => a;
  for (const [mine, i] of [['가위', 0], ['바위', 0.4], ['보', 0.9]]) { hand = i; play.run({ kind: 'hands' }, { say }); assert.match(play.run({ kind: 'hand', hand: mine }, { say }).content, /비겼다/); }
  hand = 0; assert.match(play.run({ kind: 'hand', hand: '바위' }, { say }).content, /네가 이겼어/); assert.match(play.run({ kind: 'hand', hand: '보' }, { say }).content, /내가 이겼다/);
});

test('점심: 최근에 고른 것은 피하고, 후보를 넣고 빼면 기억한다', async () => {
  const { tell, store } = makeCozy(); const got = [];
  for (let i = 0; i < 4; i += 1) got.push((await tell(i ? '다른 거 추천해 줘' : '점심 뭐 먹지?')).content.match(/\*\*(.+?)\*\*/)[1]);
  assert.equal(new Set(got).size, 4); await tell('점심 메뉴에 마라탕 넣어 줘'); await tell('점심 메뉴에서 냉면 빼 줘');
  const list = (await tell('점심 메뉴 보여 줘')).content.split('\n')[0]; assert.match(list, /마라탕/); assert.doesNotMatch(list, /냉면/); assert.equal(store.kv.get('lunch').foods.includes('마라탕'), true);
});

test('같이 쉬기: 캐릭터가 보이면 숨을 같이 쉬고, 그만하면 바로 돌아온다. 안 보이면 말로만 한다', async () => {
  const shown = makeCozy({ pet: { isDestroyed: () => false, isVisible: () => true } }); const fired = []; shown.bus.on('*', (_p, type) => fired.push(type));
  await shown.tell('같이 쉬자'); assert.equal(shown.said.at(-1).event, 'breathe'); assert.equal(fired.includes('idle'), false, '숨쉬는 동작을 끊지 않는다');
  shown.cozy.press('breathe_stop', ''); assert.deepEqual(fired.slice(-1), ['breathe_end']); shown.cozy.close();
  const hidden = makeCozy(); assert.match((await hidden.tell('같이 쉬자')).content, /넷을 세며/); assert.equal(hidden.said.length, 0); hidden.cozy.press('breathe', ''); assert.deepEqual(hidden.asked, ['같이 쉬자']);
});

test('습관: 같은 요일에 세 번 시키면 네 번째 주에 묻고, 세 번이 되기 전에는 글을 남기지 않는다', () => {
  const { cozy, store, set, now, asked } = makeCozy({ at: new Date(2026, 10, 30, 9, 0) }); const said = '오늘 할 일 보여줘';
  cozy.heard(said); set(2026, 12, 7, 9, 5); cozy.heard(said); assert.doesNotMatch(JSON.stringify(store.kv.get(KEY)), /할 일/, '글이 아니라 표시만 있다');
  set(2026, 12, 14, 9, 10); cozy.heard(said); assert.match(JSON.stringify(store.kv.get(KEY)), /할 일/);
  set(2026, 12, 21, 8, 0); assert.equal(cozy.habits.due(now()), null, '아직 그 시각이 아니다'); set(2026, 12, 22, 9, 10); assert.equal(cozy.habits.due(now()), null, '다른 요일이다');
  set(2026, 12, 21, 9, 10); const ask = cozy.nudge(now()); assert.match(ask.text, /월요일 이맘때/); assert.match(ask.text, /오늘 할 일 보여줘/); assert.equal(cozy.nudge(now()), null, '하루에 한 번만');
  const [kind, ...id] = ask.actions[0].id.split(':'); cozy.press(kind, id.join(':')); assert.deepEqual(asked, [said]);
});

test('습관: 그만 물어보라면 그만두고, 끄면 적어 둔 것을 지우고, 인사와 놀이는 세지 않는다', () => {
  const { cozy, store, set, now, config } = makeCozy({ at: new Date(2026, 11, 1, 9, 0) });
  for (const d of [1, 2, 3, 4, 7]) { set(2026, 12, d, 9, 0); cozy.heard('이번 주 할 일'); cozy.heard('안녕'); cozy.heard('춤춰 줘'); cozy.heard('방금 거 되돌려 줘'); cozy.heard('[이름1]에게 보낼 메일 써 줘'); cozy.heard('긴 글\n두 줄'); }
  assert.equal(store.kv.get(KEY).items.length, 1); set(2026, 12, 8, 9, 5); const { id } = cozy.habits.due(now()); cozy.press('habit_no', id); assert.equal(cozy.habits.due(now()), null);
  cozy.settingsChanged(config, { proactive: { habits: false } }); assert.equal(store.kv.get(KEY), null); config.proactive.habits = false; cozy.heard('이번 주 할 일'); assert.equal(store.kv.get(KEY), null);
});

test('습관: 껐다가 바로 되돌리면 적어 둔 것도 돌아온다. 한참 뒤이거나 모두 지운 뒤에는 돌아오지 않는다', () => {
  const on = { proactive: { habits: true } }; const off = { proactive: { habits: false } };
  for (const [later, wiped, back] of [[2, false, 1], [20, false, 0], [2, true, 0]]) {
    const { cozy, store, set } = makeCozy({ at: new Date(2026, 11, 1, 9, 0) });
    cozy.heard('이번 주 할 일');
    cozy.settingsChanged(on, off); assert.equal(store.kv.get(KEY), null, '디스크에서는 바로 지운다');
    if (wiped) cozy.wipe();
    set(2026, 12, 1, 9, later); cozy.settingsChanged(off, on);
    assert.equal(store.kv.get(KEY)?.items.length || 0, back, [later, wiped].join());
    cozy.settingsChanged(on, on); assert.equal(store.kv.get(KEY)?.items.length || 0, back);
  }
});

test('마음 엽서: 종류와 받는 사람을 알아듣고, 다음 말을 하면 잊는다. 정해진 그림 말고는 꺼내지 않는다', async () => {
  const { cozy, tell, store } = makeCozy();
  assert.deepEqual((await tell('고객A 담당자에게 고마워 엽서 만들어 줘')).card, { kind: 'thanks', to: '고객A 담당자' }); assert.deepEqual(cozy.card(), { kind: 'thanks', to: '고객A 담당자' });
  cozy.wipe(); assert.equal(cozy.card(), null, '전부 지우면 엽서도 잊는다'); await tell('생일 엽서 만들어 줘'); assert.equal(cozy.card().kind, 'birthday');
  cozy.heard(''); assert.equal(cozy.card(), null); assert.equal((await tell('엽서 만들어 줘')).chips.length, 7); assert.equal(await tell('보고서 카드 만들어 줘'), null);
  assert.equal(store.chat.list({ session: 'main', limit: 20 }).some((m) => m.extra.card), false);
  const art = postcard.art({ character: 'cat', pose: 'heart', props: ['heart'] }); assert.match(art.item.friend, /^data:image\/webp;base64,/);
  for (const bad of [{ character: '../..', pose: 'x', props: [] }, { character: 'cat', pose: 'heart', props: ['../santa'] }, { character: 'cat', pose: 'heart', props: 'heart' }]) assert.equal(postcard.art(bad).ok, false);
  assert.equal(postcard.pictureOf({ createFromDataURL: () => { throw new Error('불리면 안 된다'); } }, 'file:///c:/x.png'), null);
});

test('말풍선 단추: "다 했어" 뒤의 되돌리기가 그 할 일만 되돌린다', () => {
  const { store, undo, cozy, bus, said } = makeCozy(); const a = store.todos.add({ title: '하나' }); const b = store.todos.add({ title: '둘' });
  const press = createBubblePress({ store, undo, cozy, bus, say: (m) => said.push(m), lines: { todo: () => '좋아', later: () => '알았어' }, windows: {}, ask() {}, features: {}, shell: {}, getConfig: () => ({}), showLedger() {} });
  press(`todo_done:${a.id}`); const button = said.at(-1).actions[0].id; press(`todo_done:${b.id}`); press(button);
  assert.deepEqual([store.todos.get(a.id).status, store.todos.get(b.id).status], ['open', 'done']); press('__proto__:x'); press('없는단추');
});

test('존댓말로 쓰면 새 답도 모두 존댓말이다', async () => {
  const { tell, store, undo } = makeCozy({ speech: 'jondaemal', visits: 3 }); const t = store.todos.add({ title: '메모' }); undo.during(() => store.todos.remove(t.id));
  for (const text of ['방금 거 되돌려 줘', '방금 거 되돌려 줘', '옷장 열어 줘', '리본 달아 줘', '왕관 써 줘', '모자 벗어', '춤춰 줘', '동전 던져 줘', '점심 뭐 먹지?', '점심 메뉴에 떡국 넣어 줘', '점심 메뉴에 떡국 넣어 줘', '같이 쉬자', '고마워 엽서 만들어 줘', '미국 서부 지금 몇 시야?', '다음 공휴일 언제야?', '근무일로 5일 뒤 며칠이야?', '인도랑 회의하기 좋은 시간']) {
    const { content } = await tell(text); assert.doesNotMatch(content, /[가-힣](?:어|아|야|해|줘|자|지)[.!?](?=\s|$)/, `${text} → ${content}`); assert.match(content, /[요죠][.!?]/, `${text} → ${content}`);
  }
});

test('되돌리기: 중간에 쓰기가 막히면 전부 남고 같은 묶음을 다시 시도한다', (t) => {
  const { openStore } = require('../app/main/store/db');
  const { createUndo } = require('../app/main/care/undo');
  const store = openStore(':memory:');
  t.after(() => store.close());
  const changes = [];
  const undo = createUndo({ onChange: (kind) => changes.push(kind) });
  const watched = undo.watch(store);
  let first, second;
  const { undo: id } = undo.during(() => {
    first = watched.todos.add({ title: '첫 할 일' });
    second = watched.todos.add({ title: '둘째 할 일' });
  });
  const remove = store.todos.remove;
  const mock = t.mock.method(store.todos, 'remove', (id) => {
    if (id === first.id) throw new Error('쓰기 실패');
    return remove(id);
  });
  assert.match(undo.run(id).error, /잠깐 뒤에 다시/);
  assert.deepEqual(changes, []);
  assert.ok(store.todos.get(first.id));
  assert.ok(store.todos.get(second.id));
  mock.mock.restore();
  assert.equal(undo.run(id).ok, true);
  assert.equal(store.todos.list().length, 0);
});

test('자리 열기: 설정의 자리와 동료 화면을 말로 열고, 모르는 곳은 AI에게 넘긴다', async () => {
  const { tell, instant, opened, config } = makeCozy();
  assert.match((await tell('단축키 어디서 바꿔?')).content, /"화면과 글자" 자리를 열었어/);
  await tell('다크모드 설정 열어 줘'); await tell('설정 열어 줘'); await tell('동료 화면 열어 줘'); await tell('지난 대화는 어디서 꺼요?'); await tell('환경 설정 열어 줘');
  assert.deepEqual(opened, [['settings', 'look', '단축키'], ['settings', 'look', '다크모드'], ['settings'], ['team', undefined, undefined], ['settings', 'data', '지난 대화'], ['settings']]);
  config.persona.speech = 'jondaemal'; assert.match((await tell('조용한 시간 설정 좀 열어 주세요')).content, /열었어요\.$/);
  for (const text of ['회의실 어디 있어?', '수율 레시피 설정 열어 줘', '고객A 자료 어디서 바꿔?', '설정을 바꿔 줘', '동료한테 물어봐 줘']) assert.equal(instant.match(text), null, text);
});
