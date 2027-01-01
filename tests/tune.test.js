'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTune } = require('../app/main/care/tune');
const { createChatService } = require('../app/main/care/services');
const { DEFAULTS } = require('../app/main/config');
const places = require('../app/renderer/shared/places');
const { makeCozy } = require('./helpers/cozy');

function setup({ locked = [], save = true } = {}) {
  const { undo } = makeCozy();
  const config = structuredClone(DEFAULTS);
  const writes = [];
  const tune = createTune({
    getConfig: () => config, isLocked: (path) => locked.includes(path), undo,
    applySettings(patch) {
      writes.push(patch);
      if (save) for (const [box, values] of Object.entries(patch)) Object.assign(config[box], values);
    }
  });
  return { tune, config, writes, undo };
}

test('대화에서 바로 바꾸고 바뀐 말투로 답하며, 대화로 되돌린다', async () => {
  const { config, tell, changed } = makeCozy();
  assert.equal((await tell('어둡게 해 줘')).content, '화면을 어둡게 바꿨어.');
  assert.equal(config.app.theme, 'dark');
  assert.equal((await tell('화면 어둡게 해 줘')).content, '이미 어둡게 보고 있어.');
  assert.match((await tell('되돌려 줘')).content, /원래대로 돌렸어/);
  assert.equal(config.app.theme, 'light');
  assert.deepEqual(changed, ['setting']);
  await tell('글씨 제일 크게'); await tell('어둡게 해 줘');
  assert.equal((await tell('글자 크기 원래대로 돌려 줘')).content, '글씨를 보통 크기로 바꿨어.');
  assert.deepEqual([config.app.textSize, config.app.theme], ['normal', 'dark']); // 방금 바꾼 화면 색을 되돌리는 말이 아니다
  await tell('밝게 해 줘');

  assert.equal((await tell('말투 존댓말로 바꿔 줘')).content, '말투를 존댓말로 바꿨어요.');
  assert.equal(config.persona.speech, 'jondaemal');
  assert.equal((await tell('말 놔')).content, '말투를 반말로 바꿨어.');
  await tell('되돌려 줘');
  assert.equal(config.persona.speech, 'jondaemal');
});

test('처음 쓰는 사람의 말: 불편한 점만 말해도 알아듣고, 비슷하지만 다른 이야기는 건드리지 않는다', () => {
  const { tune, config } = setup();
  const label = (text) => { const m = tune.match(text); return m ? tune.peek(text).label : null; };
  for (const text of ['글씨가 너무 작아', '글자가 잘 안 보여요', '글씨 좀 키워 줘', '글씨 좀 크게 해 줘', '화면 글씨 키워 줘']) assert.equal(label(text), '글씨를 크게', text);
  config.app.textSize = 'large'; assert.equal(label('글씨가 너무 커'), '글씨를 보통 크기로'); assert.equal(label('글씨 작아'), '글씨를 제일 크게');
  for (const text of ['너 너무 커', '캐릭터가 너무 커', '너 좀 커요']) assert.equal(label(text), '캐릭터를 조금 작게', text);
  for (const text of ['눈부셔', '화면이 너무 밝아', '화면 좀 밝아요']) assert.equal(label(text), '화면을 어둡게', text);
  config.app.theme = 'dark'; assert.equal(label('화면이 너무 어두워'), '화면을 밝게');
  for (const text of ['글자 크기 원래대로', '글씨 크기를 원래대로 해 줘', '글자 크기 기본으로 바꿔 줘', '글씨 원래대로 돌려 줘']) assert.equal(label(text), '글씨를 보통 크기로', text);
  for (const text of ['캐릭터 크기 원래대로', '캐릭터 원래 크기로 해 줘']) assert.equal(label(text), '캐릭터를 보통 크기로', text);
  for (const text of ['말 좀 그만 걸어 줘', '알림 꺼 줘']) assert.equal(label(text), '먼저 말 걸기 끄기', text);
  for (const text of ['컴퓨터 켜면 같이 켜져 줘', 'PC 켤 때 자동으로 시작해 줘']) assert.equal(label(text), '자동 시작 켜기', text);
  for (const text of ['수율이 너무 커', '편차가 너무 작아', '파일이 너무 커', '조명이 너무 밝아', '표가 잘 안 보여', '고객A 알림 꺼 줘', '사진이 너무 어두워', '글씨가 작아서 안 읽히는 그림이야']) assert.equal(tune.match(text), null, text);
});

