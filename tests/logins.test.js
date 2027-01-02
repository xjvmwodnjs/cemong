'use strict';
// 로그인 대신 해 주기: 잠가 두는 파일, 적는 작은 창, 대화로 바로 하는 말, 앱에 잇는 부분. 진짜 브라우저로 들어가 보는 시험은 login-browser.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogins, guess } = require('../app/main/logins');
const { createDesk } = require('../app/main/logins/desk');
const { createLoginKit } = require('../app/main/logins/kit');
const { createLoginApp, registerLoginIpc } = require('../app/main/logins/setup');
const [tool] = require('../app/main/agent/tools/logins');
const { fakeSafe } = require('./helpers/safe');

const SSO = 'https://sso.example.internal'; const PORTAL = 'https://portal.example.internal'; const SHOP = 'https://a.shop.test';
const SECRET = 'Blue-sky-77';
function box(t, { safe = fakeSafe(), web = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'celog-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'logins.bin'); const config = { web: { logins: true, ...web } }; let at = new Date('2027-01-02T09:00:00');
  const logins = createLogins({ file, safe, getConfig: () => config, hosts: () => ['portal.example.internal'], now: () => at });
  return { dir, file, safe, config, logins, later: (ms) => { at = new Date(at.getTime() + ms); } };
}
// 작은 창 흉내
function screens() {
  const made = []; let live = null;
  return { made, get: (n) => (n === 'login' ? live : null), openPage(n) { if (live) return live; const on = {}; live = { webContents: { sent: [], send(...a) { this.sent.push(a); } }, guarded: false, setContentProtection(v) { this.guarded = v; }, isDestroyed: () => false, once: (e, f) => { on[e] = f; }, close() { live = null; on.closed?.(); } }; made.push([n, live]); return live; }, opened: [], openWith(...a) { this.opened.push(a); }, sent: [], send(...a) { this.sent.push(a); } };
}

test('잠가서 적고, 정해 둔 주소에만 내준다. 목록에는 비밀번호가 없고 아이디도 반만 보인다', (t) => {
  const { logins, file } = box(t);
  const e = logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: `${SSO}/login?to=x` });
  assert.ok(!fs.readFileSync(file).includes(SECRET)); assert.ok(!fs.readFileSync(file, 'utf8').includes('ce001'));
  assert.doesNotMatch(JSON.stringify([e, logins.list(), logins.at(SSO), logins.offer(PORTAL)]), /Blue-sky|ce001/); assert.equal(e.user, 'ce•••');
  assert.deepEqual(logins.open(e.id, SSO), { user: 'ce001', password: SECRET });
  for (const other of [PORTAL, 'https://sso.example.internal.shop.test', 'http://sso.example.internal', `${SSO}:8443`, '', undefined]) assert.equal(logins.open(e.id, other), null, String(other));
});
test('사내 계정과 포털은 하나씩, 한 주소는 한 로그인에만. 비밀번호만 바꿀 수도 있다', (t) => {
  const { logins } = box(t); const a = logins.save({ kind: 'company', user: 'ce001', password: 'old-one-1', origin: SSO });
  const b = logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: 'https://adfs.example.internal' }); assert.equal(b.id, a.id); assert.equal(logins.list().length, 1); assert.equal(b.at.length, 2);
  const p = logins.save({ kind: 'portal', user: 'me', password: 'portal-pw', origin: SSO }); assert.deepEqual(logins.at(SSO).id, p.id); assert.deepEqual(logins.list().find((e) => e.id === a.id).at, ['https://adfs.example.internal']);
  logins.wrong(a.id); assert.equal(logins.list()[0].wrong, true); logins.save({ id: a.id, kind: 'company', user: '', password: 'new-one-2' }); assert.deepEqual(logins.open(a.id, 'https://adfs.example.internal'), { user: 'ce001', password: 'new-one-2' }); assert.equal(logins.list()[0].wrong, false);
  const s = logins.save({ kind: 'site', user: 'me', password: 'x', origin: SHOP }); assert.equal(s.name, 'a.shop.test'); logins.leave(p.id, SSO); assert.equal(logins.at(SSO), null); assert.equal(logins.list().length, 3);
  logins.join(a.id, SHOP); assert.equal(logins.list().some((e) => e.id === s.id), false); // 쓸 곳을 모두 내준 사이트는 사라진다
  for (const bad of [{ kind: 'site', user: 'a', password: 'b' }, { kind: 'company', user: '', password: 'b', id: 'none' }, { kind: 'portal', user: 'a', password: '' }]) assert.throws(() => logins.save(bad), { friendly: true });
});
test('잠글 수 없으면 적지 않고, 잠깐 못 푸는 것은 지우지 않으며, 깨진 파일은 버리고 새로 시작한다', (t) => {
  const { logins, file, safe } = box(t); logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO });
  safe.on = false; assert.equal(logins.canKeep(), false); assert.deepEqual(logins.list(), []); assert.ok(fs.existsSync(file)); assert.throws(() => logins.save({ kind: 'portal', user: 'a', password: 'b' }), /잠가서 보관할 수 없어서/);
  safe.on = true; assert.equal(logins.list().length, 1);
  fs.writeFileSync(file, 'broken'); assert.deepEqual(logins.list(), []); assert.equal(fs.existsSync(file), false);
  logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO }); logins.clear(); assert.equal(fs.existsSync(file), false);
});
test('끄면 쓰지 않고, 회사 안의 주소에만 권하고, 자꾸 들어가야 하면 멈춘다', (t) => {
  const w = box(t); const e = w.logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO });
  assert.equal(w.logins.offer(PORTAL).id, e.id); assert.equal(w.logins.offer(SHOP), null);
  w.logins.wrong(e.id); assert.equal(w.logins.offer(PORTAL), null);
  for (let n = 0; n < 6; n += 1) { assert.equal(w.logins.often(SSO), false); w.logins.went(e.id, SSO); } assert.equal(w.logins.often(SSO), true); w.later(11 * 60000); assert.equal(w.logins.often(SSO), false);
  w.config.web.logins = false; assert.equal(w.logins.at(SSO), null); assert.equal(w.logins.open(e.id, SSO), null); assert.equal(w.logins.canKeep(), false); assert.throws(() => w.logins.save({ kind: 'portal', user: 'a', password: 'b' }), /꺼져 있어/);
  assert.deepEqual([guess(SSO), guess(PORTAL), guess(SHOP), guess('https://dassowk.test')], ['company', 'portal', 'site', 'site']);
});

