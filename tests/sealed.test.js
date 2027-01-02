'use strict';
// 문서 보안(DRM)이 걸린 파일: CE몽은 풀지 않고 사내 OpenCode에게 읽어 달라고 한다. 읽은 글은 팀 정책이 허락하기 전에는 이 PC에서 나가지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { tidy } = require('./helpers/tidy');
const { folderTalk } = require('./helpers/folder');
const { createLines } = require('../app/main/care/lines');
const { createFeeder } = require('../app/main/ingest/feed');
const { createOpener, readOwn, staysHere } = require('../app/main/ingest/sealed');
const { createShare } = require('../app/main/peers/share');
const { createTeamService } = require('../app/main/team/service');
const { createServerTransport } = require('../app/main/opencode/server');
const { createOpenCodeEngine } = require('../app/main/opencode/engine');
const { checkSealed } = require('../scripts/landing/sealed');
const { openStore } = require('../app/main/store/db');
const { DEFAULTS } = require('../app/main/config');

const LOCK = Buffer.concat([Buffer.from('<## SAMPLE DRM FILE - VER1.00 ##>'), Buffer.from([0, 1, 2, 3, 0, 255, 254, 9])]);
const MEMO = '고객A 알파 과제 수율 회의 메모. 다음 주까지 로그를 정리한다. 담당 010-1234-5678';

