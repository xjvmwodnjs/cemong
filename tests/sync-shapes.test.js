'use strict';
// 사내 시스템마다 다른 날짜 모양과 결과 모양을 알아보는지 본다. 값은 모두 지어낸 것이다.
const assert = require('node:assert/strict');
const test = require('node:test');
const { toIso, fillTimes } = require('../app/main/sync/time');
const { suggestList, plan, buildRule } = require('../app/main/integrations/suggest');
const { readRule } = require('../app/main/sync/rules');

test('여러 모양의 날짜를 같은 때로 읽고, 없는 날짜는 지어내지 않는다', () => {
  const same = new Date(2026, 11, 24, 9, 30).toISOString();
  for (const v of ['20261224093000', '202612240930', 20261224093000, '2026.12.24 09:30', '2026/12/24 09:30:00', '2026. 12. 24. 09:30', '2026.12.24(목) 09:30', '2026년 12월 24일 오전 9:30', '2026-12-24 09:30', '2026-12-24T09:30:00', '2026-12-24T09:30:00.0000000', +new Date(2026, 11, 24, 9, 30), String(+new Date(2026, 11, 24, 9, 30) / 1000), `/Date(${+new Date(2026, 11, 24, 9, 30)})/`]) assert.equal(toIso(v), same, String(v));
  assert.equal(toIso('2026.12.24 오후 2:05'), new Date(2026, 11, 24, 14, 5).toISOString());
  for (const v of ['20261224', 20261224, '2026.12.24', '2026-12-24', '2026년 12월 24일']) assert.equal(toIso(v), new Date(2026, 11, 24).toISOString(), String(v));
  for (const v of ['', null, undefined, true, '어제', '20261324', '2026.13.45', {}, []]) assert.equal(toIso(v), '', String(v));
});

test('부를 때 쓰는 날짜 모양을 고를 수 있고, 숫자는 숫자로 넘긴다', () => {
  const since = new Date(2026, 11, 24, 9, 5, 7);
  const times = { since, now: since, today: new Date(2026, 11, 24), tomorrow: new Date(2026, 11, 25), nextweek: new Date(2026, 11, 31) };
  const f = (v) => fillTimes(v, times);
  assert.equal(f('{sinceYmdHms}'), '20261224090507');
  assert.equal(f('{sinceYmd}'), '20261224');
  assert.equal(f('{sinceDate}'), '2026-12-24');
  assert.equal(f('{sinceLocal}'), '2026-12-24T09:05:07');
  assert.equal(f('{since}'), since.toISOString());
  assert.equal(f('{today}'), '2026-12-24');
  assert.equal(f('{nextweekYmd}235959'), '20261231235959');
  assert.equal(f('{todayIso}'), new Date(2026, 11, 24).toISOString());
  assert.strictEqual(f('{sinceMs}'), +since);
  assert.strictEqual(f('{sinceSec}'), Math.floor(+since / 1000));
  assert.equal(f('{id} {모름}'), '{id} {모름}');
});

test('메일 목록의 모양이 달라도 제목, 보낸 곳, 때, 본문 칸을 찾는다', () => {
  const a = suggestList({ data: { messages: [{ mailId: 'm1', subject: '가', sender: { name: '구매팀', address: 'a@b.test' }, receivedAt: '2026-12-24T00:00:00Z', read: false }], nextCursor: 'x' } }, 'mail');
  assert.equal(a.items, 'data.messages');
  assert.deepEqual(a.map, { id: 'mailId', title: 'subject', from: 'sender.name', at: 'receivedAt' });
  assert.equal(a.next, 'data.nextCursor');
  const b = suggestList({ value: [{ id: 'AAA', subject: '나', bodyPreview: '앞부분', receivedDateTime: '2026-12-24T00:00:00Z', from: { emailAddress: { name: '품질', address: 'q@b.test' } }, body: { contentType: 'text', content: '본문 글' } }] }, 'mail');
  assert.deepEqual(b.map, { id: 'id', title: 'subject', text: 'body.content', from: 'from.emailAddress.name', at: 'receivedDateTime' });
  const c = suggestList([{ mailSeq: 12, mailTitle: '다', sendNm: '가', rcvDt: '20261224093000', contents: '본문' }], 'mail');
  assert.equal(c.items, '');
  assert.equal(c.map.id, 'mailSeq'); assert.equal(c.map.title, 'mailTitle'); assert.equal(c.map.at, 'rcvDt'); assert.equal(c.map.text, 'contents');
  const d = suggestList({ value: [{ id: 'e', subject: '회의', start: { dateTime: '2026-12-24T09:00:00.0000000', timeZone: 'Korea Standard Time' }, end: { dateTime: '2026-12-24T10:00:00.0000000', timeZone: 'Korea Standard Time' }, location: { displayName: '3층' }, attendees: [] }] }, 'event');
  assert.deepEqual(d.map, { id: 'id', title: 'subject', start: 'start.dateTime', end: 'end.dateTime', place: 'location.displayName', people: 'attendees' });
  assert.equal(suggestList({ ok: true, list: [] }, 'mail'), null, '빈 목록에서는 짐작하지 않는다');
  assert.equal(suggestList({ rows: [{ alpha: 1, beta: 2 }] }, 'mail'), null, '번호 칸이 없으면 지어내지 않는다');
});

const tool = (name, props, required = [], more = {}) => ({ name, description: name, risk: 'read', path: `/${name}`, parameters: { type: 'object', required, properties: props }, ...more });
test('도구의 인자를 보고 목록과 한 건 읽기를 나누고, 날짜 적는 법을 따른다', () => {
  const tools = [
    tool('getMail', { mailId: { type: 'string' } }, ['mailId'], { path: '/mails/{mailId}' }),
    tool('listMails', { fromDate: { type: 'string', description: 'yyyyMMddHHmmss' }, toDate: { type: 'string', description: 'yyyyMMdd' }, pageSize: { type: 'integer', maximum: 10 }, pageNo: { type: 'integer' }, folder: { type: 'string' } }, ['fromDate']),
    { ...tool('deleteMail', { mailId: { type: 'string' } }, ['mailId']), risk: 'off' }
  ];
  const how = plan(tools, 'mail');
  assert.equal(how.list.name, 'listMails');
  assert.deepEqual(how.args, { fromDate: '{sinceYmdHms}', toDate: '{nowYmd}', pageSize: 10 });
  assert.deepEqual(how.page, { arg: 'pageNo', start: 1, step: 1 });
  assert.equal(how.one.tool.name, 'getMail');
  const { rule, missing } = buildRule({ id: 'mail', label: '받은 메일', kind: 'mail', nameOf: (t) => `api_mail_${t.name}`, how, listValue: { list: [{ mailId: '1', subject: '가', regDt: '20261224090000' }] }, oneValue: { data: { mailId: '1', content: '본문' } } });
  assert.deepEqual(missing, []);
  assert.deepEqual(rule.detail, { from: 'api_mail_getMail', args: { mailId: '{id}' }, map: { text: 'data.content' } });
  assert.equal(readRule(rule).items, 'list');
  assert.equal(plan([tool('listAll', { userKey: { type: 'string' } }, ['userKey'])], 'mail'), null, '모르는 필수 값이 있으면 멋대로 부르지 않는다');
});
