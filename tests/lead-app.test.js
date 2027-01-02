'use strict';
/* 조직장과 관리자 일의 앱 쪽 가운데 서버 없이 되는 것: 초대장 알아보기, "내가 없어도 돌아갈까?" 점검표, 옛 서버와의 어울림.
   진짜 서버와 함께 보는 시험은 tests/org-lead.test.js에 있다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openCache } = require('../app/main/ledger/cache');
const { createOrg } = require('../app/main/ledger/org');
const { createInvite, read } = require('../app/main/ledger/invite');
const { gaps, OLD } = require('../app/main/ledger/lead');
const { createJump } = require('../app/main/care/jump');
const { createChatService } = require('../app/main/care/services');
const { createInstant } = require('../app/main/agent/instant');

const KEY = `cml_${'aB3-_'.repeat(6)}`;
const talk = { say: (casual) => casual };
function makeInvite(over = {}) {
  const did = [];
  const lead = { peek: async (code) => { did.push(['peek', code]); return { ok: true, admin: false, here: false, seated: false, name: '1그룹 A파트', ...over.peek }; }, join: async (p) => { did.push(['join', p]); return { ok: true, admin: false, name: '1그룹 A파트', ...over.join }; } };
  const ledger = { org: () => (over.org === null ? null : { lead, view: () => ({ seats: [{ name: '1그룹 A파트 담당자' }] }) }), sync: async () => { did.push(['sync']); return { ok: true }; } };
  const integrations = { ledger: { info: () => (over.info === null ? null : { id: 'store', label: '팀 서버', ready: false }) }, setSecret: async (id, value) => { did.push(['secret', id, value]); return { ok: true }; } };
  let at = 0;
  return { did, invite: createInvite({ ledger, integrations, now: () => at }), wait: (ms) => { at += ms; } };
}

test('초대장에서 코드와 키만 알아본다. 보통 말은 건드리지 않는다', () => {
  assert.deepEqual(read('[CE몽 초대장] 1그룹 A파트\n초대 코드: CE-7KQ2M-X4HRT\n1월 8일까지'), { how: 'code', value: 'CE-7KQ2M-X4HRT' });
  assert.deepEqual(read('ce–7kq2m–x4hrt'), { how: 'code', value: 'ce–7kq2m–x4hrt' }, '메신저가 줄표를 바꿔도');
  assert.deepEqual(read(`들어오는 키: ${KEY}`), { how: 'key', value: KEY });
  for (const text of ['CE sheet chart 정리해 줘', 'CE-12345', 'XCE-7KQ2M-X4HRT', 'CE-7KQ2M-X4HRTZ', 'cml_짧음', '초대 메일 초안 써 줘', 'SPACE-7KQ2M-X4HRT']) assert.equal(read(text), null, text);
});

test('붙여 넣은 코드와 키는 AI에게도, 대화 기록에도, 배운 말에도 남지 않는다', async () => {
  const { invite, did } = makeInvite();
  const rows = []; const heard = []; const sent = []; const model = [];
  const instant = createInstant({ store: { chat: { append: (r) => rows.push(r) }, todos: { list: () => [] } }, registry: {}, gate: {}, bus: { emit() {} }, getConfig: () => ({ persona: { speech: 'banmal', character: 'sprout' }, pet: {}, care: {} }), baseCtx: {}, invite });
  const engine = { run: async (p) => { model.push(p.text); return { ok: true }; }, busy: () => false, stop: () => false };
  const chat = createChatService({ instant, direct: engine, openCode: engine, useOpenCode: () => false, isMock: () => false, policyBroken: () => false, invite, onTalk: (x) => heard.push(x), learned: { heard: (x) => heard.push(x), fresh: () => null } });
  const ask = async (text) => { const r = chat.launch({ text, session: 'main', typed: true, send: (e) => sent.push(e) }); await r.done; };
  await ask('[CE몽 초대장] 1그룹 A파트\nCE몽의 대화창에 이 글을 그대로 붙여 넣으면 들어올 수 있어요.\n초대 코드: CE-7KQ2M-X4HRT\n1월 8일까지, 30명까지 쓸 수 있어요.');
  await ask('이 초대 받을래');
  await ask(`이 키 좀 넣어 줘 ${KEY}`);
  await ask('이 키로 들어갈래');
  assert.deepEqual(did, [['peek', 'CE-7KQ2M-X4HRT'], ['join', { code: 'CE-7KQ2M-X4HRT', also: undefined }], ['sync'], ['secret', 'store', KEY], ['sync']]);
  assert.deepEqual(model, []);
  for (const all of [rows, heard, sent]) assert.doesNotMatch(JSON.stringify(all), /7KQ2M|aB3-_aB3/);
  const finals = sent.filter((e) => e.type === 'final');
  assert.deepEqual(finals.map((e) => e.chips.map((c) => c.label)), [['들어갈래'], ['팀 보관함 열기'], ['넣어 줘'], ['팀 보관함 열기']]);
  assert.match(finals[3].content, /이어졌어! 이제 \*\*1그룹 A파트 담당자\*\*야/);
  for (const e of finals) for (const c of e.chips) assert.ok(invite.match(c.say) || createJump({ windows: {} }).match(c.say), `${c.say}: 단추의 말을 알아듣는다`);
});

test('이미 자리가 있으면 옮길지 함께 둘지 묻고, 관리자 코드면 무엇이 되는지 먼저 말한다. 코드는 10분만 들고 있는다', async () => {
  const seated = makeInvite({ peek: { seated: true } });
  seated.invite.take('CE-7KQ2M-X4HRT');
  const r = await seated.invite.run({ kind: 'invite', how: 'code' }, talk);
  assert.deepEqual(r.more.chips.map((c) => c.label), ['이곳으로 옮길래', '지금 자리도 둘래']);
  await seated.invite.run(seated.invite.match(r.more.chips[1].say), talk);
  assert.deepEqual(seated.did.at(-2), ['join', { code: 'CE-7KQ2M-X4HRT', also: true }]);
  const boss = makeInvite({ peek: { admin: true }, join: { admin: true } });
  boss.invite.take('CE-7KQ2M-X4HRT');
  assert.match((await boss.invite.run({ kind: 'invite', how: 'code' }, talk)).content, /\*\*관리자\*\*가 되는 코드야. 받으면 팀의 모든 과제가 보이고/);
  boss.wait(11 * 60000);
  assert.match((await boss.invite.run({ kind: 'invite', yes: true, how: 'code' }, talk)).content, /그대로 붙여 넣어 줘/);
  assert.equal(boss.did.length, 1);
  const none = makeInvite({ org: null, info: null });
  none.invite.take('CE-7KQ2M-X4HRT'); assert.match((await none.invite.run({ kind: 'invite', how: 'code' }, talk)).content, /먼저 이어 줘/);
  none.invite.take(KEY); assert.match((await none.invite.run({ kind: 'invite', how: 'key' }, talk)).content, /연결이 아직 없어/);
});

test('"조직 화면 보여 줘"와 "팀 보관함 열어 줘"를 알아듣고 그 자리를 연다', () => {
  const opened = [];
  const jump = createJump({ windows: { openWith: (...a) => opened.push(a), openPage: (p) => opened.push([p]) } });
  for (const text of ['팀 보관함 열어 줘', '조직도 보여 줘', '관리 화면 열어 줘']) { const m = jump.match(text); assert.ok(m, text); assert.match(jump.run(m, talk).content, /열었어/); }
  assert.deepEqual(opened, [['team'], ['team', 'ledger:show', { org: true }], ['team', 'ledger:show', { manage: true }]]);
  assert.equal(jump.match('관리 보여 줘'), null, '무슨 관리인지 모르면 AI가 되묻는다');
});

test('점검표: 먼저 할 것, 챙길 것, 눈으로 볼 것을 나누고, 확인한 것도 반년이 지나면 다시 묻는다', () => {
  const now = new Date('2027-01-10T00:00:00Z');
  const how = (s) => Object.fromEntries(gaps(s, { label: (u) => u, version: '0.23.0', now }).map((x) => [x.id, x.how]));
  const bare = how({ version: '0.23.0', admins: 1, empty: ['A파트'], old: 2, loose: 1, free: 0.4, backup: { small: '', set: false, full: null }, done: {} });
  assert.deepEqual(bare, { admins: 'bad', heads: 'warn', asks: 'warn', loose: 'warn', small: 'warn', full: 'bad', free: 'bad', paper: 'hand', server: 'hand', key: 'hand', kit: 'hand' });
  const good = how({ version: '0.23.2', admins: 2, empty: [], old: 0, loose: 0, free: 120, backup: { small: '2027-01-10', set: true, full: { at: '2027-01-09', ok: true } }, done: { paper: { at: '2027-01-02', by: '공정 담당' }, server: { at: '2026-05-01' }, key: { at: '2027-01-02' }, kit: { at: '2027-01-02' } } });
  assert.deepEqual(good, { admins: 'ok', heads: 'ok', small: 'ok', full: 'ok', paper: 'ok', server: 'hand', key: 'ok', kit: 'ok' });
  assert.equal(how({ version: '0.26.0', admins: 2, backup: { small: 'x', set: true, full: { at: '2026-12-01', ok: true } } }).version, 'warn');
  assert.equal(how({ admins: 2, backup: { set: true, full: { at: '2026-12-01', ok: true } } }).full, 'warn');
  assert.equal(how({ admins: 2, backup: { set: true, full: { at: '2027-01-09', ok: false } } }).full, 'bad');
});

test('옛 서버에서는 새 일을 하지 않고 까닭을 말하며, 하던 것은 그대로 된다', async () => {
  const asked = [];
  const call = async (_tool, { do: what }) => { asked.push(what); if (what === 'me') return { on: true, boss: true, units: [{ id: 'team', name: '공정팀', up: '' }], seats: [], asks: [], leads: [], waiting: 0 }; if (['scopes', 'roster', 'asks', 'people'].includes(what)) return { items: what === 'asks' ? [{ id: 'q', unit: 'team', role: 'member', alias: '가', login: 'x', word: '', now: [] }] : [] }; throw Object.assign(new Error('do가 올바르지 않음'), { status: 400 }); };
  const org = createOrg({ call, cache: openCache(':memory:') });
  await org.refresh();
  assert.deepEqual([org.view().modern, org.view().boss], [false, true]);
  for (const name of ['admins', 'state', 'codes', 'log']) assert.deepEqual(await org.lead[name](), { ok: false, old: true, error: OLD });
  assert.deepEqual([asked.includes('state'), (await org.asks()).items[0].due], [false, true]);
});

test('빈 곳이 있으면 관리자에게 먼저 말해 준다. 막 된 날에는 조르지 않고, 말은 한 달에 한 번만 한다', async () => {
  const said = [];
  const me = { on: false, boss: true, bosses: ['가'], v: 2 };
  let looked = 0;
  const call = async (_tool, { do: what }) => { if (what === 'me') return { ...me }; looked += 1; return { version: '0.23.0', admins: 1, backup: { set: false }, done: {} }; };
  const org = createOrg({ call, cache: openCache(':memory:'), say: (b) => said.push(b) });
  await org.refresh();
  const at = (d) => new Date(Date.now() + d * 86400000);
  assert.equal(looked, 0);
  await org.lead.nudge(at(1)); await org.lead.nudge(at(1.2)); await org.lead.nudge(at(2)); await org.lead.nudge(at(20));
  assert.deepEqual([looked, said.length, said[0].open], [3, 1, 'manage']);
  await org.lead.nudge(at(32)); assert.equal(said.length, 2);
  me.boss = false; await org.refresh(); await org.lead.nudge(at(99)); assert.equal(said.length, 2);
});
