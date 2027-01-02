'use strict';
/* 들어올 수 있는 사람만 들이기(server-flask/cemong_store/entry.py). 파이썬과 Flask가 있는 곳에서만 돈다(tests/server-flask.test.js 참고).
   사내 로그인은 메일 주소를 적는 가짜 화면으로 흉내 낸다. 브라우저가 하는 일(쿠키, 돌려보내기)은 아래 visit이 대신한다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { PYTHON, scene, startFlask, python } = require('./helpers/flask');

const flask = (name, run) => test(name, { skip: !PYTHON && 'CEMONG_FLASK_PYTHON이 없어 건너뜀' }, run);
const SITE = `
from flask import Response, redirect
STAFF = {'boss': ('나관리', '수석', '1그룹'), 'kim': ('김담당', '책임', '2그룹'), 'lee': ('이담당', '선임', '1그룹')}
def sign_in(request, back, state):
    if request.form.get('mail'):
        return request.form['mail']
    if request.args.get('bad'):
        raise RuntimeError('비밀 kim@mail.example.internal')
    return redirect('http://sso.example.internal/login?back=' + back)
def person(account):
    if account == 'slow':
        raise RuntimeError('비밀')
    row = STAFF.get(account)
    return row and {'name': row[0], 'rank': row[1], 'dept': row[2]}
def members():
    return ['old@mail.example.internal']
`;
const RAW = { auth: { type: 'sso', domains: ['mail.example.internal'] }, managers: [] };
async function open(t, raw = RAW, site = SITE) {
  const { dir, onStop } = scene(t);
  fs.writeFileSync(path.join(dir, 'site_login.py'), site);
  const s = await startFlask(raw, dir);
  onStop(s.close);
  return { ...s, dir, base: `http://127.0.0.1:${s.port}/api/v1` };
}
const b64 = (b) => b.toString('base64url');
// 브라우저처럼: 앱이 연 주소 → 회사 로그인 → 돌아오기 → 앱으로 보내는 주소
async function visit(s, mail, { way = 'cookie', verifier = b64(randomBytes(32)), query = '' } = {}) {
  const state = b64(randomBytes(16));
  const challenge = b64(createHash('sha256').update(verifier).digest());
  const first = await fetch(`${s.base}/entry/login?port=40123&state=${state}&challenge=${challenge}${query}`, { redirect: 'manual' });
  if (first.status !== 302) return { status: first.status, text: await first.text() };
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const form = new URLSearchParams({ mail, ...(way === 'state' ? { state: cookie.slice(cookie.indexOf('=') + 1) } : way === 'saml' ? { RelayState: cookie.slice(cookie.indexOf('=') + 1) } : {}) });
  const r = await fetch(`${s.base}/entry/back`, { method: 'POST', redirect: 'manual', body: form, headers: way === 'cookie' ? { cookie } : {} });
  if (r.status !== 302) return { status: r.status, text: await r.text() };
  const to = new URL(r.headers.get('location'));
  assert.equal(to.origin + to.pathname, 'http://127.0.0.1:40123/callback');
  assert.equal(to.searchParams.get('state'), state);
  return { status: 302, code: to.searchParams.get('code'), verifier };
}
const post = async (s, where, body, ticket) => { const r = await fetch(s.base + where, { method: 'POST', headers: { 'content-type': 'application/json', ...(ticket ? { authorization: `Bearer ${ticket}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const get = async (s, where, ticket) => { const r = await fetch(s.base + where, { headers: ticket ? { authorization: `Bearer ${ticket}` } : {} }); return { status: r.status, ...(await r.json()) }; };
async function enter(s, mail, options) { const v = await visit(s, mail, options); assert.equal(v.status, 302, v.text); const r = await post(s, '/entry/ticket', { code: v.code, verifier: v.verifier }); assert.equal(r.status, 200, r.error); return r.ticket; }
const bossOf = async (s) => { const ticket = await enter(s, 'Boss@mail.example.internal'); const [code] = /CE-\w+-\w+/.exec(python(s.file, 'admin', 'code')); assert.equal((await post(s, '/entry', { do: 'code', text: code }, ticket)).status, 200); return ticket; };

flask('로그인했어도 허용되지 않은 사람은 명단에 관한 것 말고는 아무것도 못 한다', async (t) => {
  const s = await open(t);
  assert.equal((await get(s, '/segments')).status, 401);
  const kim = await enter(s, 'kim@mail.example.internal');
  const no = await get(s, '/segments', kim);
  assert.deepEqual([no.status, no.reason, no.state], [403, 'entry', 'new']);
  for (const [where, body] of [['/org', { do: 'me' }], ['/mail', { do: 'list' }], ['/segment/append', { name: 'kim/2026-12.jsonl', at: 0, text: '{}\n' }], ['/info', { text: '{}' }]]) assert.equal((await post(s, where, body, kim)).status, 403, where);
  assert.equal((await get(s, '/relay', kim)).status, 403);
  for (const what of ['list', 'answer', 'add', 'drop']) assert.equal((await post(s, '/entry', { do: what, id: 'kim', text: 'yes' }, kim)).status, 403, what);
});

flask('처음 온 사람이 요청하고, 관리자가 허용하면 들어온다. 직급은 관리자에게만 간다', async (t) => {
  const s = await open(t);
  const boss = await bossOf(s);
  const kim = await enter(s, 'kim@mail.example.internal', { way: 'state' });
  assert.equal((await post(s, '/entry', { do: 'ask', text: '2그룹 김담당이에요 010-0000-0001 kim@mail.example.internal' }, kim)).state, 'wait');
  const mine = await post(s, '/entry', { do: 'me' }, kim);
  assert.deepEqual([mine.state, mine.name, mine.dept, mine.bosses], ['wait', '김담당', '2그룹', ['나관리']]);
  assert.doesNotMatch(JSON.stringify(mine), /책임|rank/);
  assert.equal((await post(s, '/entry', { do: 'me' }, boss)).waiting, 1);
  const [row] = (await post(s, '/entry', { do: 'list' }, boss)).items;
  assert.deepEqual([row.id, row.name, row.rank, row.dept, row.state, row.word], ['kim', '김담당', '책임', '2그룹', 'wait', '2그룹 김담당이에요 (가림) (가림)']);
  assert.equal((await post(s, '/entry', { do: 'answer', id: 'kim', text: 'yes' }, boss)).status, 200);
  assert.equal((await post(s, '/entry', { do: 'answer', id: 'kim', text: 'yes' }, boss)).status, 404);
  assert.equal((await get(s, '/segments', kim)).status, 200);
  assert.doesNotMatch(JSON.stringify(await post(s, '/entry', { do: 'me' }, kim)), /책임/);
});

flask('빼면 바로 못 들어오고, 다시 넣어도 예전 출입증으로는 안 된다. 쓰던 사이트의 명단보다 여기서 뺀 것이 이긴다', async (t) => {
  const s = await open(t);
  const boss = await bossOf(s);
  const r = await post(s, '/entry', { do: 'add', text: '이담당 <lee@mail.example.internal>; kim\n한글만\nslow' }, boss);
  assert.deepEqual([r.added, r.strange], [['lee', 'kim', 'slow'], ['한글만']]);
  const lee = await enter(s, 'lee@mail.example.internal', { way: 'saml' });
  assert.equal((await get(s, '/segments', lee)).status, 200);
  assert.equal((await post(s, '/entry', { do: 'drop', id: 'lee' }, boss)).status, 200);
  assert.equal((await get(s, '/segments', lee)).status, 401);
  await post(s, '/entry', { do: 'add', text: 'lee' }, boss);
  assert.equal((await get(s, '/segments', lee)).status, 401);
  assert.equal((await get(s, '/segments', await enter(s, 'lee@mail.example.internal'))).status, 200);
  const old = await enter(s, 'old@mail.example.internal');
  assert.equal((await get(s, '/segments', old)).status, 200);
  await post(s, '/entry', { do: 'drop', id: 'old' }, boss);
  assert.equal((await get(s, '/segments', await enter(s, 'old@mail.example.internal'))).status, 403);
  assert.equal((await post(s, '/entry', { do: 'drop', id: 'boss' }, boss)).status, 409);
});

flask('남이 만든 값, 다른 회사 메일, 시작하지 않은 로그인은 받지 않고, 오류에 사람의 정보를 남기지 않는다', async (t) => {
  const s = await open(t);
  assert.equal((await visit(s, 'kim@other.example.internal')).status, 403);
  assert.equal((await visit(s, 'kim@mail.example.internal', { way: 'none' })).status, 400);
  const bad = await visit(s, 'x', { query: '&bad=1' });
  assert.equal(bad.status, 502);
  assert.doesNotMatch(bad.text + s.workers.map((w) => w.said()).join(''), /비밀|kim@/);
  const v = await visit(s, 'kim@mail.example.internal');
  assert.equal((await post(s, '/entry/ticket', { code: v.code, verifier: 'x'.repeat(43) })).status, 400);
  const { ticket } = await post(s, '/entry/ticket', { code: v.code, verifier: v.verifier });
  const [body, mark] = ticket.split('.');
  const forged = `${b64(Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), a: 'boss' })))}.${mark}`;
  for (const no of [forged, v.code, `${body}.`, 'a.b', '한글.값']) assert.equal((await fetch(`${s.base}/entry`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${encodeURI(no)}` }, body: '{}' })).status, 401);
  for (const q of ['port=80', 'port=40123&state=x', 'port=40123&state=0123456789abcdef0&challenge=x']) assert.equal((await fetch(`${s.base}/entry/login?${q}`, { redirect: 'manual' })).status, 400);
});

flask('앞단이 로그인을 맡는 방식에서도 명단만 켤 수 있고, 안 켠 서버는 예전과 똑같다', async (t) => {
  const as = (s, login, body) => fetch(`${s.base}/entry`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-remote-user': login }, body: JSON.stringify(body) }).then((r) => r.json());
  const s = await open(t, { auth: { type: 'proxy' }, entry: true, managers: ['DOM\\boss'] });
  const list = (login) => fetch(`${s.base}/segments`, { headers: { 'x-remote-user': login } }).then((r) => r.status);
  assert.deepEqual([await list('DOM\\boss'), await list('kim@mail.example.internal')], [200, 403]);
  await as(s, 'kim@mail.example.internal', { do: 'ask', name: '김담당', text: '' });
  assert.equal((await as(s, 'DOM\\boss', { do: 'list' })).items[0].name, '김담당');
  await as(s, 'DOM\\boss', { do: 'answer', id: 'kim', text: 'yes' });
  assert.equal(await list('kim@mail.example.internal'), 200);
  const plain = await open(t, { auth: { type: 'proxy' } });
  assert.deepEqual(await as(plain, 'kim', {}), { v: 1, on: false });
  assert.equal((await fetch(`${plain.base}/segments`, { headers: { 'x-remote-user': 'kim' } })).status, 200);
});

flask('서버 담당의 명령으로도 살피고 넣고 뺀다', async (t) => {
  const s = await open(t);
  assert.match(python(s.file, 'entry', 'check', 'kim'), /김담당[\s\S]*책임[\s\S]*2그룹/);
  assert.match(python(s.file, 'entry', 'add', 'kim', 'lee@mail.example.internal'), /2명/);
  assert.match(python(s.file, 'entry', 'list'), /kim {2}김담당/);
  python(s.file, 'admin', 'add', 'Boss@mail.example.internal');
  const boss = await enter(s, 'boss@mail.example.internal');
  assert.equal((await post(s, '/entry', { do: 'me' }, boss)).boss, true);
  await post(s, '/entry', { do: 'add', text: 'park' }, boss); // 그날 처음 적기 바로 앞에 백업한다
  await s.close();
  fs.writeFileSync(path.join(s.dir, 'data', 'entry.json'), '{"rows"');
  python(s.file, 'restore', 'entry.json'); // 명단이 깨져도 모두가 다시 부탁하지 않게 백업에 들어 있다
  assert.match(python(s.file, 'entry', 'list'), /kim {2}김담당/);
  python(s.file, 'entry', 'drop', 'kim');
  assert.doesNotMatch(python(s.file, 'entry', 'list'), /kim/);
});

flask('들어오지 않는 사람의 정보는 기한이 지나면 지우고, 오래된 사본과 전체 백업에는 직급과 부서를 남기지 않는다', async (t) => {
  const { dir, onStop } = scene(t); fs.writeFileSync(path.join(dir, 'site_login.py'), SITE); const first = await startFlask(RAW, dir); let up = true; onStop(async () => { if (up) await first.close(); });
  const s = { ...first, dir, base: `http://127.0.0.1:${first.port}/api/v1` }; const boss = await bossOf(s); const file = path.join(s.dir, 'data', 'entry.json'); const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  await post(s, '/entry', { do: 'add', text: 'kim' }, boss);
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10); const who = { name: '옛사람', rank: '책임', dept: '1그룹' }; const v = read(file);
  Object.assign(v.rows, { refused: { ...who, state: 'no', at: day(91) }, lately: { ...who, state: 'no', at: day(10) }, waited: { ...who, state: 'wait', at: day(31), word: '부탁해요' }, old: { ...who, state: 'no', at: day(200) } });
  Object.assign(v.out, { refused: Date.now() / 1000 - 93 * 86400, lately: Date.now() / 1000 - 86400 }); fs.writeFileSync(file, JSON.stringify(v));
  const small = path.join(s.dir, 'data', 'backup'); for (let n = 1; n <= 40; n += 1) { fs.mkdirSync(path.join(small, day(n)), { recursive: true }); for (const f of ['entry.json', 'org.json']) fs.writeFileSync(path.join(small, day(n), f), '{}'); }
  fs.rmSync(path.join(small, day(0)), { recursive: true, force: true }); const local = new Date(); fs.rmSync(path.join(small, `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`), { recursive: true, force: true });
  up = false; await first.close(); const again = await startFlask(RAW, dir); onStop(again.close); const next = { ...again, base: `http://127.0.0.1:${again.port}/api/v1` };
  assert.equal((await post(next, '/entry', { do: 'add', text: 'lee' }, boss)).status, 200);
  const now = read(file); assert.deepEqual(Object.keys(now.rows).sort(), ['boss', 'kim', 'lately', 'lee', 'old']); assert.deepEqual(now.rows.old, { state: 'no', at: day(200) }, '쓰던 사이트의 명단에 있는 사람은 막아 두되 아이디만 남긴다'); assert.deepEqual(Object.keys(now.out), ['lately']);
  const dates = fs.readdirSync(small).filter((d) => /^\d/.test(d)).sort().reverse(); assert.ok(dates.length > 30); for (const [i, d] of dates.entries()) assert.equal(fs.existsSync(path.join(small, d, 'entry.json')), i < 30, d);
  const zips = path.join(s.dir, 'full'); python(s.file, 'backup', zips); const held = require('../app/main/ingest/zip').openZip(fs.readFileSync(path.join(zips, fs.readdirSync(zips)[0]))).text('entry.json');
  assert.match(held, /김담당/); assert.doesNotMatch(held, /책임|2그룹|"rank"/);
});