test('적는 창: 그 창에서 온 것만 받고, 화면 캡처를 막고, 들어가진 뒤에 닫는다', async (t) => {
  const { logins } = box(t); const windows = screens(); const given = []; let next = { ok: false, error: '들어가지지 않았어.' };
  const desk = createDesk({ windows, logins, give: async (v, o) => { given.push([v, o]); return next; } });
  desk.open({ mode: 'now', origin: PORTAL, kind: 'portal' }); const [, w] = windows.made[0]; const me = w.webContents; const other = {};
  assert.equal(w.guarded, true); assert.deepEqual(desk.info(other), { ok: false }); assert.equal((await desk.send({ user: 'a', password: 'b' }, other)).ok, false); assert.equal(given.length, 0);
  const { item } = desk.info(me); assert.equal(item.host, 'portal.example.internal'); assert.equal(item.strange, false); assert.equal(item.canKeep, true);
  assert.match((await desk.send({ user: 'ce001', password: '' }, me)).error, /모두 적어/); assert.match((await desk.send({ user: 'ce001', password: 'a\nb' }, me)).error, /모두 적어/);
  assert.equal((await desk.send({ user: 'ce001', password: SECRET, keep: true, kind: 'portal' }, me)).ok, false); assert.equal(desk.waiting(), true); assert.deepEqual(given[0], [{ user: 'ce001', password: SECRET, keep: true, kind: 'portal', id: '' }, PORTAL]);
  next = { ok: true }; await desk.send({ user: 'ce001', password: SECRET, keep: false, kind: 'portal' }, me); assert.equal(desk.waiting(), false); assert.equal(windows.get('login'), null); assert.equal(given[1][0].keep, false);
  // 미리 적어 두기. 주소는 앞을 안 적어도 된다
  let saved = null; desk.open({ mode: 'keep', kind: 'site', saved: (e) => { saved = e; } }); const two = windows.get('login').webContents;
  assert.match((await desk.send({ user: 'me', password: 'x', kind: 'site' }, two)).error, /주소를 적어/); assert.equal((await desk.send({ user: 'me', password: 'x', kind: 'site', origin: 'a.shop.test/x' }, two)).ok, true); assert.deepEqual(saved.at, [SHOP]);
  desk.open({ mode: 'keep', origin: 'https://b.shop.test' }); assert.equal(desk.info(windows.get('login').webContents).item.strange, true); assert.equal(desk.cancel(other).ok, false); assert.equal(desk.cancel(windows.get('login').webContents).ok, true);
});
test('대화로 바로: 기억해 줘, 바꿨어, 보여 줘, 잊어 줘. 대화에 적은 비밀번호는 창으로 데려간다', (t) => {
  const { logins } = box(t); const opened = []; let settings = 0;
  const kit = createLoginKit({ logins, desk: { open: (v) => { opened.push(v); return { ok: true }; } }, now: () => ({ ok: false }), openSettings: () => { settings += 1; } });
  const say = (a) => a; const go = (text) => { const m = kit.match(text); return m && { ...m, r: kit.run(m, { say }) }; };
  for (const text of ['포털 로그인 기억해 줘', '포털 아이디랑 비밀번호 저장해 줘', '포탈 비번 좀 기억해 줘']) { assert.equal(go(text)?.kind, 'loginKeep', text); assert.equal(opened.at(-1).kind, 'portal', text); }
  for (const text of ['사내 계정 비밀번호 기억해 줘', 'SSO 로그인 저장해 줘', '로그인 정보 기억해 줘']) { assert.equal(go(text)?.kind, 'loginKeep', text); assert.equal(opened.at(-1).kind, 'company', text); }
  assert.equal(go('a.shop.test 로그인 기억해 줘').kind, 'loginKeep'); assert.deepEqual([opened.at(-1).kind, opened.at(-1).origin], ['site', SHOP]);
  assert.equal(go('포털 [비밀번호]로 로그인해 줘').kind, 'loginTold'); assert.match(go('내 비밀번호는 [비밀번호 1]이야').r.content, /대화에 적지 말고/);
  assert.match(go('저장한 로그인 보여 줘').r.content, /아직 기억해 둔 로그인이 없어/); assert.equal(kit.match('포털 로그인 잊어 줘'), null);
  logins.save({ kind: 'portal', user: 'ce001', password: SECRET, origin: PORTAL }); const show = go('기억하는 로그인 보여 줘').r.content; assert.match(show, /사내 포털 \(ce•••\)/); assert.doesNotMatch(show, /Blue-sky|ce001/); assert.equal(settings, 1);
  assert.equal(go('포털 비밀번호 바꿨어').changed, true); assert.equal(opened.at(-1).id, logins.list()[0].id);
  assert.match(go('포털 로그인 잊어 줘').r.content, /지웠어/); assert.equal(logins.list().length, 0);
  for (const text of ['비밀번호 바꾸는 방법 알려 줘', '로그인 방법 기억해 줘', '회의 내용 기억해 줘', '와이파이 비밀번호 바꿨어', '포털 로그인해 줘', '고객A 계정 현황 알려 줘']) assert.equal(kit.match(text), null, text);
});

