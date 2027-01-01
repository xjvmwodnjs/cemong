'use strict';
// 팀 폴더 없이 저장 서버의 게시판(board)에 이슈와 팀 지식을 두기: 두 PC가 같은 것을 보는지, 남의 것을 못 고치는지, 바뀐 것만 받는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { FLASK, PROXY, server, tempDir } = require('./helpers/server');
const { ledgerConnection } = require('../scripts/fake-storage');
const { callApi } = require('../app/main/integrations/httpApi');
const { createLedgerCaller } = require('../app/main/integrations/ledgerCall');
const { createTeamService, createKnowledgeService } = require('../app/main/team/service');
const { createDaily } = require('../app/main/daily');
const { checkBoard } = require('../app/main/ledger/health');
const { serverSource, PART, LATE } = require('../app/main/update/source');
const { beside } = require('../app/main/integrations/tryOut');
const { main } = require('../server');

const NOW = new Date('2026-12-31T09:00:00.000Z');
const PACKS = { ce: true, terms: { customer: '고객', issue: '이슈' }, categories: ['기술문의', '기타'] };
const draft = (title, more) => ({ title, summary: `${title} 건을 정리한 글`, severity: 'mid', status: 'open', ...more });

// PC 한 대. 부른 요청을 세어 바뀐 것만 받는지 본다
function pc(t, url, login, id, { dir = '', store = 'api', copyDir = tempDir(t), tools, before = () => {} } = {}) {
  const entry = { ...ledgerConnection(`${url}/api/v1`), purpose: 'ledger', headers: { 'x-remote-user': login } };
  const calls = [];
  const config = { user: { id }, team: { dir, alias: `${login} 담당` }, ledger: { store } };
  const integrations = { ledger: { info: () => ({ key: url, label: '과제 장부 저장소', ready: true }), call: async (name, args) => {
    calls.push(args.do || name);
    await before(args);
    const tool = entry.tools.find((x) => x.name === name && (!tools || tools.includes(name)));
    return (await callApi({ fetch, entry, tool, args })).value;
  } } };
  const team = createTeamService({ getConfig: () => config, integrations, getClient: () => ({ mock: true }), store: {}, packs: PACKS, now: () => NOW, copyDir });
  const knowledge = createKnowledgeService({ getConfig: () => config, integrations, copyDir });
  const share = async (input) => { const p = await team.prepare(input); return { ...(await team.share(p.issue, team.at())), issue: p.issue }; };
  return { config, calls, team, knowledge, share, copyDir };
}

test('두 PC가 팀 폴더 없이 서버만으로 이슈를 올리고 보고 고치고 거둔다', async (t) => {
  const s = await server(t, PROXY);
  fs.writeFileSync(path.join(s.data, 'team.json'), JSON.stringify({ schema: 1, name: '공정 1팀', categories: ['수율', '기타'], customers: ['고객A'] }));
  const [ja, na] = [pc(t, s.url, 'ja', 'uJa'), pc(t, s.url, 'na', 'uja')]; // 대소문자만 다른 번호
  assert.deepEqual(await ja.team.team().list({}), []);
  assert.equal((await ja.team.team().config()).name, '공정 1팀');
  const a = await ja.share(draft('알파 수율 확인', { category: '수율' }));
  assert.deepEqual([a.ok, a.verified, a.issue.category], [true, true, '수율']);
  await na.share(draft('베타 일정 문의'));
  const seen = await na.team.team().list({});
  assert.deepEqual(seen.map((x) => [x.title, x.authorId, x.authorName]).sort(), [['베타 일정 문의', 'uja', 'na 담당'], ['알파 수율 확인', 'uJa', 'ja 담당']]);
  assert.equal((await na.team.team().update(a.issue.id, { status: 'closed' })).ok, false, '남의 이슈는 고치지 못한다');
  assert.equal((await ja.team.team().update(a.issue.id, { status: 'closed' })).verified, true);
  assert.equal((await ja.team.team().get(a.issue.id)).history.length, 1);
  assert.equal((await na.team.team().withdraw(a.issue.id)).ok, false);
  assert.equal((await ja.team.team().withdraw(a.issue.id)).verified, true);
  assert.deepEqual((await ja.team.team().list({})).map((x) => x.title), ['베타 일정 문의']);
  assert.equal(fs.readdirSync(path.join(s.data, 'issues')).sort().join(), 'uja,u~ja');
});

