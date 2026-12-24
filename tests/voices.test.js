'use strict';
// 친구마다 말투가 다르다: 시스템 프롬프트와 AI 없이 하는 말이 같은 목소리를 쓰는지 본다.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS } = require('../app/main/config');
const { loadPacks } = require('../app/main/packs');
const { buildPersona, buildContext } = require('../app/main/llm/persona');
const { SCENES, VOICES, phrase, speak } = require('../app/main/care/voices');
const { createLines } = require('../app/main/care/lines');
const { createInstant } = require('../app/main/agent/instant');
const { IDS, find } = require('../app/assets/characters/catalog');

const packs = loadPacks({ enabled: ['ce'] });
const config = (character, speech = 'banmal') => ({ ...DEFAULTS, pet: { ...DEFAULTS.pet, character }, persona: { speech } });
const POLITE = /(?:요|죠|냥)[.!?~]*$|요[.!?~]|요\. |하세요|드세요|드려요|주세요|"$/;

describe('친구마다 다른 말투', () => {
  it('시스템 프롬프트에 그 친구의 말투 규칙과 본보기만 들어간다', () => {
    for (const id of IDS) for (const speech of ['banmal', 'jondaemal']) {
      const prompt = buildPersona(config(id, speech), packs);
      const mine = [...VOICES[id].rules, ...VOICES[id][speech === 'banmal' ? 'casual' : 'formal']];
      for (const line of mine) assert.ok(prompt.includes(line), `${id}: ${line}`);
      assert.ok(prompt.includes(find(id).soul));
      assert.equal(VOICES[id].casual.length, SCENES.length); assert.equal(VOICES[id].formal.length, SCENES.length);
      for (const other of IDS.filter((x) => x !== id)) for (const line of VOICES[other].rules) assert.ok(!prompt.includes(line), `${id}에 ${other}의 말투가 섞임`);
      for (const line of VOICES[id][speech === 'banmal' ? 'formal' : 'casual']) assert.ok(!prompt.includes(`"${line}"`), `${id}: 반말과 존댓말 본보기가 섞임`);
    }
  });

  it('질문 바로 앞에도 지금 친구의 말투 한 줄이 매번 붙어서 친구를 바꾼 뒤 옛 말투에 끌려가지 않는다', () => {
    for (const id of IDS) for (const speech of ['banmal', 'jondaemal']) {
      const last = buildContext({ config: config(id, speech) }).split('\n').at(-1);
      assert.ok(last.startsWith(VOICES[id].cue), id);
      assert.match(last, speech === 'banmal' ? /반말로\./ : /존댓말로\./);
      assert.match(last, /남에게 보낼 글/);
    }
  });

  it('어느 친구든 남에게 보낼 글, 승인, 자료 속 지시 규칙은 똑같다', () => {
    const rest = (id) => buildPersona(config(id), packs).split('# 일하는 법')[1];
    for (const id of IDS) {
      assert.equal(rest(id), rest('sprout'));
      assert.match(buildPersona(config(id), packs), /남에게 보낼 글은 네 말투가 아니라/);
    }
  });

  it('네 친구가 같은 종류의 말을 빠짐없이 갖고, 반말과 존댓말이 짝을 이룬다', () => {
    const kinds = Object.keys(VOICES.sprout.lines);
    for (const id of IDS) {
      assert.deepEqual(Object.keys(VOICES[id].lines), kinds, id);
      for (const kind of kinds) for (const pair of VOICES[id].lines[kind]) {
        const [casual, formal, ...more] = pair.split('|');
        assert.ok(casual && formal && !more.length, `${id}.${kind}: ${pair}`);
        assert.ok(!/(?:요|세요|니다)[.!?~]*$/.test(casual), `${id}.${kind} 반말에 존댓말: ${casual}`);
        const slots = (s) => (s.match(/\{[가-힣]+\}/g) || []).sort().join();
        assert.equal(slots(casual), slots(formal), `${id}.${kind}`);
      }
      for (const kind of ['todo', 'feed', 'focus', 'pat']) assert.ok(VOICES[id].lines[kind].length >= 6, `${id}.${kind}: 밤에 쓸 말까지 6개`);
    }
    for (const kind of kinds) assert.equal(new Set(IDS.map((id) => VOICES[id].lines[kind].join())).size, IDS.length, `${kind}이 겹침`);
  });

  it('자주 하는 말은 네 가지 넘게 있고, 짧고, 친구끼리나 한 친구 안에서 겹치지 않는다', () => {
    for (const kind of ['early', 'lunch', 'late', 'night', 'friday', 'daytime', 'hello', 'thanks', 'sleep', 'todo']) {
      const all = IDS.flatMap((id) => VOICES[id].lines[kind]);
      assert.equal(new Set(all).size, all.length, `${kind}이 겹침`);
      for (const id of IDS) assert.ok(VOICES[id].lines[kind].length >= 4, `${id}.${kind}`);
      for (const line of all) for (const text of line.split('|')) assert.ok(text.length <= 40, `너무 김: ${text}`);
    }
    for (const id of IDS) for (const kind of Object.keys(VOICES[id].lines).filter((k) => !['reminder'].includes(k))) for (const pair of VOICES[id].lines[kind]) assert.match(pair.split('|')[1], /요|죠|냥|토닥|골골/, `${id}.${kind} 존댓말: ${pair}`);
  });

  it('값에 특수 문자가 있어도 문장이 깨지지 않고 마침표가 겹치지 않는다', () => {
    assert.equal(speak(config('sprout'), 'due', { 제목: '$& {수} 회의' }), '이거 할 시간이야! "$& {수} 회의"');
    assert.equal(phrase(config('bear'), '좋다~|좋아요~'), '좋다~');
    assert.equal(phrase(config('cat', 'jondaemal'), '왔네|오셨네요'), '오셨네요.');
  });

  it('인사, 알림, 바로 답하기가 고른 친구의 목소리로 바뀐다', async () => {
    let now = config('sprout');
    const lines = createLines({ getConfig: () => now, now: () => new Date(2026, 11, 22, 10, 30), random: () => 0 });
    const store = { chat: { append() {} }, todos: { list: () => [] } };
    const instant = createInstant({ store, registry: { get: () => null }, gate: {}, bus: { emit() {} }, getConfig: () => now, now: () => new Date(2026, 11, 22, 10, 30), baseCtx: {} });
    const said = {};
    for (const id of IDS) {
      now = config(id);
      const hello = await instant.run({ text: '안녕', send() {} });
      said[id] = [lines.greeting(), lines.due('보고서'), lines.due('보고서', 2), lines.later(), lines.approval('파일 저장'), lines.stage('꽃'), lines.arrived([{ kind: 'mail', title: '샘플 일정' }, { kind: 'mail', title: '회의' }]), hello.content];
      now = config(id, 'jondaemal');
      for (const text of [lines.greeting(), lines.due('보고서', 2), lines.later(), lines.approval('파일 저장'), lines.todo(), lines.feed(), lines.focus(25)]) assert.match(text, POLITE, `${id}: ${text}`);
    }
    now = config('sprout');
    assert.equal(lines.arrived([{ kind: 'mail', title: '샘플 일정' }, { kind: 'mail', title: '회의' }]), '새 메일 2통 왔어! "샘플 일정"');
    assert.equal(lines.arrived([{ kind: 'mail', title: '가' }, { kind: 'text', title: '나' }]), '새 소식 2개 왔어! "가"');
    for (let i = 0; i < said.sprout.length; i += 1) assert.equal(new Set(IDS.map((id) => said[id][i])).size, IDS.length, `${i}번째 말이 겹침`);
  });
});