const app = (t, { locked = false, web = {} } = {}) => {
  const w = box(t); const windows = screens(); const m = new Map(); const said = []; let need = null; const given = []; 
  w.logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO }); Object.assign(w.config.web, web);
  const made = () => createLoginApp({ file: w.file, safe: w.safe, kv: { get: (k, d) => m.get(k) ?? d, set: (k, v) => m.set(k, v) }, getConfig: () => w.config, isLocked: () => locked, hosts: () => ['portal.example.internal'], windows, say: (v) => said.push(v), web: () => ({ needs: () => need, give: async (v, o) => { given.push([v, o]); return { ok: true }; } }), onChange() {} });
  return { ...w, windows, said, given, made, want: (n) => { need = n; }, m };
};
test('앱에 잇기: 기다리는 로그인을 창으로 받고, 직접 들어간 곳은 한 번만 묻고, 회사가 막으면 기억한 것도 지운다', async (t) => {
  const w = app(t); const a = w.made(); assert.equal(a.now().ok, false); w.want({ why: 'login', can: false }); assert.match(a.now().error, /창에서 직접/);
  w.want({ why: 'login', can: true, origin: PORTAL, text: '로그인해야 해', offer: { id: a.logins.list()[0].id, name: '사내 계정' } }); assert.equal(a.now().ok, true); assert.equal(a.desk.waiting(), true);
  assert.equal((await a.use()).ok, true); assert.deepEqual(w.given, [[{ use: a.logins.list()[0].id }, PORTAL]]);
  a.onHand(SHOP); a.onHand(SHOP); assert.equal(w.said.length, 1); assert.match(w.said[0].text, /다음부터 a\.shop\.test 로그인은 내가 할까\?.*보안 처리해서/); assert.deepEqual(w.said[0].actions.map((x) => x.id), [`login_keep:${SHOP}`, 'login_no']);
  w.config.web.logins = false; a.tidy(); assert.ok(fs.existsSync(w.file), '사용자가 끈 것은 지우지 않는다'); assert.match(a.keep().error, /꺼져 있어/);
  const b = app(t, { locked: true, web: { logins: false } }); assert.ok(fs.existsSync(b.file)); b.made(); assert.equal(fs.existsSync(b.file), false);
});
test('화면이 부르는 길: 비밀번호는 어느 답에도 없고, 적은 값은 적는 창에서만 받는다', async (t) => {
  const w = app(t); const a = w.made(); const on = new Map(); registerLoginIpc((n, f) => on.set(n, f), () => a); const call = (n, p = {}, e = { sender: {} }) => on.get(n)(p, e);
  const list = await call('login:list'); assert.equal(list.items.length, 1); assert.doesNotMatch(JSON.stringify(list), /Blue-sky|ce001/);
  assert.equal((await call('login:keep', { kind: 'portal' })).ok, true); assert.equal((await call('login:info')).ok, false); assert.equal((await call('login:send', { user: 'a', password: 'b' })).ok, false);
  const me = { sender: w.windows.get('login').webContents }; assert.equal((await call('login:info', {}, me)).ok, true); assert.equal((await call('login:send', { user: 'me', password: 'portal-pw', kind: 'portal' }, me)).ok, true); assert.equal(a.logins.list().length, 2);
  a.desk.close(); assert.equal((await call('login:pin', { what: 'set' })).ok, true); assert.equal(a.desk.info(w.windows.get('login').webContents).item.mode, 'pinset'); assert.equal((await call('login:list')).pin, false);
  await call('login:leave', { id: list.items[0].id, origin: SSO }); assert.equal(a.logins.at(SSO), null); await call('login:remove', { id: list.items[0].id }); assert.equal(a.logins.list().length, 1);
});
test('AI가 할 수 있는 것은 적는 창 띄우기뿐이다. 자리에 없을 때는 그것도 하지 않는다', async () => {
  const asked = []; const web = { logins: { keep: (v) => { asked.push(v); return { ok: true }; } }, resolve: (to) => { if (to === '모름') throw new Error('모름'); return { url: `${SHOP}/login` }; } };
  const r = await tool.run({ kind: 'site', to: '가게' }, { web, asked: '' }); assert.equal(r.ok, true); assert.deepEqual(asked, [{ kind: 'site', origin: SHOP }]);
  await tool.run({ kind: 'site', to: '모름' }, { web }); assert.equal(asked[1].origin, ''); assert.equal((await tool.run({ kind: 'company' }, { web, unattended: true })).ok, false); assert.equal(asked.length, 2);
  assert.doesNotMatch(JSON.stringify(tool.parameters.properties), /password|"user"/);
});