test('바뀐 것이 없으면 목록도 받지 않고, 바뀌면 그 글만 받는다. 다시 켜도 그렇다', async (t) => {
  const s = await server(t, PROXY);
  const [ja, na] = [pc(t, s.url, 'ja', 'u1'), pc(t, s.url, 'na', 'u2')];
  for (let i = 0; i < 5; i += 1) await ja.share(draft(`이슈 ${i}`));
  const fresh = (p) => pc(t, s.url, 'na', 'u2', { copyDir: p.copyDir });
  const look = async (p) => { p.calls.length = 0; const n = (await p.team.team().list({})).length; return [n, p.calls.join()]; };
  assert.deepEqual(await look(na), [5, 'list,read']);
  await new Promise((r) => { setTimeout(r, 2100); });
  assert.deepEqual(await look(na), [5, 'list']);
  assert.deepEqual(await look(na), [5, ''], '금방 다시 물으면 서버에 묻지 않는다');
  await new Promise((r) => { setTimeout(r, 1200); }); // 사본이 적히기를 기다린다
  const again = fresh(na);
  assert.deepEqual(await look(again), [5, 'list'], '다시 켜면 내 PC의 사본에서 시작한다');
  await na.team.team.drop();
  assert.equal(fs.existsSync(path.join(na.copyDir, 'issues.json')), false);
});

test('팀 지식도 서버에 두고, 가린 뒤에 올라간다', async (t) => {
  const s = await server(t, PROXY);
  const [ja, na] = [pc(t, s.url, 'ja', 'u1'), pc(t, s.url, 'na', 'u2')];
  const p = ja.knowledge().prepare({ title: '장비 점검 순서', body: '1. 전원 2. 가스\n문의 someone@corp.example.internal', tags: ['점검'] });
  assert.equal((await ja.knowledge().share(p)).verified, true);
  const [seen] = await na.knowledge().list({ query: '점검' });
  assert.equal(seen.title, '장비 점검 순서');
  assert.doesNotMatch(seen.body, /someone/);
  assert.equal((await na.knowledge().withdraw(seen.id)).ok, false);
  assert.equal((await ja.knowledge().withdraw(seen.id)).verified, true);
  assert.equal(ja.knowledge().dir, `api:${s.url}`);
});

test('남의 이름으로 올리거나 거둘 수 없고 관리자도 마찬가지다. 이상한 이름과 큰 글은 받지 않는다', async (t) => {
  const s = await server(t, { ...PROXY, managers: ['boss'] });
  const board = (login, body) => s.ask(login, 'POST /board', { do: '', shelf: 'issues', name: '', text: '', ...body });
  const name = `u1/${randomUUID()}`;
  assert.equal((await board('ja', { do: 'put', name, text: '{"a":1}' })).status, 200);
  for (const who of ['na', 'boss']) for (const what of ['put', 'drop']) assert.equal((await board(who, { do: what, name, text: '{}' })).status, 403, `${who} ${what}`);
  for (const bad of ['../x/y', 'u1', 'u1/a/b', 'u1/..', '', 'u1/a.json']) assert.equal((await board('ja', { do: 'put', name: bad, text: '{}' })).status, 400, bad);
  assert.equal((await board('ja', { do: 'put', shelf: 'post', name, text: '{}' })).status, 400);
  assert.equal((await board('ja', { do: '__proto__' })).status, 400);
  assert.equal((await board('ja', { do: 'put', name, text: 'x'.repeat(256 * 1024 + 1) })).status, 413);
  assert.equal((await board('ja', { do: 'read', text: '[]' })).status, 400);
  assert.equal((await board('', { do: 'list' })).status, 401);
  const { items, mark } = await board('na', { do: 'list' });
  assert.deepEqual(items.map((x) => x[0]), [name]);
  assert.deepEqual([(await board('na', { do: 'list', text: mark })).same, (await board('na', { do: 'read', text: JSON.stringify([name, 'u9/none']) })).items], [true, [{ name, text: '{"a":1}' }, { name: 'u9/none', text: '' }]]);
  await s.close();
  const log = fs.readFileSync(path.join(s.data, 'access', fs.readdirSync(path.join(s.data, 'access'))[0]), 'utf8');
  assert.match(log, new RegExp(`POST /board\t200\t${name}`));
  assert.equal(log.split('\n').filter((x) => /\t200\t/.test(x)).length, 1, '보는 것은 적지 않는다');
});

