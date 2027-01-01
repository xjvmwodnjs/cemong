'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { needsEyes, merge, sameWriting, maybe, settleEyes } = require('../app/main/computer/eyes');
const { createLearned } = require('../app/main/computer/learned');
const { describe } = require('../app/main/computer/screenText');
const { button, fakeScreen, make } = require('./helpers/screen');

const rect = [-50, 0, 350, 240];
const word = (text, x, y, width = 24) => ({ text, rect: [x, y, x + width, y + 16] });
const row = (...words) => ({ words, text: words.map((w) => w.text).join(' ') });
const picture = (...rows) => ({ code: 'ok', rect, lines: rows });
const form = () => picture(row(word('이', 12, 30, 9), word('름', 25, 30, 9)), row(word('조회', 12, 80), word('삭제', 90, 80)));
const run = (tasks, step) => tasks.run([step]);
async function start(t, options = {}) {
  const model = fakeScreen({ items: [], text: [], picture: form(), ...options });
  const { tasks } = make(model);
  t.after(() => tasks.stop());
  const screen = await tasks.begin(await tasks.prepare());
  return { model, tasks, screen };
}

test('창 단추와 메뉴 막대를 빼고 항목은 셋까지, 브라우저와 읽을 글이 있는 창은 접근성으로 읽는다', () => {
  const items = [button('최소화'), button('최대화'), button('닫기'), { type: 'MenuBar' }, button('가'), button('나'), button('다')];
  const sparse = { items, text: [] };
  assert.equal(needsEyes(sparse, false), true);
  assert.equal(needsEyes(sparse, true), false);
  assert.equal(needsEyes({ ...sparse, items: [...items, button('라')] }, false), false);
  assert.equal(needsEyes({ ...sparse, text: ['보이는 글이 있어'] }, false), false);
  assert.equal(needsEyes({ ...sparse, items: [...items, { password: true }] }, false), false);
  assert.equal(needsEyes({ ...sparse, windows: ['다른 창'] }, false), false);
});