function setup(t, { plain = Buffer.from(MEMO), engine = {}, change = () => {}, use = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-seal-')); t.after(() => tidy(dir));
  const store = openStore(':memory:'); t.after(() => store.close());
  const config = structuredClone(DEFAULTS); change(config); const getConfig = () => config;
  const asked = [];
  const openCode = { async openFile(file, o) { asked.push([file, o.most]); return plain; }, ...engine };
  const openSealed = createOpener({ getConfig, openCode: () => openCode, useOpenCode: () => use });
  const feeder = createFeeder({ store, getConfig, openSealed });
  const put = (name, bytes = LOCK) => { const f = path.join(dir, name); fs.writeFileSync(f, bytes); return f; };
  return { dir, store, config, getConfig, asked, feeder, openSealed, put };
}

test('보안이 걸린 파일은 사내 OpenCode로 읽고, 개인정보를 가린 글에 표시를 남긴다', async (t) => {
  const s = setup(t); const file = s.put('알파 회의.txt');
  const r = await s.feeder.addFile(file);
  assert.equal(r.ok, true, r.error); assert.equal(r.feed.meta.sealed, true); assert.match(r.feed.text, /수율 회의/); assert.doesNotMatch(r.feed.text, /1234/);
  assert.equal(s.asked.length, 1); assert.equal(s.asked[0][0], file);
  assert.equal(s.store.feeds.get(r.feed.id).meta.sealed, true, '저장한 뒤에도 표시가 남는다');
  assert.equal((await s.feeder.addFile(file)).duplicate, true);
  // 나중에 보안을 푼 파일을 받으면 표시 없는 자료로 따로 담긴다
  const open = await s.feeder.addFile(s.put('알파 회의 공개본.txt', MEMO)); assert.equal(open.duplicate, false); assert.equal(open.feed.meta.sealed, undefined);
  const lines = createLines({ getConfig: s.getConfig }); assert.match(lines.sealed([r]), /이 PC에만/); assert.equal(lines.sealed([open]), '');
  s.config.documents.sealed = 'team'; assert.doesNotMatch(lines.sealed([r]), /이 PC에만/);
});

test('사내에서 적어 둔 길(site/sealed.js)이 있으면 먼저 쓰고, 안 되면 OpenCode에게 간다', async (t) => {
  const s = setup(t); let way = { open: async (f) => ({ text: `${path.basename(f)}의 글: 수율 91%` }) }; const open = (file, o = {}) => createOpener({ getConfig: s.getConfig, openCode: () => ({ async openFile() { s.asked.push(file); return Buffer.from(MEMO); } }), useOpenCode: () => o.use !== false, own: () => way, waitMs: 200 });
  const file = s.put('규정.docx'); const feeder = createFeeder({ store: s.store, getConfig: s.getConfig, openSealed: open(file) });
  const r = await feeder.addFile(file); assert.equal(r.ok, true, r.error); assert.match(r.feed.text, /규정\.docx의 글: 수율 91%/); assert.equal(r.feed.title, '규정.docx'); assert.equal(r.feed.meta.sealed, true); assert.equal(s.asked.length, 0);
  assert.equal((await open(file, { use: false })(file)).ok, true, 'OpenCode가 꺼져 있어도 이 길은 된다');
  for (const bad of [{ open: async () => null }, { open: async () => { throw new Error('x'); } }, { open: () => new Promise(() => {}) }, { open: async () => ({ text: '' }) }]) { way = bad; const got = await open(file)(file); assert.equal(got.ok, true); assert.equal(got.plain, undefined); }
  assert.equal(s.asked.length, 4); s.config.documents.sealed = 'off'; way = { open: async () => ({ text: '글' }) }; assert.equal((await open(file)(file)).ok, false, '회사 설정이 막으면 이 길도 막힌다');
  const own = path.join(s.dir, 'sealed.js'); assert.deepEqual(readOwn(own), { way: null, problems: [] }); fs.writeFileSync(own, 'module.exports = { opne() {} };'); assert.equal(readOwn(own).problems.length, 1);
  way = { protect: async () => true }; assert.equal(open(file).canProtect(), true); assert.equal(await open(file).protect(file), true); way = null; assert.equal(open(file).canProtect(), false);
});

test('보통 파일은 OpenCode에게 보내지 않는다', async (t) => {
  const s = setup(t);
  assert.equal((await s.feeder.addFile(s.put('메모.txt', MEMO))).ok, true);
  assert.equal((await s.feeder.addFile(s.put('묶음.7z', '7z'))).ok, false);
  assert.equal((await s.feeder.addFile(path.join(s.dir, '없음.docx'))).ok, false);
  fs.mkdirSync(path.join(s.dir, '폴더.docx')); assert.equal((await s.feeder.addFile(path.join(s.dir, '폴더.docx'))).ok, false);
  assert.deepEqual(s.asked, []);
});

test('모르는 형식은 사내 OpenCode에게도 물어보고, 그래도 안 되면 보안 문서라고 하지 않는다', async (t) => {
  const s = setup(t, { plain: null }); const r = await s.feeder.addFile(s.put('모름.xyz', Buffer.alloc(300, 1)));
  assert.equal(r.ok, false); assert.equal(s.asked.length, 1); assert.match(r.error, /읽을 글을 못 찾았어/); assert.doesNotMatch(r.error, /DRM|보안/);
  const opened = setup(t); assert.equal((await opened.feeder.addFile(opened.put('사내.zzz', Buffer.alloc(300, 1)))).feed.meta.sealed, true);
});

test('OpenCode로도 못 열면 무엇을 하면 되는지 말한다', async (t) => {
  const why = async (o) => { const s = setup(t, o); const r = await s.feeder.addFile(s.put('보고서.docx')); assert.equal(r.ok, false); assert.equal(s.store.feeds.list().length, 0); return [r.error, s.asked.length]; };
  assert.match((await why({ plain: LOCK }))[0], /OpenCode로도 안 열려.*Ctrl\+Alt\+M/);
  assert.match((await why({ plain: null }))[0], /OpenCode로도 안 열려/);
  const off = await why({ change: (c) => { c.documents.sealed = 'off'; } }); assert.match(off[0], /회사 설정/); assert.equal(off[1], 0);
  const api = await why({ use: false }); assert.match(api[0], /사내 OpenCode로만/); assert.equal(api[1], 0);
  assert.match((await why({ engine: { openFile: async () => { throw Object.assign(new Error('어떤 모델을 쓸지 아직 안 골랐어.'), { name: 'LlmError' }); } } }))[0], /모델을 쓸지/);
  assert.match((await why({ engine: { openFile: async () => { throw new TypeError('fetch failed'); } } }))[0], /OpenCode로도 안 열려/);
});

test('사적인 서류는 보안을 거쳐 읽었어도 담지 않고, 멈추면 바로 멈춘다', async (t) => {
  const s = setup(t, { plain: Buffer.from('12월 급여 명세서\n지급 총액 3,000,000원\n공제 총액 300,000원') });
  const r = await s.feeder.addFile(s.put('문서.txt')); assert.equal(r.private, true); assert.equal(s.store.feeds.list().length, 0);
  const ctl = new AbortController(); const slow = setup(t, { engine: { openFile: (_f, { signal }) => new Promise((_r, no) => { signal.addEventListener('abort', () => no(signal.reason)); setTimeout(() => ctl.abort(new Error('stopped')), 20); }) } });
  assert.match((await slow.feeder.addFile(slow.put('a.docx'), { signal: ctl.signal })).error, /멈췄어/);
});

test('큰 파일(따로 돌리는 길)도 같다', async (t) => {
  const body = `${MEMO}\n${'알파 과제 로그 한 줄\n'.repeat(12000)}`;
  const s = setup(t, { plain: Buffer.from(body) });
  const r = await s.feeder.addFile(s.put('큰 로그.txt', Buffer.concat([LOCK, Buffer.alloc(400000, 7)])));
  assert.equal(r.ok, true, r.error); assert.equal(r.feed.meta.sealed, true); assert.ok(r.feed.text.length > 50000);
});

test('읽은 글은 동료, 과제 기록, 팀 이슈로 나가지 않는다. 팀 정책이 풀면 나간다', async (t) => {
  const s = setup(t); const { feed } = await s.feeder.addFile(s.put('알파 회의.txt')); const plain = s.feeder.addText({ title: '알파 공개 메모', text: '알파 과제 일정은 다음 주 화요일이다' }).feed;
  assert.equal(staysHere(feed, s.config), true); assert.equal(staysHere(plain, s.config), false);
  const rows = new Map(); const box = () => ({ list: () => [...rows.values()], get: (id) => rows.get(id), put: (x) => { rows.set(x.id, x); return x; }, remove: (id) => rows.delete(id) });
  const share = createShare({ store: s.store, box, getConfig: s.getConfig });
  const titles = () => share.preview({ words: '알파' }).items.map((x) => x.title);
  assert.deepEqual(titles(), ['알파 공개 메모']); assert.deepEqual(share.give('알파 수율', [feed.id]), []); assert.deepEqual(share.suggest('알파 수율 회의').map((x) => x.id).filter((id) => id === feed.id), []);
  const team = createTeamService({ getConfig: s.getConfig, getClient: () => ({ mock: true }), store: s.store, packs: { categories: ['기타'] } });
  assert.match((await team.draft({ feedId: feed.id })).error, /이 PC 밖으로/); assert.notEqual((await team.draft({ feedId: plain.id })).error, (await team.draft({ feedId: feed.id })).error);
  s.config.documents.sealed = 'team';
  assert.equal(titles().length, 2); assert.equal(share.give('알파 수율', [feed.id]).length, 1); assert.doesNotMatch((await team.draft({ feedId: feed.id })).error || '', /이 PC 밖으로/);
});

test('맡은 폴더에서도 읽되, 그 자리에서 고치지 않고, 처음 저장할 때 보안이 없는 파일이 된다고 알리고 묻는다', async (t) => {
  const opened = []; const openSealed = async (file) => { opened.push(path.basename(file)); return { ok: true, bytes: Buffer.from(file.endsWith('.py') ? 'rate = 0.9\n' : MEMO) }; };
  const s = await folderTalk(t, { '보고.txt': LOCK, 'calc.py': LOCK, 'memo.csv': LOCK, 'note.md': '하나\n' }, { folderWork: { openSealed } });
  assert.equal(s.work.setTrust(true), true);
  const r = await s.call('folder_read', { path: 'calc.py' }); assert.equal(r.ok, true, r.summary); assert.match(r.data.text, /rate = 0\.9/); assert.match(r.summary, /사내 OpenCode로 열었어/);
  assert.equal(s.work.trust(), false, '보안 문서를 읽은 뒤에는 묻지 않기가 꺼진다'); assert.equal(s.work.setTrust(true), false); assert.equal(s.work.canTrust(), false);
  const n = s.cards.length; assert.equal((await s.call('folder_write', { path: '새 파일.md', content: 'rate = 0.9' })).ok, true); assert.equal(s.cards.length, n + 1); assert.match(s.cards.at(-1).body, /보안이 없는 파일로 저장돼/); assert.equal(s.work.canTrust(), true, '알고 허락했으면 다시 막지 않는다');
  const e = await s.call('folder_edit', { path: 'calc.py', edits: [{ old: 'rate', new: 'r' }] }); assert.equal(e.ok, false); assert.match(JSON.stringify(e), /옆에 새 파일로/);
  assert.match(JSON.stringify(await s.call('folder_write', { path: 'calc.py', content: 'x' })), /옆에 새 파일로/); assert.ok(fs.readFileSync(s.at('calc.py')).equals(LOCK), '원래 파일은 그대로다');
  s.work.close(); await s.work.openAt(s.root); assert.equal(s.work.canTrust(), true, '폴더를 새로 맡으면 처음으로 돌아간다');
  const none = await folderTalk(t, { 'calc.py': LOCK }); assert.equal((await none.call('folder_read', { path: 'calc.py' })).ok, false);
  const doc = await folderTalk(t, { '보고.docx': LOCK }, { folderWork: { openSealed: async () => ({ ok: false, error: '안 열려' }) } }); assert.match((await doc.call('folder_read', { path: '보고.docx' })).summary, /안 열려/);
});

test('OpenCode에게는 그 파일의 폴더와 이름만 말하고, 너무 크면 받지 않는다', async (t) => {
  const seen = []; let body = Buffer.from('내용'); let status = 200;
  const server = http.createServer((req, res) => { seen.push([req.method, decodeURIComponent(req.url), Boolean(req.headers.authorization)]); res.writeHead(status, { 'content-type': 'application/octet-stream' }); res.end(body); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const child = Object.assign(new (require('node:events'))(), { exitCode: null, stdout: new (require('node:events'))(), stderr: new (require('node:events'))() });
  const transport = createServerTransport({ exe: 'x', env: {}, cwd: 'C:\\빈 폴더', model: 'a/b', kill() {}, spawn() { setImmediate(() => child.stdout.emit('data', url)); return child; },
    fetch: async (u, o = {}) => { if (u.includes('/api/fs/read')) return fetch(u, o); if (u.endsWith('/api/event')) return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"type":"server.connected"}\n\n')); o.signal.addEventListener('abort', () => { try { c.close(); } catch { /* 이미 닫힘 */ } }); } })); return new Response('{}', { status: o.headers ? 200 : 401 }); } });
  await transport.start(); t.after(() => transport.close());
  const file = path.join('C:\\', '문서', '보고 #1 50%.docx');
  assert.equal(String(await transport.read(file, { most: 100 })), '내용');
  assert.equal(seen[0][0], 'GET'); assert.equal(seen[0][2], true); assert.ok(seen[0][1].includes('/api/fs/read/보고 #1 50%.docx?')); assert.ok(seen[0][1].endsWith(path.dirname(file)));
  body = Buffer.alloc(200000); assert.equal(await transport.read(file, { most: 100 }), null); status = 404; assert.equal(await transport.read(file, { most: 1e6 }), null);
});

test('답을 받는 중에는 파일을 열어도 OpenCode를 다시 켜지 않고, 답이 끝나면 바뀐 설정에 맞춘다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-seal-')); t.after(() => tidy(dir));
  const config = structuredClone(DEFAULTS); Object.assign(config.opencode, { model: 'a/b', allowedProviders: ['a'] }); let started = 0; let finish = null;
  const prompt = (p) => new Promise((r) => { finish = () => r({ sessionId: 's', text: '응', finish: 'stop' }); p.onEvent({ type: 'session', sessionId: 's' }); });
  const server = () => ({ kind: 'server', async start() { started += 1; }, alive: () => true, prompt, read: async (f) => Buffer.from(f), remove: async () => {}, close: async () => {} });
  const make = (transports) => createOpenCodeEngine({ getConfig: () => config, registry: { specs: () => [] }, gate: {}, store: {}, bus: { emit() {} }, baseCtx: {}, dir, locate: () => 'x.exe', run: async () => ({ out: '2.3.2' }), reap: async () => false, transports });
  const engine = make({ server, cli: server }); t.after(() => engine.close());
  const talk = engine.chat({ messages: [{ content: '정리해 줘' }] }); for (let i = 0; !finish && i < 200; i += 1) await new Promise((r) => setTimeout(r, 5));
  config.opencode.imageModel = 'a/c'; assert.equal(String(await engine.openFile('가', {})), '가'); assert.equal(started, 1, '받던 답이 끊기지 않는다');
  finish(); assert.equal((await talk).content, '응'); assert.equal(String(await engine.openFile('나', {})), '나'); assert.equal(started, 2, '옛 설정으로 켠 것을 계속 쓰지 않는다');
  const old = make({ server: () => ({ ...server(), read: undefined }), cli: server }); t.after(() => old.close());
  await assert.rejects(old.openFile('가', {}), /읽어 주는 기능이 없어/);
});

test('착륙 점검은 내용을 보이지 않고 열리는지만 말한다', async (t) => {
  const s = setup(t); const file = s.put('알파 회의.txt'); const plain = s.put('메모.txt', MEMO);
  const look = async (f, bytes, change = () => {}) => { const items = []; const config = structuredClone(DEFAULTS); change(config); await checkSealed({ file: f, config, add: (i) => items.push(i), makeEngine: () => ({ openFile: async () => { if (bytes instanceof Error) throw bytes; return bytes; }, close: async () => {} }) }); assert.doesNotMatch(JSON.stringify(items), /수율|알파/); return items; };
  assert.deepEqual((await look(plain)).map((i) => i.status), ['ok']);
  const good = await look(file, Buffer.from(MEMO)); assert.deepEqual(good.map((i) => i.status), ['ok', 'ok']); assert.match(good[1].detail, /열림\(글자 \d+자\)/);
  const same = await look(file, LOCK); assert.equal(same[1].status, 'fail'); assert.match(same[1].detail, /걸린 그대로/); assert.match(same[1].fix, /opencode\.exe/);
  assert.match((await look(file, null))[1].detail, /주지 않음/); assert.equal((await look(file, null, (c) => { c.documents.sealed = 'off'; }))[1].status, 'warn'); assert.equal((await look(path.join(s.dir, '없음.txt')))[0].status, 'fail');
  // site/sealed.js에 적은 길이 있으면 그것부터 보고, 안 되면 사내 OpenCode로 넘어간다
  const mine = async (own, bytes = Buffer.from(MEMO)) => { const items = []; await checkSealed({ file: file, config: structuredClone(DEFAULTS), add: (i) => items.push(i), route: () => own, makeEngine: () => ({ openFile: async () => bytes, close: async () => {} }) }); return items.map((i) => `${i.id}:${i.status}`); };
  assert.deepEqual(await mine({ way: { open: async () => ({ text: MEMO }) }, problems: [] }), ['sealed_plain:ok', 'sealed_own:ok']);
  assert.deepEqual(await mine({ way: { open: async () => null }, problems: [] }), ['sealed_plain:ok', 'sealed_own:warn', 'sealed_open:ok']);
  assert.deepEqual(await mine({ way: null, problems: ['읽지 못했어.'] }), ['sealed_plain:ok', 'sealed_own:fail']);
});
