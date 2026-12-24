'use strict';
// 자동 수집: 켠 것만, 정해진 간격으로, 같은 것은 한 번만. 메신저는 팀 정책이 허용할 때만.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DEFAULTS } = require('../app/main/config');
const { openStore } = require('../app/main/store/db');
const { tag } = require('../app/main/privacy/clean');
const { createFeeder } = require('../app/main/ingest/feed');
const { createSync } = require('../app/main/sync');
const { readRule } = require('../app/main/sync/rules');
const { createRegistry } = require('../app/main/agent/registry');

const MAIL = { id: 'inbox', label: '받은 메일', kind: 'mail', from: 'api_mail_list', args: { since: '{since}' }, everyMin: 10, items: 'data.messages', limit: 2,
  map: { id: 'mailId', title: 'subject', from: 'sender.name', at: 'receivedAt' }, detail: { from: 'api_mail_get', args: { mailId: '{id}' }, map: { text: 'body' } } };

function setup(t, rules, { on = rules.map((r) => r.id), locked = {}, read }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-sync-'));
  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, `\uFEFF${JSON.stringify({ sync: rules })}`);
  const store = openStore(':memory:');
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const config = structuredClone(DEFAULTS);
  Object.assign(config.sync, { on, ...locked.sync });
  const calls = [];
  let clock = new Date('2026-12-24T09:00:00+09:00');
  const readRaw = async (name, args) => { calls.push({ name, args }); return read(name, args, calls.length); };
  const sync = createSync({ files: () => [file], store, feeder: createFeeder({ store, getConfig: () => config }), getConfig: () => config, policy: () => ({ locked }), readRaw, now: () => clock });
  return { sync, store, config, calls, later: (min) => { clock = new Date(+clock + min * 60000); return clock; }, now: () => clock };
}
const mails = (n) => ({ ok: true, value: { data: { messages: Array.from({ length: n }, (_, i) => ({ mailId: i + 1, subject: `제목 ${i + 1}`, sender: { name: '고객A' }, receivedAt: '2026-12-24T08:00:00+09:00' })) } } });

test('목록과 본문을 나눠 읽고, 같은 메일은 한 번만, 남은 것은 다음에 이어 읽는다', async (t) => {
  const s = setup(t, [MAIL], { read: (name, args) => (name === 'api_mail_list' ? mails(3) : { ok: true, value: { body: `<p>본문 ${args.mailId}</p>` } }) });
  const first = await s.sync.poll();
  assert.deepEqual(first.added.map((f) => f.title), ['제목 1', '제목 2']);
  assert.match(first.added[0].text, /보낸 사람: 고객A[\s\S]*본문 1/);
  assert.doesNotMatch(first.added[0].text, /<p>/);
  assert.equal(first.added[0].kind, 'mail');
  assert.equal(first.added[0].meta.externalId, tag('1'), '메일 번호는 알아볼 수 없는 번호로 적는다');
  assert.equal(s.sync.due(s.later(5)), false);
  assert.equal(s.sync.due(s.later(5)), true);
  const since = s.calls[0].args.since;
  assert.deepEqual((await s.sync.poll()).added.map((f) => f.title), ['제목 3']);
  const lists = s.calls.filter((c) => c.name === 'api_mail_list');
  assert.equal(lists[1].args.since, since, '다 못 읽었으면 시작 시각을 옮기지 않는다');
  s.later(10);
  await s.sync.poll();
  assert.equal(s.calls.at(-1).args.since, new Date(+s.now() - 20 * 60000).toISOString(), '지난번 시각에서 10분을 겹쳐 읽는다');
  assert.equal(s.store.feeds.list({}).length, 3, '겹쳐 읽어도 두 번 넣지 않는다');
});

test('본문을 읽다가 끊겨도 읽은 것은 남기고 다음에 이어 간다', async (t) => {
  let broken = true;
  const s = setup(t, [MAIL], { read: (name, args) => (name === 'api_mail_list' ? mails(2) : args.mailId === '2' && broken ? { ok: false, error: '잠깐 막혔어.' } : { ok: true, value: { body: `본문 ${args.mailId}` } }) });
  const first = await s.sync.poll();
  assert.equal(first.added.length, 1);
  assert.deepEqual(first.errors, ['받은 메일: 잠깐 막혔어.']);
  assert.equal(s.sync.list().items[0].note, '잠깐 막혔어.');
  broken = false;
  s.later(10);
  assert.deepEqual((await s.sync.poll()).added.map((f) => f.title), ['제목 2']);
  assert.equal(s.sync.list().items[0].note, '');
});