test('한 줄의 멀리 떨어진 글은 나누고, 같은 글과 좌표는 같은 큰 번호로 보인다', () => {
  const base = { title: '업무', items: [{ id: 12, name: '닫기' }], text: [], rect };
  const shot = form();
  const a = merge(base, shot); const b = merge(base, picture(row(word('위', -20, 10)), ...shot.lines));
  const items = a.items.slice(1);
  assert.deepEqual(items.map((i) => i.name), ['이 름', '조회', '삭제']);
  assert.deepEqual(items.map((i) => i.id), b.items.slice(2).map((i) => i.id));
  assert.ok(items.every((i) => i.seen && i.enabled && i.type === 'Seen' && i.id >= 1_000_000_000));
  assert.match(describe(a, a), /글자 인식.*target[\s\S]*#\d+ \[보이는 글\] 이 름[\s\S]*조회[\s\S]*삭제/);
});

test('글자 높이의 0.75배보다 멀면 한 줄의 다음 단추로 읽는다', () => {
  const shot = picture(row(word('상세', 0, 30), word('보기', 29, 30), word('검색', 66, 30)));
  assert.deepEqual(merge({ items: [], text: [] }, shot).items.map((i) => i.name), ['상세 보기', '검색']);
});

test('브라우저는 OCR을 부르지 않고 OCR 불가와 보안 설정은 바로 알린다', async (t) => {
  const { model, screen } = await start(t, { app: 'chrome', site: 'https://example.test/' });
  assert.equal(screen.seen, undefined);
  assert.equal(model.calls.some((m) => m.op === 'ocr'), false);
  for (const [code, cause] of [['no_ocr', /글자 인식이 없어/], ['blank', /보안 설정 때문에/]]) {
    const m = fakeScreen({ items: [], text: [], picture: { code } }); const { tasks } = make(m);
    const bound = await tasks.prepare();
    await assert.rejects(tasks.begin(bound), cause);
    assert.equal(m.calls.filter((c) => c.op === 'ocr').length, 1);
  }
});

test('누르기 직전에 글과 자리를 다시 보고, 바뀌거나 가려졌으면 누르지 않는다', async (t) => {
  const { tasks, model, screen } = await start(t, { point: () => ({ code: 'covered' }) });
  const query = screen.items.find((i) => i.name === '조회');
  const step = { do: 'double', target: `#${query.id}` };
  model.picture = picture(row(word('조회', 80, 80)));
  assert.match((await run(tasks, step)).problem, /바뀌어서/);
  assert.ok(!model.calls.some((m) => m.op === 'point'));
  model.picture = form(); await tasks.run([]);
  assert.match((await run(tasks, step)).problem, /가려져/);
  assert.deepEqual(model.calls.find((m) => m.op === 'point'), { op: 'point', x: 24, y: 88, clicks: 2, wheel: 0, targetRect: query.rect });
  assert.equal(model.calls.filter((m) => m.op === 'ocr').at(-1).forPoint, true);
  assert.ok(!model.calls.some((m) => ['act', 'mouse', 'item'].includes(m.op)));
});

test('누를 때 읽은 글의 사각형을 보내고 도우미가 화소가 바뀌었다고 하면 멈춘다', async (t) => {
  const { tasks, model } = await start(t, { point: (m) => {
    assert.deepEqual(m.targetRect, [12, 80, 36, 96]);
    return { code: 'changed' };
  } });
  const result = await run(tasks, { do: 'click', target: '조회' });
  assert.match(result.problem, /바뀌어서 누르지 않았어/);
  assert.ok(!model.calls.some((m) => m.op === 'fingerprint'));
});

test('가려져 시작한 창도 누를 때 읽기 전에 앞으로 가져오고 실패 까닭을 돌려준다', async (t) => {
  let front = false;
  let code = 'busy';
  const { tasks, model } = await start(t, {
    enter: () => { if (code === 'ok') front = true; return code; },
    picture: (m) => { if (m.forPoint) assert.ok(front); return form(); },
    point: () => { assert.ok(front); return { code: 'ok' }; }
  });
  for (const [status, why] of [['busy', /키보드를 쓰고/], ['covered', /가려져/]]) {
    code = status;
    assert.match((await run(tasks, { do: 'click', target: '조회' })).problem, why);
  }
  assert.ok(!model.calls.some((m) => m.op === 'point'));
  code = 'ok';
  assert.equal((await run(tasks, { do: 'click', target: '조회' })).ok, true);
  assert.equal(model.calls.filter((m) => m.op === 'point').length, 1);
});

test('삭제와 위험한 확인은 가까운 글까지 보고 막는다', async (t) => {
  const { tasks, model } = await start(t, { picture: picture(row(word('정말 삭제하시겠어요', 22, 25, 145)), row(word('확인', 50, 65), word('삭 제', 110, 65))) });
  for (const target of ['삭제', '확인']) {
    const r = await run(tasks, { do: 'click', target });
    assert.match(r.problem, /직접 눌러/);
    assert.equal(r.did[0].seen, true);
  }
  assert.ok(!model.calls.some((m) => m.op === 'point'));
});

test('클릭과 휠 뒤 바뀐 화면을 읽고 wait가 띄어 쓴 OCR 글을 찾는다', async (t) => {
  const { tasks, model } = await start(t, { point: (m, model) => {
    model.picture = picture(...form().lines, row(word(m.wheel ? '다음 줄' : '조회 했어요 3건', 20, 150, 100)));
  } });
  const r = await tasks.run([{ do: 'click', target: '조회' }, { do: 'wait', text: '조회했어요 3건' }, { do: 'scroll' }]);
  assert.equal(r.ok && r.verified, true);
  assert.ok(r.did.every((d) => d.seen));
  assert.equal(model.calls.filter((m) => m.op === 'point').at(-1).wheel, 5);
  const at = model.calls.findIndex((m) => m.op === 'point');
  assert.deepEqual(model.calls.slice(at + 1, at + 5).map((m) => m.op), ['fingerprint', 'fingerprint', 'look', 'ocr']);
});

test('움직이는 화면은 정한 시간 안에서 화소만 확인하고 글자 인식을 되풀이하지 않는다', async () => {
  for (const ms of [1500, 2500]) {
    let clock = 0;
    let samples = 0;
    const result = await settleEyes({ fingerprint: '처음' }, ms, {
      now: () => clock, pause: async (wait) => { clock += wait; },
      ask: async (m, timeout) => {
        assert.equal(m.op, 'fingerprint'); assert.ok(timeout > 0 && clock + timeout <= ms);
        return { code: 'ok', fingerprint: String(++samples) };
      },
      see: () => assert.fail('움직이는 동안 글을 읽었어'),
      done: (code) => assert.equal(code, 'ok')
    });
    assert.equal(result, null);
    assert.ok(samples > 3 && clock <= ms);
  }
});

test('이름 오른쪽 빈 자리를 누르고 글을 보내며 가까이 들어간 글만 확인한다', async (t) => {
  const { tasks, model } = await start(t, { point: (m, model) => {
    model.picture = picture(...form().lines, row(word(m.text.toLowerCase(), m.x, 30)));
  } });
  let r = await run(tasks, { do: 'type', target: '이름', text: 'OK' });
  assert.equal(r.ok && r.verified, true);
  assert.equal(r.did[0].seen, true);
  assert.deepEqual(model.calls.find((m) => m.op === 'point'), { op: 'point', x: 58, y: 38, clicks: 1, wheel: 0, text: 'OK', targetRect: [12, 30, 34, 46], fieldRect: [34, 25, 90, 51] });
  r = await run(tasks, { do: 'type', target: '이름', text: '바꿈' });
  assert.match(r.problem, /이미 "ok".*적혀 있어/);
  assert.ok(!model.calls.some((m) => ['type', 'set', 'keys'].includes(m.op)));
});

test('누른 뒤 적을 칸이 골라지지 않으면 도우미의 중단을 알리고 입력을 다시 보내지 않는다', async (t) => {
  const { tasks, model } = await start(t, { point: (m) => {
    assert.ok(m.fieldRect[0] <= m.x && m.fieldRect[2] > m.x);
    assert.ok(m.fieldRect[1] < m.y && m.fieldRect[3] > m.y);
    return { code: 'unfocused' };
  } });
  const r = await run(tasks, { do: 'type', target: '이름', text: 'A-1' });
  assert.equal(r.ok, false);
  assert.match(r.problem, /적을 칸이 골라지지 않아서 적지 않았어/);
  assert.equal(model.calls.filter((m) => m.op === 'point').length, 1);
  assert.ok(!model.calls.some((m) => ['type', 'set', 'keys', 'fingerprint'].includes(m.op)));
});

test('기존 글, 비밀번호나 인증번호, 오른쪽 공간 부족은 입력을 막는다', async (t) => {
  const cases = [
    [picture(row(word('이름', 12, 30), word('이미있음', 45, 30, 55))), /이미/],
    [picture(row(word('인 증 번 호', 52, 5, 70)), row(word('이름', 12, 30))), /인증번호/],
    [picture(row(word('비 밀 번 호', -20, 30, 25), word('이름', 30, 30))), /비밀번호/],
    [picture(row(word('이름', 325, 30))), /오른쪽/],
  ];
  for (const [frame, cause] of cases) {
    const { tasks, model } = await start(t, { picture: frame });
    assert.match((await run(tasks, { do: 'type', target: '이름', text: '바꿈' })).problem, cause);
    assert.ok(!model.calls.some((m) => m.op === 'point'));
  }
});

test('쓴 글을 다른 위치에서 보거나 숫자를 문자로 오인하면 확인하지 못한 것으로 돌려준다', async (t) => {
  for (const value of [word('10', 20, 150), word('lO', 58, 30)]) {
    const { tasks } = await start(t, { point: (_m, model) => { model.picture = picture(...form().lines, row(value)); } });
    const r = await run(tasks, { do: 'type', target: '이름', text: '10' });
    assert.deepEqual([r.ok, r.verified, r.did[0].seen], [false, false, true]);
    assert.match(r.problem, /확인하지 못했어/);
  }
  assert.equal(sameWriting('Ol', '01'), false);
  assert.equal(sameWriting('10', 'lO'), false);
  assert.equal(sameWriting('10', '11'), false);
});

test('적은 글의 구두점이 빠지거나 달라지면 확인하지 못했다고 한다', async (t) => {
  assert.equal(sameWriting('Ab: "C"', 'ab : "c"'), true);
  assert.equal(sameWriting('Ab: "C"', 'ab c'), false);
  assert.equal(sameWriting('AB-7', 'AB.7'), false);
  const { tasks } = await start(t, { point: (_m, model) => {
    model.picture = picture(...form().lines, row(word('AB7', 58, 30)));
  } });
  assert.match((await run(tasks, { do: 'type', target: '이름', text: 'AB:7' })).problem, /확인하지 못했어/);
});

test('OCR 창에서는 Enter와 Space, 표 및 고르기 동작을 막고 이동 키 규칙은 유지한다', async (t) => {
  const { tasks, model } = await start(t);
  for (const text of ['enter', 'space']) assert.match((await run(tasks, { do: 'key', text })).problem, /무엇이 골라져/);
  for (const name of ['cells', 'choose', 'check', 'uncheck']) assert.match((await run(tasks, { do: name })).problem, /글자 인식으로 읽은 화면에서는 할 수 없어/);
  assert.ok(!model.calls.some((m) => ['keys', 'focused', 'point'].includes(m.op)));
  await run(tasks, { do: 'key', text: 'tab' });
  assert.deepEqual(model.calls.find((m) => m.op === 'keys').keys, ['tab']);
});

test('한 획 잘못 읽힌 위험한 단추는 그대로 읽힌 것처럼 막고, 흔히 쓰는 다른 말은 막지 않는다', async (t) => {
  for (const [read, real] of [['삭저', '삭제'], ['보내가', '보내기'], ['견재', '결재'], ['De1ete', 'delete'], ['제줄', '제출']]) assert.ok(maybe(read).includes(real), read);
  for (const usual of ['조회', '해제', '확장', '목록', '다음', '닫기', '검색', '저장', '삭제', '발생일', '협의 내용', '이전', '새로 고침', '진행 상황 전체 보기']) assert.deepEqual(maybe(usual).filter((w) => w !== usual), [], usual);
  const { tasks, model } = await start(t, { picture: picture(row(word('정말 지울까요', 22, 25, 120)), row(word('화인', 50, 65), word('삭저', 110, 65), word('조회', 200, 65))) });
  assert.match((await run(tasks, { do: 'click', target: '삭저' })).problem, /"삭제"일 수도 있어서/);
  assert.match((await run(tasks, { do: 'click', target: '화인' })).problem, /"확인"일 수도 있어서/);
  assert.ok(!model.calls.some((m) => m.op === 'point'));
});

test('눈으로 읽어서 한 일은 외우지 않는다', async (t) => {
  const kv = new Map(); const learned = createLearned({ store: { kv: { get: (k, d) => kv.get(k) ?? d, set: (k, v) => kv.set(k, v) } }, team: () => [] });
  const { tasks: plain } = make(fakeScreen({ items: [], text: [], picture: form(), point: (m, model) => { model.picture = picture(...form().lines, row(word('조회했어요', 20, 150, 100))); } }));
  t.after(() => plain.stop());
  const tasks = learned.watch(plain); learned.heard('조회 눌러 줘');
  await tasks.begin(await tasks.prepare());
  assert.equal((await tasks.run([{ do: 'click', target: '조회' }, { do: 'wait', text: '조회했어요' }])).ok, true);
  assert.match(learned.draft().error, /눈으로 읽어/); assert.equal(learned.fresh(), '');
});
