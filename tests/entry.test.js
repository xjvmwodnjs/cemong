'use strict';
// 들어올 수 있는 사람만 쓰게 하기의 앱 쪽: 언제 막고 언제 여는지(app/main/entry), 사내 로그인으로 출입증 받기(integrations/ssoLogin.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { createEntry, KEEP_DAYS } = require('../app/main/entry');
const { createSsoLogin } = require('../app/main/integrations/ssoLogin');
const { storeTools, STORE_TOOLS } = require('../app/main/integrations/storeTools');

const DAY = 86400000;
const shelf = () => { const m = new Map(); return { m, getNamed: (n, b) => m.get(`${n}|${b}`) || '', setNamed: (n, b, v) => { if (v) m.set(`${n}|${b}`, v); else m.delete(`${n}|${b}`); return { ok: true }; } }; };
function scene({ sso = true, signedIn = true, reply, door = true, secrets = shelf(), kvs = new Map(), until = Date.now() + 10 * DAY } = {}) {
  const s = { reply, signedIn, said: [], ins: 0, outs: [], names: [], calls: [], clock: Date.now(), secrets, kvs };
  s.integrations = { login: async () => { s.signedIn = true; return { ok: true }; }, logout: () => { s.signedIn = false; },
    ledger: { door: () => (door ? { id: 'store', key: 'K', label: '저장소', ready: true, sso, signedIn: !sso || s.signedIn, until } : null),
      call: async (_n, body) => { s.calls.push(body.do); const r = typeof s.reply === 'function' ? s.reply(body) : s.reply; if (r instanceof Error) throw r; return r; } } };
  s.entry = createEntry({ integrations: s.integrations, kv: { get: (k, d) => kvs.get(k) ?? d, set: (k, v) => kvs.set(k, v) }, secrets, onIn: () => { s.ins += 1; }, onOut: (was) => s.outs.push(was),
    say: (t) => s.said.push(t), learnName: (n) => s.names.push(n), now: () => s.clock });
  return s;
}
const fail = (status, message = '오류') => Object.assign(new Error(message), { status });
const IN = { on: true, state: 'in', id: 'kim', name: '김담당', dept: '2그룹', bosses: ['나관리'] };

test('저장 서버가 없거나 명단을 안 쓰는 곳에서는 묻지도 막지도 않는다', async () => {
  const none = scene({ door: false });
  none.entry.begin();
  assert.deepEqual([none.entry.locked(), none.ins, none.outs.length], [false, 1, 0]);
  const plain = scene({ sso: false, reply: { on: false } });
  plain.entry.begin();
  assert.equal(plain.entry.locked(), false);
  await plain.entry.check();
  assert.deepEqual([plain.entry.locked(), plain.outs.length], [false, 0]);
  const old = scene({ sso: false, reply: fail(404) });
  old.entry.begin(); await old.entry.check();
  assert.equal(old.entry.locked(), false);
  plain.entry.close(); old.entry.close();
});

test('로그인하고, 요청하고, 허용되면 그때 켜진다. 기다리던 일도 그때 한다', async () => {
  const s = scene({ signedIn: false, reply: { ...IN, state: 'new' } });
  let ran = 0;
  s.entry.whenIn(() => { ran += 1; });
  s.entry.begin(); await s.entry.check();
  assert.deepEqual([s.entry.view().step, s.entry.locked(), s.calls.length], ['login', true, 0]);
  await s.entry.login();
  assert.equal(s.entry.view().step, 'new');
  s.reply = (b) => (b.do === 'ask' ? { state: 'wait' } : { ...IN, state: 'wait' });
  await s.entry.ask('써 보고 싶어요');
  assert.deepEqual([s.entry.view().step, s.entry.locked(), ran], ['wait', true, 0]);
  s.reply = IN;
  await s.entry.check();
  assert.deepEqual([s.entry.view().step, s.entry.locked(), ran, s.ins, s.names], ['in', false, 1, 1, ['김담당']]);
  s.entry.close();
});

test('얼마 전에 들어온 PC는 서버가 끊겨도 켜지고, 오래되면 다시 확인한다', async () => {
  const s = scene({ reply: IN });
  s.entry.begin(); await s.entry.check(); s.entry.close();
  const again = scene({ reply: fail(undefined, '안 닿음'), secrets: s.secrets, kvs: s.kvs });
  again.entry.begin();
  assert.equal(again.entry.locked(), false, '기다리지 않고 켠다');
  await again.entry.check();
  assert.deepEqual([again.entry.locked(), again.entry.view().away], [false, true]);
  again.entry.close();
  const late = scene({ reply: fail(undefined, '안 닿음'), secrets: s.secrets, kvs: s.kvs, until: Date.now() + 99 * DAY });
  late.clock += (KEEP_DAYS + 1) * DAY;
  late.entry.begin(); await late.entry.check();
  assert.deepEqual([late.entry.locked(), late.entry.view().step], [true, 'offline']);
  late.entry.close();
});

