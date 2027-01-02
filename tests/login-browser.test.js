'use strict';
/* 로그인 대신 해 주기를 진짜 엣지나 크롬으로 시험한다. 평소의 npm test에서는 건너뛴다:
   CEMONG_BROWSER_TEST=1 node --test tests/login-browser.test.js   (어느 브라우저인지는 CEMONG_BROWSER=edge|chrome) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWeb } = require('../app/main/web');
const { createLogins } = require('../app/main/logins');
const { locate } = require('../app/main/web/browser');
const { createLoginSite } = require('./helpers/login-site');
const { fakeSafe } = require('./helpers/safe');
const skip = process.env.CEMONG_BROWSER_TEST !== '1' ? 'CEMONG_BROWSER_TEST=1일 때만' : !locate() ? '엣지도 크롬도 없음' : false;
const opts = { skip, timeout: 90000 };
const ME = { user: 'ce001', password: 'Blue-sky-77' };

async function start(t, given = {}, more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'celogin-')); const site = createLoginSite(given); const base = await site.listen();
  const m = new Map(); const kv = { get: (k, d) => structuredClone(m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, structuredClone(v)) };
  const states = []; const needs = []; const byHand = []; const logs = []; const file = path.join(dir, 'logins.bin');
  const getConfig = () => ({ web: { browser: process.env.CEMONG_BROWSER || 'auto', logins: true }, capabilities: { web: true }, computer: { urlHosts: [] } });
  const logins = createLogins({ file, safe: fakeSafe(), getConfig, hosts: () => ['127.0.0.1', 'localhost'] });
  const web = createWeb({ dir: path.join(dir, 'browser'), downloads: path.join(dir, 'Downloads'), kv, getConfig, logins, onState: (s) => states.push(s), onNeed: (n) => needs.push(n), onHand: (o) => byHand.push(o), log: (...a) => logs.push(a) });
  t.after(async () => {
    const all = JSON.stringify([states, needs, byHand, logs, [...m]]); // 비밀번호는 어느 기록에도 없다
    await web.close(); await site.close(); await more.also?.close(); await new Promise((r) => { setTimeout(r, 600); }); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
    assert.ok(!all.includes(ME.password) && !all.includes('Blue-sky'), '비밀번호가 새었다');
  });
  const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error(`기다리다 끝남: ${needs.at(-1)?.text}`); };
  const visit = (at = '/', o = {}) => { const from = needs.length; const going = web.open(`${base}${at}`, { said: base, ...o }); going.catch(() => {}); return { going, need: () => until(() => needs.slice(from).at(-1)) }; };
  return { web, site, base, file, logins, needs, byHand, until, visit, text: () => web.page().lines.join('\n') };
}

test('한 번 적어 주면 들어가서 이어 하고, 다음부터는 묻지 않고 들어간다. 잠근 파일에도 비밀번호가 그대로 보이지 않는다', opts, async (t) => {
  const w = await start(t); const a = w.visit('/list'); const need = await a.need();
  assert.equal(need.can, true); assert.match(need.text, /한 번만 적어 주면 내가 들어갈게/); assert.equal(need.origin, w.base);
  assert.deepEqual(await w.web.give({ ...ME, keep: true, kind: 'portal' }, w.base), { ok: true, note: '' });
  await a.going; assert.match(w.text(), /E-101/); assert.equal(w.web.view().need, null); assert.equal(w.web.view().shown, false);
  const [e] = w.logins.list(); assert.deepEqual([e.kind, e.user, e.at], ['portal', 'ce•••', [w.base]]); assert.ok(!fs.readFileSync(w.file).includes(ME.password));
  w.site.signOut(); const n = w.needs.length; await w.visit('/list').going; assert.match(w.text(), /E-101/); assert.equal(w.needs.length, n); assert.deepEqual(w.site.tries.map((x) => x.ok), [true, true]);
  w.site.signOut(); await w.visit('/', { wait: false }).going; assert.match(w.text(), /오늘 공지/); // 예약한 일처럼 혼자 할 때도
});
test('틀리게 적으면 사이트가 한 말을 알려 주고 기억하지 않는다. 비밀번호가 바뀌면 한 번만 해 보고, 다시 적어 줄 때까지 쓰지 않는다', opts, async (t) => {
  const w = await start(t, { kind: 'alert' }); let a = w.visit(); await a.need();
  let r = await w.web.give({ ...ME, password: 'Green-hill-1', keep: true, kind: 'site' }, w.base); assert.equal(r.ok, false); assert.match(r.error, /맞지 않습니다/); assert.equal(w.logins.list().length, 0);
  r = await w.web.give({ ...ME, keep: true, kind: 'site' }, w.base); assert.equal(r.ok, true); await a.going;
  w.site.signOut(); w.site.password = 'New-river-88'; w.site.tries.length = 0;
  a = w.visit(); let need = await a.need(); assert.equal(need.old, true); assert.match(need.text, /한 번만 해 봤어/); assert.equal(w.site.tries.length, 1);
  await w.web.stop(); await assert.rejects(a.going, /멈췄어/); await assert.rejects(w.visit('/', { wait: false }).going, /새로 알려 줘야/); assert.equal(w.site.tries.length, 1);
  a = w.visit(); need = await a.need(); assert.equal(w.site.tries.length, 1);
  r = await w.web.give({ user: '', password: 'New-river-88', keep: true, kind: 'site', id: need.login }, w.base); assert.equal(r.ok, true); await a.going; assert.match(w.text(), /오늘 공지/);
  assert.equal(w.logins.list().length, 1); assert.equal(w.logins.list()[0].wrong, false); assert.equal(w.site.tries.at(-1).user, 'ce001');
});
test('아이디를 먼저 묻는 곳도 이어서 적는다', opts, async (t) => {
  const w = await start(t, { kind: 'two' }); const a = w.visit(); const need = await a.need(); assert.equal(need.can, true);
  assert.equal((await w.web.give({ ...ME, keep: true, kind: 'site' }, w.base)).ok, true); await a.going; assert.match(w.text(), /오늘 공지/);
  w.site.signOut(); await w.visit().going; assert.match(w.text(), /오늘 공지/); assert.deepEqual(w.site.tries.map((x) => x.ok), [true, true]);
});
test('인증번호와 되묻는 말은 사람에게 넘기고, 창에서 마저 하면 이어 간다', opts, async (t) => {
  const w = await start(t, { kind: 'code' }); const a = w.visit(); await a.need();
  assert.equal((await w.web.give({ ...ME, keep: true, kind: 'company' }, w.base)).ok, true);
  const need = await w.until(() => w.needs.find((n) => /인증번호/.test(n.text))); assert.equal(need.can, false);
  await w.web.show(); w.site.person(); await a.going; assert.match(w.text(), /오늘 공지/); assert.equal(w.web.view().shown, false);
  const q = await start(t, { kind: 'again' }); const b = q.visit(); await b.need(); assert.equal((await q.web.give({ ...ME, keep: false, kind: 'site' }, q.base)).ok, false);
  const ask = await q.until(() => q.needs.find((n) => /끊고 들어가시겠습니까/.test(n.text))); assert.equal(ask.can, false); assert.equal(q.site.forced, undefined); await q.web.stop(); await assert.rejects(b.going);
});
test('그림 글자와 비밀번호를 바꾸라는 화면은 손대지 않는다', opts, async (t) => {
  const w = await start(t, { kind: 'picture' }); const a = w.visit(); const need = await a.need(); assert.equal(need.can, false); assert.equal(w.site.tries.length, 0);
  await w.web.show(); w.site.person(); await a.going; assert.match(w.text(), /오늘 공지/); assert.deepEqual(w.byHand, [w.base]); // 직접 들어간 곳은 다음부터 할지 물어본다
  const q = await start(t, { kind: 'change' }); const b = q.visit(); await b.need(); assert.equal((await q.web.give({ ...ME, keep: true, kind: 'site' }, q.base)).hand, true);
  assert.equal((await q.until(() => q.needs.at(-1)?.can === false && q.needs.at(-1))).can, false); assert.equal(q.logins.list().length, 0); await q.web.stop(); await assert.rejects(b.going);
});
test('브라우저가 스스로 묻는 로그인(401)에서 멈추지 않고, 기억해 두면 들어간다', opts, async (t) => {
  const w = await start(t, { kind: 'basic' }); const t0 = Date.now(); const a = w.visit('/list'); const need = await a.need(); t.diagnostic(`묻기까지 ${Date.now() - t0}ms`);
  assert.equal(need.can, true); assert.equal((await w.web.give({ ...ME, password: 'Green-hill-1', keep: true, kind: 'site' }, w.base)).ok, false);
  assert.equal((await w.web.give({ ...ME, keep: true, kind: 'site' }, w.base)).ok, true); await a.going; assert.match(w.text(), /E-101/); assert.equal(w.logins.list().length, 1);
});
test('적은 비밀번호를 되비추는 페이지: 읽은 글에서도, 묻는 말에서도 가린다', opts, async (t) => {
  const w = await start(t, { kind: 'echo' }); const a = w.visit(); await a.need();
  const r = await w.web.give({ ...ME, password: 'Blue-sky-78', keep: true, kind: 'site' }, w.base); assert.equal(r.ok, false); assert.doesNotMatch(JSON.stringify([w.needs, w.text()]), /Blue-sky/);
  assert.equal((await w.web.give({ ...ME, keep: true, kind: 'site' }, w.base)).ok, true); await a.going; assert.match(w.text(), /●●●●/); assert.doesNotMatch(JSON.stringify(w.web.page()), /Blue-sky/);
});
test('다른 주소의 공용 로그인: 그 주소에만 적고, 한 번 기억하면 다른 시스템도 저절로 들어간다', opts, async (t) => {
  const sso = createLoginSite({ kind: 'form', host: 'localhost' }); const at = await sso.listen();
  const w = await start(t, { kind: 'sso', sso: () => at }, { also: sso }); const a = w.visit('/list'); const need = await a.need(); assert.equal(need.origin, at);
  assert.equal((await w.web.give({ ...ME, keep: true, kind: 'company' }, at)).ok, true); await a.going; assert.match(w.text(), /E-101/); assert.deepEqual(w.logins.list()[0].at, [at]);
  assert.equal(w.logins.open(w.logins.list()[0].id, w.base), null); // 들어가려던 곳에는 내주지 않는다
  w.site.signOut(); sso.signOut(); await w.visit('/list').going; assert.match(w.text(), /E-101/); assert.equal(sso.tries.length, 2); assert.equal(w.site.tries.length, 0);
});

test('PIN을 걸어 두면 켜고 처음 한 번만 묻고, 풀면 기다리던 로그인으로 이어진다', opts, async (t) => {
  const w = await start(t); const a = w.visit('/list'); await a.need(); await w.web.give({ ...ME, keep: true, kind: 'portal' }, w.base); await a.going;
  await w.logins.pin.set('pine-tree-9'); w.logins.pin.lock(); w.site.signOut(); // 앱을 껐다 켠 것과 같다
  const b = w.visit('/list'); const need = await b.need(); assert.equal(need.pin, true); assert.equal(need.can, true); assert.equal(w.web.view().need.pin, true); assert.match(need.text, /PIN을 적어 줘/);
  await w.logins.pin.unlock('pine-tree-9'); assert.equal((await w.web.give({ unlocked: true }, w.base)).ok, true); await b.going; assert.match(w.text(), /E-101/);
  w.site.signOut(); const n = w.needs.length; await w.visit('/list').going; assert.match(w.text(), /E-101/); assert.equal(w.needs.length, n);
});
