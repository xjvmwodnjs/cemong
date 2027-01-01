'use strict';
// 개인 기억: 채팅에서 바로 기억하기·보기·잊기, 바뀐 사실 갈아 끼우기, 화면에서 고치기
const test = require('node:test');
const assert = require('node:assert/strict');
const { openStore } = require('../app/main/store/db');
const { createMemory } = require('../app/main/memory');
const { createMemoryKit, kindOf } = require('../app/main/memory/kit');

function make({ on = true } = {}) {
  const store = openStore(':memory:'); let n = 0; const memory = createMemory({ store, now: () => new Date(Date.UTC(2027, 0, 1, 0, 0, n++)) }); let changes = 0;
  const kit = createMemoryKit({ memory, getConfig: () => ({ capabilities: { memory: on } }), onChange: () => { changes += 1; } });
  const tell = (text) => { const m = kit.match(text); return m && kit.run(m, { say: (banmal) => banmal }); };
  return { store, memory, kit, tell, changes: () => changes, texts: () => store.memories.list({}).map((m) => m.text) };
}

test('기억해 줘: 여러 말투로 한 말을 AI 없이 담고, 말투·취향·사실을 나눈다', () => {
  const { tell, store } = make();
  const cases = [['내 담당 고객은 고객A야 기억해 줘', 'fact', '내 담당 고객은 고객A야'], ['기억해 줘: 정기 회의는 화요일 10시', 'fact', '정기 회의는 화요일 10시'], ['나는 표보다 문장이 편해, 기억해 둬', 'preference', '나는 표보다 문장이 편해'],
    ['보고서는 결론부터 써 달라고 기억해 줘', 'style', '보고서는 결론부터 써 달라고'], ['내가 커피를 안 마신다는 거 기억해 줘', 'fact', '내가 커피를 안 마신다'], ['앞으로 짧게 답해 줘', 'style', '앞으로는 짧게 답해 줘'], ['앞으로는 세 줄로 요약해 줘', 'style', '앞으로는 세 줄로 요약해 줘'], ['앞으로 영어 약어는 쓰지 마', 'style', '앞으로는 영어 약어는 쓰지 마']];
  for (const [said, kind, text] of cases) {
    assert.match(tell(said)?.content || said, /기억/, said); const item = store.memories.list({}).find((m) => m.text === text); assert.equal(item?.kind, kind, said);
  }
  assert.equal(kindOf('고객B는 메일을 선호'), 'preference');
});

test('기억하기가 아닌 말은 AI에게 넘긴다', () => {
  const { kit } = make();
  for (const said of ['이거 기억해 줘', '방금 내용 기억해 줘', '이 순서 기억해 줘', '회의 몇 시인지 기억나?', '앞으로 일정 알려 줘', '앞으로 매일 9시에 메일 정리해 줘', '앞으로 남은 일 정리해 줘', '없는 말 잊어 줘', '기억']) {
    assert.equal(kit.match(said), null, said);
  }
  assert.equal(make({ on: false }).kit.match('내 담당 고객은 고객A야 기억해 줘'), null, '기억을 꺼 두면 담지 않는다');
});

test('나에게 하나뿐인 사실이 바뀌면 옛것을 갈아 끼우고, 다른 사실은 그대로 쌓는다', () => {
  const { tell, texts, memory } = make();
  tell('내 담당 고객은 고객A야 기억해 줘');
  assert.match(tell('내 담당 고객은 고객B야 기억해 줘').content, /바꿔서 기억했어[\s\S]*전에는 "내 담당 고객은 고객A야"/);
  tell('고객A는 메일로 답하는 편 기억해 줘'); tell('고객A는 월요일에 회의가 있음 기억해 줘');
  assert.equal(texts().filter((t) => t.startsWith('내 담당')).length, 1); assert.equal(texts().filter((t) => t.startsWith('고객A는')).length, 2);
  // 나와 내 일은 낱말이 겹치지 않아도 늘 안다. 남의 이야기는 상관있을 때만
  const lines = memory.recall({ text: '점심 뭐 먹지' }).join('\n'); assert.match(lines, /내 담당 고객은 고객B야/); assert.doesNotMatch(lines, /월요일에 회의/);
});

test('뭐 기억해?와 잊어 줘: 묶어 보여 주고, 하나면 지우고, 여럿이면 고르게 한다', () => {
  const { tell, texts, changes } = make();
  assert.match(tell('나에 대해 뭐 기억해').content, /아직/);
  tell('내 담당 고객은 고객A야 기억해 줘'); tell('정기 회의는 화요일 10시 기억해 줘'); tell('정기 점검은 금요일 오후 기억해 줘');
  const list = tell('나에 대해 뭐 기억해'); assert.match(list.content, /나와 내 일[\s\S]*고객A/); assert.equal(list.more.chips[0].say, '나에 대한 기억 설정 열어 줘');
  assert.match(tell('정기 잊어 줘').content, /여러 개/); assert.equal(texts().length, 3);
  assert.match(tell('정기 회의 잊어 줘').content, /잊었어: "정기 회의는/); assert.equal(texts().length, 2); assert.equal(changes(), 4);
});

test('사적인 일과 비밀번호는 바로 하기로도, 화면에서 고칠 때도 담지 않는다', () => {
  const { tell, texts, memory, store } = make();
  assert.match(tell('내 연봉은 비밀이야 기억해 줘').content, /저장하지 않아/); assert.equal(texts().length, 0);
  const { item } = memory.save({ text: '정기 회의는 화요일' });
  assert.equal(memory.revise(item.id, '정기 회의는 수요일').ok, true); assert.equal(store.memories.get(item.id).text, '정기 회의는 수요일');
  for (const bad of ['', '내 연봉은 비밀']) assert.equal(memory.revise(item.id, bad).ok, false);
  assert.equal(memory.revise('없음', '아무 말').ok, false); assert.equal(store.memories.get(item.id).text, '정기 회의는 수요일');
});
