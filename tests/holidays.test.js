'use strict';
// 공휴일, 근무일 세기, 나라별 시각
const test = require('node:test');
const assert = require('node:assert/strict');
const { ofYear, isWorkday, upcoming, keyOf } = require('../app/main/holidays');
const { createZones } = require('../app/main/agent/instant/zones');
const { parseDue } = require('../app/main/agent/instant/dates');
const { createScheduler } = require('../app/main/proactive/scheduler');
const { DEFAULTS } = require('../app/main/config');
const { makeCozy } = require('./helpers/cozy');

const extra = (year) => [...ofYear(year)].filter(([, name]) => /대체/.test(name)).map(([day]) => day.slice(5));

test('공휴일: 관보에 나온 날짜와 같다', () => {
  assert.deepEqual([...ofYear(2027).keys()].map((k) => k.slice(5)), ['01-01', '02-06', '02-07', '02-08', '02-09', '03-01', '05-01', '05-03', '05-05', '05-13', '06-06', '07-17', '07-19', '08-15', '08-16', '09-14', '09-15', '09-16', '10-03', '10-04', '10-09', '10-11', '12-25', '12-27']);
  assert.equal(extra(2027).length, 7);
  assert.deepEqual(extra(2025), ['03-03', '05-06', '10-08'], '2025년은 노동절과 제헌절이 아직 공휴일이 아니다');
  assert.equal(ofYear(2025).has('2025-07-17'), false); assert.equal(ofYear(2026).get('2026-07-17'), '제헌절'); assert.equal(ofYear(2026).get('2026-02-17'), '설날'); assert.equal(ofYear(2028).get('2028-10-03').includes('추석'), true);
});

test('근무일: 공휴일과 회사가 따로 쉬는 날을 뺀다', () => {
  const day = (m, d, y = 2027) => new Date(y, m - 1, d); const more = new Set(['2027-01-04']);
  assert.deepEqual([isWorkday(day(1, 1)), isWorkday(day(1, 4)), isWorkday(day(1, 4), more), isWorkday(day(1, 2))], [false, true, false, false]);
  assert.deepEqual(upcoming(new Date(2026, 11, 25), 2, more).map((x) => [keyOf(x.date), x.name]), [['2027-01-01', '새해 첫날'], ['2027-01-04', '우리 회사 쉬는 날']]);
});

test('근무일 세기와 다음 공휴일은 말로 물어도 맞다', async () => {
  const { tell } = makeCozy({ at: new Date(2026, 11, 28, 10) });
  assert.match((await tell('근무일로 5일 뒤 며칠이야?')).content, /^1\/5\(화\)/); assert.match((await tell('다음 공휴일 언제야?')).content, /1\/1\(금\) 새해 첫날.*4일 남았어/s);
  assert.match((await tell('1월 5일까지 근무일 며칠 남았어?')).content, /근무일로 5일 남았어/);
  for (const text of ['공휴일', '휴일 근무 신청서 써 줘', '근무일 규정 알려 줘']) assert.equal(await tell(text), null, text);
});

test('시차: 서머타임과 날짜 넘김을 맞게 셈하고, 두 쪽 근무 시간이 겹치는 때를 찾는다', async () => {
  const winter = makeCozy({ at: new Date(2026, 11, 28, 10) }); const summer = makeCozy({ at: new Date(2026, 6, 6, 10) });
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Asia/Seoul') return; // 셈의 기준이 이 PC의 시간대다
  assert.match((await winter.tell('미국 서부 지금 몇 시야?')).content, /12\/27\(일\) 오후 5:00.*17시간 늦/s); assert.match((await summer.tell('미국 서부 지금 몇 시야?')).content, /오후 6:00.*16시간 늦/s);
  const xmas = makeCozy({ at: new Date(2026, 11, 25, 22, 0) }); assert.match((await xmas.tell('미국 서부 지금 몇 시야?')).content, /오전 9시는 우리 시각으로 12\/29\(화\) 오전 2:00/, '성탄절은 그쪽도 쉰다'); assert.match((await xmas.tell('일본 지금 몇 시야?')).content, /12\/28\(월\) 오전 9:00/);
  assert.match((await winter.tell('인도 내일 오후 3시면 우리 몇 시야?')).content, /12\/29\(화\) 오후 6:30/);
  const back = makeCozy({ at: new Date('2026-11-01T04:30:00Z') }); assert.match((await back.tell('뉴욕 3시간 뒤면 한국 몇 시야?')).content, /오전 2:30 → 우리 \*\*11\/1\(일\) 오후 4:30/, '한 시간이 되풀이되는 밤에도 흐른 시간으로 센다');
  const meet = await winter.tell('인도랑 회의하기 좋은 시간'); assert.match(meet.content, /둘 다 근무 시간/); assert.match(meet.chips[0].copy, /^Would .*work for you\?$/); assert.match((await winter.tell('미국 동부랑 회의하기 좋은 시간')).content, /넓혀 봤어/);
});

test('시차: 이름 붙인 곳을 기억하고, 사람 이름은 적지 않는다', async () => {
  const { tell, cozy } = makeCozy(); await tell('고객A 본사 시간대는 인도야'); assert.deepEqual(cozy.zones.places(), ['고객A 본사']); assert.match((await tell('고객A 본사 지금 몇 시야?')).content, /^고객A 본사는 지금/);
  assert.match((await tell('홍길동 시간대는 인도야')).content, /적어 두지 않았어/); assert.deepEqual(cozy.zones.places(), ['고객A 본사']);
  const site = createZones({ store: { kv: { get: () => [], set() {} } }, site: () => ({ places: new Map([['고객B 공장', '독일']]), holidays: new Set() }) }); assert.equal(site.match('고객B 공장 지금 몇 시야', new Date()).zone, 'Europe/Berlin');
});

test('날짜: 연말에 말한 "1월 5일"은 내년이고, 지난 11월은 내년으로 넘기지 않는다', () => {
  const now = new Date(2026, 11, 28, 10); assert.equal(parseDue('1월 5일 오후 3시', now)?.getFullYear(), 2027); assert.equal(parseDue('12월 30일 오후 3시', now)?.getFullYear(), 2026);
});

test('먼저 말 걸기: 공휴일에는 아침 인사를 하지 않고, 할 말이 없을 때만 작은 말을 건넨다', async () => {
  async function run(day, hour) {
    const spoken = []; const kv = new Map(); const store = { kv: { get: (k, d) => kv.get(k) ?? d, set: (k, v) => kv.set(k, v) }, todos: { dueForReminder: () => [], list: () => [] } };
    const scheduler = createScheduler({ getConfig: () => DEFAULTS, store, now: () => new Date(2026, 11, day, hour, 0), connectors: { pollAll: async () => ({ added: [], errors: [] }) }, say: (m) => spoken.push(m.text), nudge: () => ({ text: '선물' }) });
    await scheduler.tick(); return spoken;
  }
  const workday = await run(24, 9); assert.equal(workday.length, 1); assert.notEqual(workday[0], '선물');
  assert.deepEqual(await run(25, 9), ['선물'], '성탄절에는 아침 인사 대신 할 말이 있을 때만'); assert.deepEqual(await run(25, 22), [], '조용한 시간');
});