const PIN = 'pine-tree-9';
test('PIN을 걸면 파일을 풀어도 아이디와 비밀번호가 없고, 켤 때마다 한 번 맞혀야 내준다. 적는 것은 PIN 없이도 된다', async (t) => {
  const w = box(t); const e = w.logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO }); const inside = () => w.safe.decryptString(fs.readFileSync(w.file));
  assert.match(inside(), /Blue-sky-77/); for (const bad of ['12345', '111111', '123456', '654321']) await assert.rejects(w.logins.pin.set(bad), { friendly: true });
  await w.logins.pin.set(PIN); assert.equal(w.logins.pin.on(), true); assert.equal(w.logins.locked(), false); assert.doesNotMatch(inside(), /Blue-sky|ce001|pine-tree/); assert.equal(w.logins.open(e.id, SSO).password, SECRET);
  // 앱을 다시 켰다
  const again = createLogins({ file: w.file, safe: w.safe, getConfig: () => w.config, hosts: () => ['portal.example.internal'] });
  assert.equal(again.locked(), true); assert.equal(again.list()[0].user, 'ce•••'); assert.equal(again.at(SSO).id, e.id); assert.equal(again.open(e.id, SSO), null);
  const p = again.save({ kind: 'portal', user: 'me002', password: 'portal-pw', origin: PORTAL }); again.save({ id: e.id, kind: 'company', user: '', password: 'Green-hill-5', origin: SSO }); assert.doesNotMatch(inside(), /portal-pw|me002|Green-hill/);
  await assert.rejects(again.pin.unlock('pine-tree-8'), /맞지 않아/); assert.equal(again.locked(), true);
  await again.pin.unlock(PIN); assert.deepEqual(again.open(e.id, SSO), { user: 'ce001', password: 'Green-hill-5' }); assert.deepEqual(again.open(p.id, PORTAL), { user: 'me002', password: 'portal-pw' }); assert.equal(again.open(p.id, SSO), null);
  await assert.rejects(again.pin.set('river-moon-3', 'wrong-pin'), /맞지 않아/); await again.pin.set('river-moon-3', PIN); await assert.rejects(again.pin.off(PIN), /맞지 않아/);
  await again.pin.off('river-moon-3'); assert.equal(again.pin.on(), false); assert.equal(again.open(p.id, PORTAL).user, 'me002'); assert.ok(Array.isArray(JSON.parse(inside())));
});