test('설정 찾기에서는 동사가 없어도 해석하고 누른 뒤에만 저장한다', () => {
  const { tune, config, undo, writes } = setup();
  assert.deepEqual(tune.peek('다크 모드'), { label: '화면을 어둡게', done: false, locked: false, manual: false, place: 'look' });
  assert.equal(tune.peek('존댓말로 바꿔 줘').label, '말투를 존댓말로');
  assert.equal(tune.peek('아침 인사 9시').label, '아침 인사를 오전 9시로');
  assert.equal(writes.length, 0);
  const result = tune.apply('어둡게');
  assert.equal(result.ok, true);
  assert.ok(result.undo);
  assert.deepEqual(writes, [{ app: { theme: 'dark' } }]);
  assert.equal(tune.peek('어둡게').done, true);
  assert.equal(tune.apply('어둡게').undo, undefined);
  assert.equal(writes.length, 1);
  assert.equal(undo.run(result.undo).ok, true);
  assert.equal(config.app.theme, 'light');
});

test('실제 대화 진입점에서 친 말만 설정을 바꾸고 되돌리기 묶음에 담는다', async () => {
  const { instant, undo, config } = makeCozy();
  const went = [];
  const engine = { busy: () => false, stop: () => false, run: async ({ text }) => { went.push(text); return { ok: true }; } };
  const chat = createChatService({
    instant, undo, direct: engine, openCode: engine, useOpenCode: () => false, policyBroken: () => false
  });
  const text = '어둡게 해 줘';
  chat.fromButton(text);
  await chat.run({ text });
  assert.deepEqual(went, [text]);
  assert.equal(config.app.theme, 'light');
  await chat.run({ text, typed: true });
  assert.equal(config.app.theme, 'dark');
  await chat.run({ text: '되돌려 줘', typed: true });
  assert.equal(config.app.theme, 'light');
  assert.deepEqual(went, [text]);
});

test('다른 곳에서 바꾼 설정과 새로 잠긴 설정은 되돌릴 때 건드리지 않는다', () => {
  const locked = [];
  const { tune, config, writes, undo } = setup({ locked });
  const result = tune.apply('밤 9시부터 아침 8시까지 조용히 해 줘');
  assert.deepEqual(writes[0], { proactive: { quietStart: '21:00' } });
  config.proactive.quietStart = '22:30';
  assert.equal(undo.run(result.undo).skipped.length, 1);
  assert.equal(config.proactive.quietStart, '22:30');
  const next = tune.apply('저녁 7시부터 아침 9시까지 조용히 해 줘');
  locked.push('proactive.quietStart');
  const back = undo.run(next.undo);
  assert.equal(back.did.length, 1);
  assert.equal(back.skipped.length, 1);
  assert.equal(config.proactive.quietStart, '19:00');
  assert.equal(config.proactive.quietEnd, '08:00');
});

test('잠금과 저장 결과를 확인하며, 두 칸 중 하나라도 잠기면 적용하지 않는다', async () => {
  const { config, tell, cozy } = makeCozy({ locked: ['app.theme', 'proactive.quietEnd'] });
  assert.match((await tell('어둡게 해 줘')).content, /팀에서 정해 둔 값이라 못 바꿔/);
  assert.equal(config.app.theme, 'light');
  assert.equal(cozy.tune.peek('조용한 시간 저녁 7시부터 아침 9시까지').locked, true);
  assert.equal(cozy.tune.apply('조용한 시간 밤 9시부터 아침 9시까지').ok, false);
  assert.equal(config.proactive.quietStart, '19:00');

  const { tune } = setup({ save: false });
  const res = tune.apply('어둡게');
  assert.deepEqual(res, { ok: false, text: '설정을 바꾸지 못했어.', error: '설정을 바꾸지 못했어.', place: 'look' });
});

test('권한을 넓히는 말과 점 경로는 저장 요청을 만들지 않는다', () => {
  const { tune, writes } = setup();
  for (const [text, place] of [['화면 대신 하기 켜 줘', 'computer'], ['클립보드 읽기 켜 줘', 'capabilities']]) {
    assert.equal(tune.match(text), null, text);
    assert.equal(tune.peek(text).manual, true, text);
    assert.equal(tune.peek(text).place, place, text);
    const res = tune.apply(text);
    assert.equal(res.ok, false, text);
    assert.equal(res.place, place, text);
    assert.equal(res.error, '이건 직접 눌러서 켜 줘.');
  }
  for (const path of [
    'capabilities.clipboard', 'computer.mode', 'files.allowedDirs', 'folder.run', 'connections.enabledMine',
    'team.dir', 'ledger.auto', 'peers.awake', 'mail.folder', 'engine.kind', 'opencode.model', 'llm.baseUrl',
    'update.auto', 'chat.keepPast', 'documents.sealed', 'app.keepDays', 'constructor.prototype'
  ]) {
    assert.equal(tune.match(path + ' 켜 줘'), null, path);
    assert.equal(tune.apply(path + ' 켜 줘').ok, false, path);
  }
  assert.equal(tune.run({ kind: 'tune', values: { 'capabilities.clipboard': true } }, { say: (casual) => casual }).ok, false);
  assert.deepEqual(writes, []);
});