test('켜지 않은 것은 부르지 않고, 메신저는 팀 정책 없이는 켤 수 없다', async (t) => {
  const chat = { id: 'talk', label: '메신저', kind: 'chat', from: 'db_talk_recent', map: { id: 'id', text: 'msg' } };
  const read = () => ({ ok: true, value: [{ id: 1, msg: '안녕' }] });
  const s = setup(t, [MAIL, chat], { on: ['talk'], read });
  s.config.sync.chat = true; // 사용자가 설정 파일을 고쳐도 정책이 없으면 안 된다
  assert.deepEqual((await s.sync.poll()).added, []);
  assert.equal(s.calls.length, 0);
  assert.match(s.sync.choose('talk', true).error, /정책/);
  assert.deepEqual(s.sync.choose('inbox', true).patch, { sync: { on: ['talk', 'inbox'] } });
  const open = setup(t, [chat], { locked: { sync: { chat: true } }, read });
  assert.equal((await open.sync.poll()).added.length, 1);
});

test('일정은 통째로 바꾸고 오늘 것을 순서대로 준다', async (t) => {
  let items = [{ no: 'b', name: '주간 회의', s: '2026-12-24 14:00', e: '2026-12-24 15:00' }, { no: 'a', name: '고객A 미팅', s: 1798075800 }];
  const s = setup(t, [{ id: 'cal', kind: 'event', from: 'api_cal_list', args: { from: '{today}', to: '{tomorrow}' }, map: { id: 'no', title: 'name', start: 's', end: 'e' } }], { read: () => ({ ok: true, value: items }) });
  await s.sync.poll();
  assert.deepEqual(s.calls[0].args, { from: '2026-12-24', to: '2026-12-25' });
  assert.deepEqual(s.sync.calendar.list().map((e) => e.title), ['고객A 미팅', '주간 회의']);
  items = [];
  s.later(10);
  await s.sync.poll();
  assert.equal(s.sync.calendar.list().length, 0);
});

test('잘못 적은 수집은 어디가 틀렸는지 알려 준다', async (t) => {
  assert.throws(() => readRule({ ...MAIL, map: { title: 'subject' } }), /map\.id/);
  assert.throws(() => readRule({ ...MAIL, from: '메일' }), /from/);
  assert.throws(() => readRule({ ...MAIL, evryMin: 3 }), /evryMin/);
  assert.throws(() => readRule({ ...MAIL, map: { id: 'a', title: '__proto__ x' } }), /map\.title/);
  const s = setup(t, [MAIL, { id: 'bad', kind: 'mail' }], { read: () => ({ ok: true, value: { data: {} } }) });
  assert.deepEqual(s.sync.list().errors.map((e) => e.id), ['bad']);
  assert.match((await s.sync.poll()).errors[0], /목록을 못 찾았어/);
});

test('미리보기는 저장하지 않고 어느 칸이 비었는지 알려 준다', async (t) => {
  const s = setup(t, [MAIL, { ...MAIL, id: 'wrong', map: { ...MAIL.map, id: 'no' } }, { ...MAIL, id: 'place', items: 'data.list' }], { on: [], read: (name, args) => (name === 'api_mail_list' ? mails(3) : { ok: true, value: { body: `본문 ${args.mailId}` } }) });
  const good = await s.sync.preview('inbox');
  assert.equal(good.ok, true);
  assert.equal(good.total, 3);
  assert.ok(good.fields.every((f) => f.filled === 1), '본문은 한 건만 열어 본다');
  assert.match(s.calls[0].args.since, /^2026-12-23T/, '아직 켜지 않았어도 처음 읽을 때의 시각을 넣는다');
  assert.equal(s.store.feeds.list({}).length, 0);
  const wrong = await s.sync.preview('wrong');
  assert.equal(wrong.ok, false);
  assert.equal(wrong.looked, 0);
  assert.match((await s.sync.preview('place')).error, /data\.list/);
  assert.match((await s.sync.preview('none')).error, /inbox/);
});