test('PIN을 자꾸 틀리면 쉬게 하고, 기억한 것을 다 지워도 PIN은 남고, 모두 지우기는 PIN도 없앤다', async (t) => {
  const w = box(t); const e = w.logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO }); await w.logins.pin.set(PIN);
  for (let n = 0; n < 5; n += 1) await assert.rejects(w.logins.pin.unlock(`wrong-${n}-pin`), /맞지 않아/);
  await assert.rejects(w.logins.pin.unlock(PIN), /쉬어야 해/); w.later(61000); await w.logins.pin.unlock(PIN);
  w.logins.remove(e.id); assert.equal(w.logins.pin.on(), true); w.logins.clear(); assert.equal(w.logins.pin.on(), false); assert.equal(fs.existsSync(w.file), false);
});

test('적는 창: PIN을 풀면 기다리던 로그인으로 이어지고, 직접 적거나 새로 시작할 수도 있다', async (t) => {
  const w = box(t); const e = w.logins.save({ kind: 'company', user: 'ce001', password: SECRET, origin: SSO }); await w.logins.pin.set(PIN);
  const logins = createLogins({ file: w.file, safe: w.safe, getConfig: () => w.config, hosts: () => ['portal.example.internal'] }); const windows = screens(); const given = []; const desk = createDesk({ windows, logins, give: async (v, o) => { given.push([v, o]); return { ok: true }; } });
  const me = () => windows.get('login').webContents;
  // 기억해 둔 것으로 들어가기를 누르면 같은 창이 PIN을 묻는다
  desk.open({ mode: 'now', origin: PORTAL, kind: 'portal' }); assert.deepEqual(await desk.send({ use: e.id }, me()), { ok: false, again: true }); assert.equal(desk.info(me()).item.mode, 'pin'); assert.equal(desk.waiting(), true); assert.equal(given.length, 0);
  assert.match((await desk.send({ old: 'wrong-pin' }, me())).error, /맞지 않아/); assert.equal((await desk.send({ old: PIN }, { other: true })).ok, false);
  assert.equal((await desk.send({ old: PIN }, me())).ok, true); assert.deepEqual(given, [[{ use: e.id }, PORTAL]]); assert.equal(windows.get('login'), null); assert.equal(logins.locked(), false);
  desk.open({ mode: 'pin', origin: SSO }); await desk.send({ type: true }, me()); assert.equal(desk.info(me()).item.mode, 'now');
  desk.open({ mode: 'pin' }); assert.equal((await desk.send({ forgot: true }, me())).ok, true); assert.deepEqual([logins.list().length, logins.pin.on()], [0, false]);
});