test('명령 전체가 맞을 때만 가로챈다', () => {
  const { tune } = setup();
  for (const text of [
    '존댓말로 바꿔 줘', '이 메일 존댓말로 바꿔 줘', '크게 해 줘', '더 짧게', '표를 크게 그려 줘',
    '내일 아침 9시로 회의 바꿔 줘', '아침 인사 메일 써 줘', '할 일 알림 9시로 해 줘',
    '밤 9시부터 아침 8시까지 뭐 했어', '고객을 뭐라고 불러야 해', '김 대리를 형이라고 불러 줘',
    '어둡게 나온 사진 고쳐 줘', '글씨 크게 쓴 안내문 만들어 줘', '어둡게', '아침 인사 9시'
  ]) assert.equal(tune.match(text), null, text);
});

test('좁히기와 브라우저는 바로 바꾸고, 일반 부탁과 덜 묻기는 넘긴다', async () => {
  const { tell, config, cozy } = makeCozy();
  config.approval.mode = 'auto';
  await tell('바꿀 때마다 물어봐');
  assert.equal(config.approval.mode, 'ask');
  await tell('웹 로그인 기억하지 마');
  assert.equal(config.web.logins, false);
  await tell('지난 대화 남기지 마');
  assert.equal(config.chat.keepPast, false);
  await tell('엣지로 열어 줘');
  assert.equal(config.web.browser, 'edge');
  await tell('아침 인사 9시로');
  assert.equal(config.proactive.morning, '09:00');
  for (const text of ['알아서 해 줘', '이제 그만 좀 물어봐', '중요한 것만 물어봐', '이 메일 알아서 정리해 줘', '이 사이트 엣지로 열어 줘', '웹 로그인 기억해 줘']) {
    assert.equal(cozy.tune.match(text), null, text);
  }
});

test('대화에서 설정별 표현과 범위를 처리한다', async () => {
  const { tell, config } = makeCozy();
  for (const [text, box, key, value] of [
    ['존댓말로 말해 줘', 'persona', 'speech', 'jondaemal'],
    ['반말로 말해 줘', 'persona', 'speech', 'banmal'],
    ['존댓말 써 줘', 'persona', 'speech', 'jondaemal'],
    ['말 편하게 해', 'persona', 'speech', 'banmal'],
    ['다크 모드 켜 줘', 'app', 'theme', 'dark'],
    ['다크 모드 꺼 줘', 'app', 'theme', 'light'],
    ['화면 색은 윈도우 따라가게 해 줘', 'app', 'theme', 'system'],
    ['밝게 해 줘', 'app', 'theme', 'light'],
    ['글씨 크게 해 줘', 'app', 'textSize', 'large'],
    ['글자 더 크게', 'app', 'textSize', 'xlarge'],
    ['글자 작게', 'app', 'textSize', 'large'],
    ['글씨 제일 크게', 'app', 'textSize', 'xlarge'],
    ['글자 크기 보통으로', 'app', 'textSize', 'normal'],
    ['캐릭터 크게', 'pet', 'size', 200],
    ['냥몽 더 크게', 'pet', 'size', 220],
    ['캐릭터 작게', 'pet', 'size', 110],
    ['캐릭터 더 작게', 'pet', 'size', 90],
    ['너 좀 커져', 'pet', 'size', 200],
    ['너 좀 작아져', 'pet', 'size', 110],
    ['캐릭터 보통 크기로', 'pet', 'size', 150],
    ['숨어 줘', 'pet', 'visible', false],
    ['다시 나와 줘', 'pet', 'visible', true],
    ['캐릭터 숨겨 줘', 'pet', 'visible', false],
    ['캐릭터 보여 줘', 'pet', 'visible', true],
    ['항상 위에 두기 꺼 줘', 'pet', 'alwaysOnTop', false],
    ['저전력 모드 켜 줘', 'pet', 'lowPower', true],
    ['캐릭터 반응 꺼 줘', 'pet', 'reactions', false],
    ['꽃 보이기 꺼 줘', 'care', 'enabled', false],
    ['빠른 창 단축키 꺼 줘', 'shortcut', 'enabled', false],
    ['윈도우 켤 때 같이 켜져 줘', 'app', 'autostart', true],
    ['자동 시작 꺼 줘', 'app', 'autostart', false],
    ['조용히 해 줘', 'pet', 'dnd', true],
    ['이제 말 걸어도 돼', 'pet', 'dnd', false],
    ['방해 금지 켜 줘', 'pet', 'dnd', true],
    ['방해 금지 꺼 줘', 'pet', 'dnd', false],
    ['먼저 말 걸지 마', 'proactive', 'enabled', false],
    ['먼저 말 걸어 줘', 'proactive', 'enabled', true],
    ['먼저 말 걸기 꺼 줘', 'proactive', 'enabled', false],
    ['먼저 말 거는 거 가끔만', 'proactive', 'maxPerHour', 1],
    ['먼저 말 거는 거 보통으로', 'proactive', 'maxPerHour', 3],
    ['먼저 말 거는 거 자주', 'proactive', 'maxPerHour', 6],
    ['되풀이하는 일 묻지 마', 'proactive', 'habits', false],
    ['되풀이하는 일 물어봐 줘', 'proactive', 'habits', true],
    ['나를 대장이라고 불러 줘', 'user', 'nickname', '대장'],
    ['네 이름은 이제 별몽이야', 'pet', 'name', '별몽'],
    ['별몽 더 크게', 'pet', 'size', 180],
    ['너를 반짝!!이라고 부를게', 'pet', 'name', '반짝']
  ]) {
    assert.equal((await tell(text))?.type, 'final', text);
    assert.equal(config[box][key], value, text);
  }
});