test('쓰는 도중에 명단에서 빠지면 바로 나가고, 로그인이 곧 풀릴 것 같으면 켤 때 미리 다시 한다', async () => {
  const s = scene({ reply: IN });
  s.entry.begin(); await s.entry.check();
  s.reply = () => { s.signedIn = false; return fail(401, '로그인이 풀렸어.'); };
  await s.entry.check();
  assert.deepEqual([s.entry.locked(), s.entry.view().step, s.outs.at(-1)], [true, 'login', true]);
  s.entry.close();
  const soon = scene({ reply: IN, secrets: s.secrets, until: Date.now() + DAY });
  soon.secrets.setNamed('store:(pass)', 'K', JSON.stringify({ at: Date.now(), id: 'kim' }));
  soon.entry.begin();
  assert.equal(soon.entry.locked(), true);
  soon.entry.close();
});

test('관리자에게 새 요청이 온 것을 한 번만 알리고, 직급은 이 PC에 남기지 않는다', async () => {
  const s = scene({ reply: { ...IN, boss: true, waiting: 1, rank: '책임' } });
  s.entry.begin(); await s.entry.check(); await s.entry.check();
  assert.equal(s.said.length, 1);
  s.reply = { ...IN, boss: true, waiting: 3 };
  await s.entry.check();
  assert.match(s.said[1], /3건/);
  assert.doesNotMatch(JSON.stringify([...s.secrets.m.values(), s.entry.view(), ...s.kvs.values()]), /책임/);
  s.entry.close();
});

test('부서 이름은 추천으로만 쓰고, 둘 이상 맞으면 고르지 않는다', async () => {
  const s = scene({ reply: { ...IN, dept: '고객기술 2그룹' } });
  s.entry.begin(); await s.entry.check(); s.entry.close();
  const units = [{ id: 'a', name: '1그룹' }, { id: 'b', name: '2그룹' }, { id: 'c', name: 'A파트' }];
  assert.deepEqual(s.entry.suggest(units), { unit: 'b', dept: '고객기술 2그룹' });
  assert.equal(s.entry.suggest([...units, { id: 'd', name: '2 그룹' }]).unit, '');
  assert.equal(s.entry.suggest([units[0]]).unit, '');
});

test('사내 로그인: 브라우저에서 돌아온 값을 출입증으로 바꾸고, 서버가 안 받으면 버린다', async (t) => {
  let seen = null;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => { const v = JSON.parse(body); const ok = createHash('sha256').update(v.verifier).digest('base64url') === seen.challenge && v.code === 'CODE';
      res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { ticket: 'T'.repeat(30), until: Math.floor(Date.now() / 1000) + 9999, keep: true } : {})); });
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  t.after(() => server.close());
  const e = { id: 'store', binding: 'B', fingerprint: 'F', auth: { type: 'sso' }, baseUrl: ['http:', '', `127.0.0.1:${server.address().port}`, 'api', 'v1'].join('/') };
  const secrets = shelf();
  const openExternal = async (href) => { const u = new URL(href); seen = Object.fromEntries(u.searchParams); assert.equal(u.pathname, '/api/v1/entry/login'); void fetch(`http://127.0.0.1:${seen.port}/callback?code=CODE&state=${seen.state}`).then((r) => r.text()); return true; };
  const sso = createSsoLogin({ secrets, fetch, openExternal, loginAllowed: () => true });
  assert.equal(sso.signedIn(e), false);
  const r = await sso.login(e);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual([sso.signedIn(e), sso.header(e).value], [true, `Bearer ${'T'.repeat(30)}`]);
  assert.equal(createSsoLogin({ secrets, fetch, openExternal, loginAllowed: () => true }).signedIn(e), true, '다시 켜도 들어와 있다');
  await assert.rejects(sso.fresh(e, { force: true, stale: 'T'.repeat(30) }), /풀렸어/);
  assert.deepEqual([sso.signedIn(e), secrets.m.size], [false, 0]);
  sso.close();
});

test('저장 서버 연결은 주소와 로그인 방식만 적어도 된다', () => {
  assert.equal(storeTools(undefined, {}), STORE_TOOLS);
  assert.equal(storeTools([{ name: 'org' }], { type: 'sso' }).at(-1).name, 'entry');
  assert.equal(storeTools([{ name: 'org' }], { type: 'bearer' }).length, 1);
});