test('여러 쪽으로 나뉜 목록을 끝까지 읽고, 한 번에 넣을 수보다 많으면 다음에 이어 간다', async (t) => {
  const many = Array.from({ length: 5 }, (_, i) => ({ mailId: i + 1, subject: `제목 ${i + 1}` }));
  const body = (args) => ({ ok: true, value: { body: `본문 ${args.mailId}` } });
  const byToken = { read: (name, args) => { if (name !== 'api_mail_list') return body(args); const at = Number(args.cursor || 0); return { ok: true, value: { data: { messages: many.slice(at, at + 2), next: at + 2 < many.length ? String(at + 2) : null } } }; } };
  const s = setup(t, [{ ...MAIL, limit: 10, page: { arg: 'cursor', next: 'data.next' } }], byToken);
  assert.equal((await s.sync.poll()).added.length, 5);
  assert.deepEqual(s.calls.filter((c) => c.name === 'api_mail_list').map((c) => c.args.cursor), [undefined, '2', '4']);

  const few = setup(t, [{ ...MAIL, limit: 2, page: { arg: 'cursor', next: 'data.next' } }], byToken);
  const got = [];
  for (let i = 0; i < 3; i += 1) { got.push((await few.sync.poll()).added.length); few.later(10); }
  assert.deepEqual(got, [2, 2, 1]);

  const byNumber = setup(t, [{ ...MAIL, limit: 10, page: { arg: 'offset', start: 0, step: 2 } }], { read: (name, args) => (name === 'api_mail_list' ? { ok: true, value: { data: { messages: many.slice(args.offset, args.offset + 2) } } } : body(args)) });
  assert.equal((await byNumber.sync.poll()).added.length, 5);

  const full = setup(t, [{ ...MAIL, args: { size: 5 } }], { on: [], read: (name, args) => (name === 'api_mail_list' ? mails(5) : body(args)) });
  assert.match((await full.sync.preview('inbox')).note, /5개까지만/);
});

test('본문이 같아도 번호가 다른 메일은 따로 넣는다', async (t) => {
  const s = setup(t, [{ ...MAIL, limit: 5, map: { id: 'mailId', title: 'subject' } }], { read: (name) => (name === 'api_mail_list' ? mails(2) : { ok: true, value: { body: '확인했습니다' } }) });
  assert.deepEqual((await s.sync.poll()).added.map((f) => f.title), ['제목 1', '제목 2']);
});

test('메신저 도구를 메일이라고 적으면 받지 않는다', () => {
  assert.throws(() => readRule({ ...MAIL, from: 'api_chat_list' }), /chat으로/);
  assert.throws(() => readRule({ ...MAIL, detail: { ...MAIL.detail, from: 'mcp_messenger_read' } }), /chat으로/);
  assert.throws(() => readRule({ ...MAIL, page: { arg: 'cursor', next: 'a b' } }), /page/);
});

test('시각을 숫자로 두는 곳에는 숫자로 넘긴다', async (t) => {
  const s = setup(t, [{ ...MAIL, args: { ms: '{sinceMs}', sec: '{sinceSec}', text: 'at>{sinceMs}', iso: '{since}' } }], { on: [], read: (name, args) => (name === 'api_mail_list' ? mails(1) : { ok: true, value: { body: `본문 ${args.mailId}` } }) });
  await s.sync.preview('inbox');
  const { ms, sec, text, iso } = s.calls[0].args;
  assert.equal(ms, +new Date(iso));
  assert.equal(sec, Math.floor(ms / 1000));
  assert.equal(text, `at>${ms}`);
});

test('자동으로 가져오는 도구에는 자료를 먼저 보라는 말이 붙고, 끄면 사라진다', async (t) => {
  const cal = { id: 'cal', kind: 'event', from: 'api_cal_list', map: { id: 'no', title: 'name', start: 's' } };
  const s = setup(t, [MAIL, cal], { on: ['inbox', 'cal'], read: () => mails(0) });
  const tool = (name) => ({ name, description: '설명', risk: 'external', capability: 'connections', parameters: { type: 'object', properties: {} } });
  const list = ['api_mail_list', 'api_mail_get', 'api_cal_list', 'api_other'].map(tool);
  s.config.capabilities.connections = true;
  const registry = createRegistry({ getConfig: () => s.config, tools: new Map(), integrations: { tools: () => list, get: () => null }, hint: s.sync.hint });
  const told = () => Object.fromEntries(registry.specs().map(({ function: f }) => [f.name, f.description]));
  assert.match(told().api_mail_list, /^설명 .*feed_search/);
  assert.match(told().api_mail_get, /feed_search/);
  assert.match(told().api_cal_list, /schedule_list/);
  assert.equal(told().api_other, '설명');
  s.config.sync.on = [];
  assert.equal(told().api_mail_list, '설명');
});