test('큰 글이 많으면 나눠서 받고, 읽는 사이에 거둔 글은 건너뛴다', async (t) => {
  const s = await server(t, PROXY);
  const ja = pc(t, s.url, 'ja', 'u1');
  const base = path.join(s.data, 'issues', 'u1');
  fs.mkdirSync(base, { recursive: true });
  const { issue } = await ja.share(draft('본보기'));
  for (let i = 0; i < 40; i += 1) { const id = `big-${i}`; fs.writeFileSync(path.join(base, `${id}.json`), JSON.stringify({ ...issue, id, title: `큰 글 ${i}`, more: '가'.repeat(30000) })); }
  fs.writeFileSync(path.join(base, 'broken.json'), '{');
  await s.close();
  const next = await server(t, PROXY, path.dirname(s.data));
  const na = pc(t, next.url, 'na', 'u2');
  assert.equal((await na.team.team().list({})).length, 41);
  assert.equal((await na.team.team().status()).broken, 1);
  assert.ok(na.calls.filter((x) => x === 'read').length > 3);
});

test('목록과 글을 받는 사이에 거뒀다가 똑같이 되살린 이슈도 다음에는 보인다', async (t) => {
  const s = await server(t, PROXY);
  const ja = pc(t, s.url, 'ja', 'u1');
  const { issue } = await ja.share(draft('되살린 이슈'));
  await ja.share(draft('그대로 있는 이슈'));
  const board = (body) => s.ask('ja', 'POST /board', { shelf: 'issues', name: `u1/${issue.id}`, text: '', ...body });
  const text = fs.readFileSync(path.join(s.data, 'issues', 'u1', `${issue.id}.json`), 'utf8');
  let once = true;
  const na = pc(t, s.url, 'na', 'u2', { before: async (args) => { if (args.do === 'read' && once) { once = false; assert.equal((await board({ do: 'drop' })).status, 200); } } });
  assert.equal((await na.team.team().list({})).length, 1);
  assert.equal((await board({ do: 'put', text })).status, 200);
  await new Promise((r) => { setTimeout(r, 2100); });
  assert.equal((await na.team.team().list({})).length, 2);
});

test('미리보기를 누른 뒤 준비하는 사이에 저장소가 바뀌면 새 저장소에 올리지 않는다', async (t) => {
  const s = await server(t, PROXY);
  const dir = tempDir(t);
  const ja = pc(t, s.url, 'ja', 'u1', { before: (args) => { if (args.do === 'about' && ja.moving) ja.config.team.dir = dir; } });
  const seen = await ja.team.prepare(draft('옮기기 전에 본 것'));
  assert.equal(seen.ok, true);
  ja.config.team.alias = '다른 별명'; // 팀 설정을 다시 읽게 한다
  ja.moving = true;
  const r = await ja.team.share(seen.issue, ja.team.at());
  assert.deepEqual([r.ok, /저장소가 바뀌었어/.test(r.error)], [false, true]);
  assert.deepEqual([fs.existsSync(path.join(dir, 'issues')), ja.calls.includes('put')], [false, false]);
});

