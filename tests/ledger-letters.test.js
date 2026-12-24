'use strict';
// 팀 보관함 소식 말. 친구마다 모든 소식을 두 말투로 말할 수 있어야 하고, 누가 보냈는지는 말하지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { WORDS, FIRST, word, letterOf } = require('../app/main/ledger/letters');

const KINDS = ['thank', 'reply', 'done', 'report', 'kept', 'basket'];
const SLOT = { basket: '{수}' };
const config = (character, speech = 'banmal') => ({ persona: { speech }, pet: { character } });
const each = (value) => (Array.isArray(value) ? value : [value]); // 말이 하나여도 여럿이어도 본다

test('네 친구가 모든 소식을 반말과 존댓말로 말하고, 꼭 들어갈 자리가 빠지지 않는다', () => {
  assert.deepEqual(Object.keys(WORDS).sort(), ['bear', 'bot', 'cat', 'sprout']);
  for (const [who, set] of Object.entries(WORDS)) {
    assert.deepEqual(Object.keys(set).sort(), [...KINDS].sort(), who);
    for (const kind of KINDS) for (const line of each(set[kind])) {
      const pair = line.split('|');
      assert.equal(pair.length, 2, `${who} ${kind}: 반말|존댓말`);
      for (const text of pair) {
        assert.ok(text.includes(SLOT[kind] || '{제목}'), `${who} ${kind}: ${SLOT[kind] || '{제목}'} 자리가 없음`);
        assert.ok(text.replace(/\{[^}]+\}/g, '').length <= 60, `${who} ${kind}: 너무 김`);
      }
      assert.match(pair[1], /요|죠|세요/, `${who} ${kind}: 존댓말`);
    }
  }
});

test('소식이 여럿이면 먼저 손볼 것부터 말하고 나머지는 수만 알린다', () => {
  assert.deepEqual([...FIRST].sort(), ['done', 'reply', 'report', 'thank']);
  const letters = [{ kind: 'thank', id: 'a', title: '온도 결정' }, { kind: 'report', id: 'b', title: '회의 메모' }];
  const r = letterOf(config('cat'), letters);
  assert.equal(r.id, 'b');
  assert.equal(r.kind, 'report');
  assert.match(r.text, /"회의 메모".*소식 1개 더 있어\)$/);
  assert.match(letterOf(config('cat', 'jondaemal'), letters).text, /소식 1개 더 있어요\)$/);
});

test('같은 기록의 같은 소식은 늘 같은 말이고, 긴 제목은 줄인다', () => {
  for (const who of Object.keys(WORDS)) {
    const one = [{ kind: 'thank', id: 'same-id', title: '샘플 일정' }];
    assert.equal(letterOf(config(who), one).text, letterOf(config(who), one).text);
  }
  const long = word(config('sprout'), 'kept', { 제목: '아주 긴 제목이 들어와도 말풍선이 넘치지 않도록 줄여서 보여 준다' });
  assert.match(long, /…" 보관함에 넣었어!$/);
  assert.ok(long.length < 45);
});

test('친구마다 자주 오는 소식은 세 가지 말로 돌아가고, 기록이 달라지면 고르게 나온다', () => {
  for (const who of Object.keys(WORDS)) {
    for (const kind of ['thank', 'reply', 'done', 'kept']) {
      assert.equal(new Set(WORDS[who][kind]).size, 3, `${who} ${kind}`);
      const seen = new Map();
      for (let i = 0; i < 300; i += 1) { const text = word(config(who), kind, { id: `r${i.toString(36)}`, 제목: '가' }); seen.set(text, (seen.get(text) || 0) + 1); }
      assert.equal(seen.size, 3, `${who} ${kind}`);
      for (const n of seen.values()) assert.ok(n >= 60, `${who} ${kind}: 한쪽으로 쏠림 ${n}`);
    }
    assert.equal([].concat(WORDS[who].report).length, 1, `${who}: 개인정보 소식은 헷갈리지 않게 하나`);
  }
  for (const kind of ['thank', 'reply', 'done', 'kept']) {
    const all = Object.keys(WORDS).flatMap((who) => WORDS[who][kind]);
    assert.equal(new Set(all).size, all.length, `${kind}: 친구끼리 겹침`);
  }
});