test('인사와 조용한 시간은 시각을 확인해서 저장한다', async () => {
  const { tell, config } = makeCozy();
  for (const [text, key, expected] of [
    ['아침 인사를 9시에 해 줘', 'morning', '09:00'],
    ['퇴근 인사 6시 반으로 바꿔 줘', 'evening', '18:30'],
    ['퇴근 인사 18:30으로 바꿔 줘', 'evening', '18:30'],
    ['퇴근 인사 17시 20분으로 해 줘', 'evening', '17:20'],
    ['아침 인사 오후 1시로 바꿔 줘', 'morning', '13:00'],
    ['아침 인사 오전 12시로 바꿔 줘', 'morning', '00:00'],
    ['조용한 시간 저녁 7시부터 아침 8시까지로 해 줘', 'quietStart', '19:00'],
    ['밤 9시부터 아침 7시까지 조용히 해 줘', 'quietEnd', '07:00']
  ]) {
    assert.equal((await tell(text))?.type, 'final', text);
    assert.equal(config.proactive[key], expected, text);
  }
  // 자정 뒤의 "밤", 오전·오후를 말하지 않은 시각
  for (const [text, start, end] of [
    ['밤 12시부터 아침 8시까지', '00:00', '08:00'], ['밤 11시부터 밤 1시까지', '23:00', '01:00'], ['낮 12시부터 낮 1시까지', '12:00', '13:00'],
    ['10시부터 7시까지', '22:00', '07:00'], ['밤 10시부터 7시까지', '22:00', '07:00'], ['11시부터 아침 8시까지', '23:00', '08:00'],
    ['9시부터 6시까지', '09:00', '18:00'], ['오전 9시부터 6시까지', '09:00', '18:00'], ['12시부터 1시까지', '12:00', '13:00'], ['1시부터 3시까지', '13:00', '15:00'],
    ['10시부터 11시 반까지', '10:00', '11:30'], ['22시부터 8시까지', '22:00', '08:00'], ['9시부터 18시까지', '09:00', '18:00'], ['10:00부터 07:00까지', '10:00', '07:00']
  ]) {
    await tell(text + ' 조용히 해 줘');
    assert.deepEqual([config.proactive.quietStart, config.proactive.quietEnd], [start, end], text);
  }
  const { tune } = setup();
  for (const text of ['퇴근 인사 25시로 해 줘', '아침 인사 9시 60분에 해 줘', '아침 인사 오후 13시로 바꿔 줘',
    '밤 9시부터 아침 0시까지 조용히 해 줘', '나를 !!!라고 불러 줘', '나를 라고 불러 줘', '네 이름은 이제 !!!이야']) {
    assert.equal(tune.peek(text), null, text);
    assert.equal(tune.match(text), null, text);
  }
  const nickname = '가'.repeat(24);
  assert.ok(tune.apply('나를 ' + nickname + '라고 불러 줘').ok);
  for (const text of ['어둡게', '아침 인사 9시', '캐릭터 크게', '클립보드 읽기 켜 줘']) {
    assert.ok(places.ALL.some((p) => p.id === tune.peek(text).place), text);
  }
});