test('서버가 옛 판이거나 끊기면 까닭을 말하고, 팀 폴더를 골라 두면 폴더를 쓴다', async (t) => {
  const s = await server(t, PROXY);
  const old = createLedgerCaller({ states: () => new Map([['x', { entry: { id: 'x', purpose: 'ledger', label: '저장소', binding: 'b' }, list: [] }]]), enabled: () => true, ready: () => true, build: () => { throw new Error('부르면 안 됨'); } });
  await assert.rejects(old.call('board', {}), /게시판\(board\)이 없어/);
  const ja = pc(t, s.url, 'ja', 'u1');
  await ja.share(draft('서버에 둔 것'));
  await s.close();
  await new Promise((r) => { setTimeout(r, 2100); });
  const st = await ja.team.team().status();
  assert.equal(st.ok, false);
  assert.ok(st.error);
  assert.equal((await checkBoard(() => ja.team.team().status())).status, 'fail');
  assert.equal((await checkBoard(() => null)).status, 'skip');
  assert.equal((await ja.share(draft('못 올리는 것'))).ok, false);
  const seen = await require('../app/packs/ce/team-tools').find((x) => x.name === 'team_issues').run({}, { team: () => ja.team.team(), now: () => new Date() });
  assert.deepEqual([seen.ok, seen.summary], [false, st.error], '끊겼는데 0건이라고 답하지 않는다');
  const dir = tempDir(t);
  const both = pc(t, s.url, 'ja', 'u1', { dir });
  assert.equal((await both.share(draft('폴더에 둔 것'))).verified, true);
  assert.deepEqual([both.calls.length, fs.readdirSync(path.join(dir, 'issues'))], [0, ['u1']]);
  const none = pc(t, s.url, 'ja', 'u1', { store: 'folder' });
  assert.equal(none.team.team(), null);
  assert.equal((await none.team.share({}, '')).ok, false);
});

test('새 버전 소식은 서버가 둔 글만 보여 주고 아무것도 열지 않는다', async (t) => {
  const s = await server(t, PROXY);
  fs.mkdirSync(path.join(s.data, 'releases'));
  fs.writeFileSync(path.join(s.data, 'releases', 'latest.json'), '\uFEFF{"version":"9.0.0","notes":"사내 자료실의 CE몽 폴더에서 받아요"}');
  const ja = pc(t, s.url, 'ja', 'u1');
  const said = [];
  const daily = createDaily({ store: {}, getConfig: () => ja.config, version: '0.17.0', notify: (m) => said.push(m), release: ja.team.release });
  await daily.checkUpdate(); await daily.checkUpdate();
  assert.equal(said.length, 1);
  assert.match(said[0].text, /9\.0\.0[\s\S]*사내 자료실/);
  assert.equal(said[0].actions, undefined);
});

test('새 판의 파일을 조각으로 나눠 주고, 그 폴더 밖의 것은 내주지 않는다', async (t) => {
  const s = await server(t, PROXY); const files = path.join(s.data, 'releases', 'files');
  const part = (name, text = '0') => s.ask('ja', 'POST /board', { do: 'part', shelf: '', name, text });
  const sha = 'a'.repeat(64);
  assert.deepEqual((({ status, size, data }) => [status, size, data])(await part(sha)), [200, 0, ''], '아직 아무것도 내보내지 않은 서버');
  fs.mkdirSync(files, { recursive: true });
  const bytes = Buffer.alloc(PART + 321, 9); fs.writeFileSync(path.join(files, `${sha}.gz`), bytes);
  const call = (name, args) => { const { do: what, shelf, name: at, text } = args; if (name !== 'board') throw new Error('여기서는 보지 않음'); return s.ask('ja', 'POST /board', { do: what, shelf, name: at, text }).then((r) => { if (r.status !== 200) throw Object.assign(new Error('막힘'), { status: r.status }); return r; }); };
  const real = serverSource(call, 'k');
  const [one, two, end] = [await real.part(sha, 0), await real.part(sha, PART), await real.part(sha, bytes.length)];
  assert.deepEqual([one.size, one.data.length, two.data.length, end.data.length], [bytes.length, PART, 321, 0]);
  assert.ok(Buffer.concat([one.data, two.data]).equals(bytes));
  await assert.rejects(real.part('b'.repeat(64), 0), { message: LATE });
  for (const [name, text] of [['../latest', '0'], ['..\\..\\team', '0'], [`${sha}/x`, '0'], [sha.toUpperCase(), '0'], [sha, '-1'], [sha, ''], [sha, '1e3'], [5, '0'], [sha, 5]]) assert.equal((await part(name, text)).status, 400, `${name} ${text}`);
  assert.equal((await s.ask('', 'POST /board', { do: 'part', shelf: '', name: sha, text: '0' })).status, 401, '로그인하지 않은 사람에게는 주지 않는다');
  assert.equal(await real.latest(), '');
  // ledger.cmd check가 서버 담당에게 알려 준다. 옛 서버는 모르는 일을 400으로 답한다
  assert.deepEqual((await beside(call)).slice(1), ['이슈와 팀 지식(게시판): 됨', '새 버전 나눠 주기(자동 업데이트): 됨', '조직별로 나눠 보기: 안 됨. 모두가 모두의 기록을 봐. 나누려면 사내 Flask 서버의 새 판과 새로 만든 연결이 있어야 해.']);
  const split = async (name, args) => (name === 'org' ? { on: true, units: [{}, {}] } : call(name, args));
  assert.match((await beside(split))[3], /나눠 보기: 켜짐\(조직 2개\)/);
  const old = async (name, args) => { if (args.do === 'part') throw Object.assign(new Error('모르는 일'), { status: 400 }); return call(name, args); };
  assert.match((await beside(old))[2], /자동 업데이트\): 아직 안 됨\. 서버가 옛 판이야\. .*이것 없이도/);
});

// 이슈만 올리고 떠난 사람의 번호도 잠기고, 이미 번호가 있는 사람이 이어받지 못한다
async function pcSeal(run, said) { assert.equal(await run('seal'), 0); assert.match(said.at(-1), /잠글 번호가 없어요/); }
test('이슈만 있는 옛 번호를 다른 사람이 차지하지 못한다', async (t) => {
  const s = await server(t, PROXY);
  fs.mkdirSync(path.join(s.data, 'issues', 'gone'), { recursive: true });
  fs.writeFileSync(path.join(s.data, 'issues', 'gone', 'a.json'), '{"a":1}');
  const board = (login, name) => s.ask(login, 'POST /board', { do: 'put', shelf: 'issues', name, text: '{}' });
  assert.equal((await board('ja', 'u1/a')).status, 200);
  assert.equal((await board('ja', 'gone/a')).status, 403);
  assert.equal(await s.people.seal(), 1);
  assert.equal((await board('na', 'gone/a')).status, 403);
});

test('팀 폴더에 쌓은 이슈와 팀 지식도 server.cmd import로 옮겨 온다', { skip: FLASK && 'Node판의 명령. Flask판은 server-flask.test.js에서 본다' }, async (t) => {
  const dir = tempDir(t);
  const folder = path.join(dir, 'share');
  fs.mkdirSync(folder);
  const before = pc(t, 'http://127.0.0.1:1', 'ja', 'uJa', { dir: folder });
  await before.share(draft('옛 이슈'));
  await before.knowledge().share(before.knowledge().prepare({ title: '옛 지식', body: '내용' }));
  fs.writeFileSync(path.join(folder, 'team.json'), '{"schema":1,"name":"공정 1팀"}');
  fs.mkdirSync(path.join(folder, 'releases')); fs.writeFileSync(path.join(folder, 'releases', 'latest.json'), '{"version":"9.0.0","sealed":"x","sign":"y"}');
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ port: 0, dataDir: 'data', auth: { type: 'proxy' } }));
  const said = [];
  const run = (...args) => main([...args, `--config=${file}`], { say: (x) => said.push(x) });
  assert.equal(await run('import', folder), 0);
  assert.match(said.at(-1), /기록 파일 0개, 이슈와 팀 지식 2개/);
  await assert.rejects(run('import', folder), /이미 이슈나 팀 지식이 있어요/);
  assert.equal(fs.existsSync(path.join(dir, 'data', 'releases', 'latest.json')), false, '파일 없이 안내문만 옮기면 모두가 못 받는 새 판을 기다린다');
  const s = await server(t, PROXY, dir);
  const ja = pc(t, s.url, 'ja', 'uJa');
  const [old] = await ja.team.team().list({});
  assert.equal(old.title, '옛 이슈');
  assert.equal((await ja.team.team().config()).name, '공정 1팀');
  assert.equal((await ja.team.team().update(old.id, { status: 'closed' })).verified, true, '옮긴 뒤에도 내 것은 내가 고친다');
  assert.deepEqual((await ja.knowledge().list({})).map((x) => x.title), ['옛 지식']);
  await s.close();
  await assert.doesNotReject(pcSeal(run, said));
});
