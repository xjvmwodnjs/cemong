'use strict';
/* Flask판 과제 저장 서버(server-flask/). 파이썬과 Flask가 있는 곳에서만 돈다. 없으면 건너뛰므로 회사 PC의 키트 시험에는 지장이 없다.
     set CEMONG_FLASK_PYTHON=파이썬 경로   그다음 test.cmd
   Node판과 같은 시험(server, peers-server, team-board)을 워커 두 개로 한 번 더 돌리고, Flask판에만 있는 것을 아래에서 본다. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { A, LINE, SIZE, PROXY, client } = require('./helpers/server');
const { checkStorage } = require('../app/main/ledger/storage/contract');
const { createTeamStore } = require('../app/main/team/store');
const { createKnowledge } = require('../app/main/team/knowledge');
const { createFolderStorage } = require('../app/main/ledger/storage/folder');
const { PYTHON, HOME, ENV, scene, python, worker, startFlask } = require('./helpers/flask');

const flask = (name, run, more = {}) => test(name, { skip: !PYTHON && 'CEMONG_FLASK_PYTHON이 없어 건너뜀', ...more }, run);
const ask = async (port, login, route, body, base = '/api/v1') => {
  const [method, where] = route.split(' ');
  const r = await fetch(`http://127.0.0.1:${port}${base}${where}`, { method, headers: { 'x-remote-user': login, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const add = (port, login, name, at = 0, text = LINE) => ask(port, login, 'POST /segment/append', { name, at, text });
async function open(t, raw = PROXY, options, { dir, onStop } = scene(t)) {
  const s = await startFlask(raw, dir, options);
  onStop(s.close);
  return { ...s, dir, onStop, data: path.join(dir, 'data') };
}
const failing = (file, ...args) => { const r = spawnSync(PYTHON, [path.join(HOME, 'serve.py'), `--config=${file}`, ...args], { env: ENV, encoding: 'utf8' }); return { code: r.status, said: r.stdout + r.stderr }; };

flask('Node판과 같은 시험을 워커 두 개로 모두 통과한다', async () => {
  const files = ['server', 'peers-server', 'team-board'].map((n) => path.join(__dirname, `${n}.test.js`));
  const env = { ...process.env, CEMONG_SERVER: 'flask' };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--test', ...files], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (part) => { said += part; });
  assert.equal(await new Promise((resolve) => { child.on('exit', resolve); }), 0, said.slice(-4000));
  assert.match(said, /pass (?:2[5-9]|[3-9]\d)/);
}, { timeout: 400000 }); // 시험 파일 세 개를 통째로 다시 돌린다. 혼자서도 80초 가까이 걸려, 다른 시험과 함께 돌면 120초를 넘긴다

flask('여러 워커가 한꺼번에 적어도 한 줄도 빠지거나 섞이지 않는다', async (t) => {
  const s = await open(t, PROXY, { workers: 3 });
  const people = Array.from({ length: 6 }, (_, i) => `p${i}`);
  await Promise.all(people.flatMap((id) => [0, 1].map(async (hand) => { // 한 사람이 두 손으로 같은 파일에 적는다
    let at = 0;
    for (let n = 0; n < 15;) {
      const r = await add(s.port, id, `${id}/2026-12.jsonl`, at, `{"n":"${hand}-${n}"}\n`);
      if (r.status === 200) n += 1; else assert.equal(r.status, 409);
      at = r.size;
    }
  })));
  for (const id of people) {
    const lines = fs.readFileSync(path.join(s.data, 'log', id, '2026-12.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).n);
    assert.equal(lines.length, 30);
    for (const hand of [0, 1]) assert.deepEqual(lines.filter((x) => x.startsWith(hand)), Array.from({ length: 15 }, (_, n) => `${hand}-${n}`));
  }
  assert.deepEqual(s.people.count(), { paired: 6, sealed: 0 });
  // 여러 사람이 동시에 처음 와도 서로의 짝을 덮지 않는다
  await Promise.all(Array.from({ length: 30 }, (_, i) => add(s.port, `new${i}`, `n${i}/2026-12.jsonl`)));
  assert.equal(s.people.count().paired, 36);
});

flask('연결을 잡고만 있는 PC가 150대여도 다음 사람이 기다리지 않는다', async (t) => {
  const s = await open(t, PROXY, { workers: 1 });
  const port = await s.workers[0].port; // 앞에 둔 프록시를 거치지 않고 서버에 바로 잇는다
  const idle = await Promise.all(Array.from({ length: 150 }, () => new Promise((resolve, reject) => { const c = net.connect(port, '127.0.0.1', () => resolve(c)); c.on('error', reject); })));
  try {
    const began = Date.now();
    assert.equal((await add(port, 'ja', A)).status, 200);
    assert.ok(Date.now() - began < 10000, `${Date.now() - began}ms`);
  } finally { for (const c of idle) c.destroy(); }
});

flask('한 워커에서 적은 기록이 다른 워커의 목록에 바로 보인다', async (t) => {
  const s = await open(t, PROXY, { workers: 2 });
  const ports = await Promise.all(s.workers.map((w) => w.port));
  for (let n = 0; n < 6; n += 1) {
    const r = await add(ports[n % 2], 'ja', A, SIZE * n);
    for (const port of ports) assert.deepEqual((await ask(port, 'ja', 'GET /segments')).items, [{ name: A, size: r.size, tag: r.tag }]);
  }
  const r = await ask(ports[0], 'ja', 'GET /segments');
  assert.equal((await ask(ports[0], 'ja', 'POST /segment/replace', { name: A, tag: r.items[0].tag, text: LINE })).size, SIZE);
  assert.equal((await ask(ports[1], 'ja', 'GET /segments')).items[0].size, SIZE);
  assert.deepEqual((await ask(ports[1], 'ja', 'GET /segments?from=2027-01')).items, []);
});

flask('공유 스토리지가 떨어지면 빈 폴더에 새로 쌓지 않고 멈추며, 다시 붙으면 이어진다', async (t) => {
  const s = await open(t);
  await add(s.port, 'ja', A);
  await new Promise((r) => { setTimeout(r, 200); });
  fs.renameSync(s.data, `${s.data}.away`);
  fs.mkdirSync(s.data); // 마운트가 풀리면 빈 폴더만 남는다
  assert.equal((await add(s.port, 'ja', A, SIZE)).status, 503);
  assert.equal((await ask(s.port, 'ja', 'GET /segments')).status, 503);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/health`)).status, 503);
  assert.deepEqual(fs.readdirSync(s.data), [], '빈 폴더에 아무것도 만들지 않는다');
  assert.match(failing(s.file, 'start').said, /공유 스토리지를 확인/);
  fs.rmdirSync(s.data);
  fs.renameSync(`${s.data}.away`, s.data);
  assert.equal((await add(s.port, 'ja', A, SIZE)).size, SIZE * 2);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/health`)).status, 200);
});

flask('다른 서버가 같은 저장 폴더를 쓰면 적지 않고 까닭을 말한다. 오래 쉰 서버의 자리는 이어받는다', async (t) => {
  const s = await open(t, PROXY, { workers: 1 });
  await add(s.port, 'ja', A);
  const other = path.join(s.dir, 'other.json'); // 잠금 폴더가 다르면 다른 서버로 본다
  fs.writeFileSync(other, JSON.stringify({ port: 0, dataDir: 'data', lockDir: 'lock2', ...PROXY }));
  assert.match(failing(other, 'start').said, /다른 서버\(.+\)가 이 저장 폴더를 쓰고 있어요/);
  assert.match(failing(other, 'pair', 'u1', 'ja').said, /한 대만 켜야 함/);
  assert.match(failing(other, 'status').said, /다른 서버/);
  const lease = path.join(s.data, 'lease.json');
  const mine = JSON.parse(fs.readFileSync(lease, 'utf8'));
  fs.writeFileSync(lease, JSON.stringify({ ...mine, at: mine.at - 60 }));
  const w = worker(other);
  s.onStop(w.stop);
  const port = await w.port;
  assert.equal((await add(port, 'ja', A, SIZE)).size, SIZE * 2);
  await new Promise((r) => { setTimeout(r, 10500); }); // 앞 서버가 자기 자리인지 다시 볼 때까지
  assert.equal((await add(s.port, 'ja', A, SIZE * 2)).status, 503);
  assert.equal((await ask(s.port, 'ja', 'GET /segments')).items[0].size, SIZE * 2, '보는 것은 된다');
});

const COMPANY = `
import sys
sys.path.insert(0, sys.argv[1])
from flask import Flask, session, request
from werkzeug.middleware.proxy_fix import ProxyFix
from cemong_store import create_blueprint
import waitress
app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = int(sys.argv[4])
if sys.argv[3] == 'app':
    bp = create_blueprint({'dataDir': sys.argv[2], 'lockDir': sys.argv[2] + '.lock', 'auth': {'type': 'app'}}, login=lambda: request.cookies.get('who'))
else:
    bp = create_blueprint({'dataDir': sys.argv[2], 'lockDir': sys.argv[2] + '.lock', 'auth': {'type': 'proxy', 'from': ['192.0.2.1']}})
    app.wsgi_app = ProxyFix(app.wsgi_app)
app.register_blueprint(bp, url_prefix='/tools/cemong')
@app.route('/')
def home():
    return 'company'
s = waitress.create_server(app, host='127.0.0.1', port=0)
print('http://127.0.0.1:' + str(s.effective_port) + '/', flush=True)
s.run()
`;
async function company(t, auth, limit = 64 * 1024 * 1024) {
  const { dir, onStop } = scene(t);
  const [script, data] = [path.join(dir, 'company.py'), path.join(dir, 'data')];
  fs.writeFileSync(script, COMPANY);
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ dataDir: 'data', lockDir: 'data.lock', auth: { type: 'app' } }));
  python(path.join(dir, 'config.json'), 'init');
  const w = worker('', [script, HOME, data, auth, String(limit)]);
  onStop(w.stop);
  return w.port;
}
flask('임시 폴더가 청소되어도 나중에 뜬 워커가 형제를 남의 서버로 여기지 않는다', (t) => {
  const { dir } = scene(t);
  const r = spawnSync(PYTHON, ['-c', `
import os, shutil, sys, time
sys.path.insert(0, sys.argv[1])
from cemong_store.disk import Lease, Locks
data, folder = os.path.join(sys.argv[2], 'data'), os.path.join(sys.argv[2], 'lock')
os.mkdir(data)
a = Locks(folder)
Lease(data, a).take()
os.unlink(os.path.join(folder, 'id'))
a.keep()
b = Locks(folder)
assert a.id == b.id
Lease(data, b).take()
shutil.rmtree(folder, ignore_errors=True)
with b.hold('info'):
    pass
c = Locks(os.path.join(sys.argv[2], 'other'))  # 잠금 폴더가 다르면 서로를 모른다. 무엇을 고칠지 말한다
try:
    Lease(data, c).take()
except Exception as e:
    print('lockDir' in e.message)
`, HOME, dir], { env: ENV, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'True', r.stderr);
});

flask('짝은 지은 사람의 것만 풀고, 자리를 빼앗긴 서버는 적지 않으며, 다 못 지운 저장 폴더에는 표시가 남는다', (t) => {
  const { dir } = scene(t);
  const r = spawnSync(PYTHON, ['-c', `
import os, sys
sys.path.insert(0, sys.argv[1])
from cemong_store import move
from cemong_store.disk import HALFWAY, Fault, Locks
from cemong_store.people import People
from cemong_store.store import Store
data = os.path.join(sys.argv[2], 'data')
os.makedirs(os.path.join(data, 'log'))
locks = Locks(os.path.join(sys.argv[2], 'lock'))
store = Store(data, locks)
people = People(data, [], store, locks)
people.init()
ja, na = people.mark('ja'), people.mark('na')
people.may_write(ja, 'u1')
people.pair('u1', 'na')
people.undo('u1', ja)
print(people.owner_of('u1') == na)
people.undo('u1', na)
print(people.owner_of('u1') is None)
store.append('u1/2026-12.jsonl', 0, '1\\n')
def lost():
    raise Fault(503, 'x')
store.guard = lost
for run in (lambda: store.append('u1/2026-12.jsonl', 2, '2\\n'), lambda: store.append('u2/2026-12.jsonl', 0, '2\\n'), lambda: store.replace('u1/2026-12.jsonl', store.list()['items'][0]['tag'], '3\\n')):
    try:
        run()
        print('적었음')
    except Fault:
        pass
store.guard = lambda: None
print(store.read('u1/2026-12.jsonl', 0, 100)['text'] == '1\\n', [x['name'] for x in store.list()['items']] == ['u1/2026-12.jsonl'])
os.makedirs(os.path.join(data, 'issues', 'u1'))
open(os.path.join(data, HALFWAY), 'w').close()
def stuck(folder):
    raise PermissionError(1, 'x')
real, move.shutil.rmtree = move.shutil.rmtree, stuck
try:
    move._wipe(store)
    print('다 지웠다고 함')
except OSError:
    pass
print(os.path.exists(os.path.join(data, HALFWAY)))
move.shutil.rmtree = real
move._wipe(store)
print(os.path.exists(os.path.join(data, HALFWAY)), os.path.exists(os.path.join(data, 'issues')))
`, HOME, dir], { env: ENV, encoding: 'utf8' });
  assert.equal(r.stdout.trim().split(/\r?\n/).join(), 'True,True,True True,True,False False', r.stderr);
});

flask('사내 Flask 앱에 끼우면 그 앱의 로그인으로 쓰고, 앱의 다른 화면은 그대로다', async (t) => {
  const port = await company(t, 'app');
  const url = `http://127.0.0.1:${port}/tools/cemong`;
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'company');
  assert.equal((await fetch(`${url}/segments`)).status, 401);
  assert.equal((await fetch(`${url}/health`)).status, 200);
  const put = (who, name, type = 'application/json') => fetch(`${url}/segment/append`, { method: 'POST', headers: { cookie: `who=${who}`, 'content-type': type }, body: JSON.stringify({ name, at: 0, text: LINE }) }).then((r) => r.status);
  assert.equal(await put('ja', A, 'text/plain'), 415, '다른 웹 페이지가 로그인을 빌려 보낸 것은 받지 않는다');
  assert.equal(await put('ja', A), 200);
  assert.equal(await put('na', A), 403);
});
flask('회사 앱이 프록시를 믿게 해 두었어도, 요청이 적어 보낸 주소로 프록시인 척할 수 없다', async (t) => {
  const port = await company(t, 'proxy', 1000);
  const r = await fetch(`http://127.0.0.1:${port}/tools/cemong/segments`, { headers: { 'x-forwarded-for': '192.0.2.1', 'x-remote-user': 'boss' } });
  assert.equal(r.status, 403);
});
flask('회사 앱의 요청 크기 제한이 작으면 끊지 않고 413으로 알린다', async (t) => {
  const port = await company(t, 'app', 1000);
  const r = await fetch(`http://127.0.0.1:${port}/tools/cemong/segment/append`, { method: 'POST', headers: { cookie: 'who=ja', 'content-type': 'application/json' }, body: JSON.stringify({ name: A, at: 0, text: 'x'.repeat(5000) }) });
  assert.equal(r.status, 413);
});

flask('명령: 준비, 시험, 옮겨 담기, 짝짓기, 잠그기', async (t) => {
  const at = scene(t);
  const { dir } = at;
  const file = path.join(dir, 'config.json');
  const first = failing(file, 'init');
  assert.deepEqual([first.code, /설정 파일을 만들었어요/.test(first.said)], [1, true]);
  assert.match(failing(file, 'init').said, /dataDir에 저장할 폴더를 적어요/);
  fs.writeFileSync(file, JSON.stringify({ dataDir: 'data', lockDir: 'lock', ...PROXY }));
  assert.match(failing(file, 'init').said, /저장 폴더가 없어요/, '없는 폴더를 만들지 않는다. 공유 스토리지가 안 붙은 것일 수 있다');
  fs.mkdirSync(path.join(dir, 'data'));
  assert.match(failing(file, 'status').said, /이어져 있지 않음/);
  python(file, 'init');
  const checked = failing(file, 'check');
  assert.deepEqual([checked.code, /막힘/.test(checked.said)], [0, false], checked.said);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'data')).sort(), ['cemong-store.json', 'log', 'people.json'], '시험 흔적이 남지 않는다');

  const share = path.join(dir, 'share');
  fs.mkdirSync(share);
  await createFolderStorage({ dir: share }).append('uJa/2026-12.jsonl', Buffer.from(LINE), 0);
  fs.writeFileSync(path.join(share, 'ledger', 'ledger.json'), '{"schema":1,"managers":["uJa"]}');
  const team = createTeamStore({ dir: share, author: { id: 'uGone', name: '떠난 이' } });
  assert.equal((await team.share({ title: '옛 이슈', summary: '글', severity: 'mid', status: 'open' })).ok, true);
  const k = createKnowledge({ dir: share, author: { id: 'uJa', name: '연습 담당' } });
  assert.equal((await k.share(k.prepare({ title: '옛 지식', body: '글' }))).ok, true);
  assert.match(python(file, 'import', share), /기록 파일 1개, 팀 설정, 이슈와 팀 지식 2개[\s\S]*pair uJa 로그인/);
  assert.match(failing(file, 'import', share).said, /이미 기록이 있어요/);
  python(file, 'pair', 'uJa', 'TEST\\ja');
  assert.match(python(file, 'who', 'test\\JA'), /uJa/);
  assert.match(python(file, 'seal'), /1개를 잠갔어요/);
  const s = await open(t, PROXY, {}, at);
  assert.equal((await add(s.port, 'test\\ja', 'uJa/2026-12.jsonl', SIZE)).status, 200);
  const board = (login, body) => ask(s.port, login, 'POST /board', { shelf: 'issues', name: '', text: '', ...body });
  const { items } = await board('na', { do: 'list' });
  assert.equal(items.length, 1);
  assert.equal((await board('na', { do: 'drop', name: items[0][0] })).status, 403, '떠난 사람의 이슈를 남이 거두지 못한다');
  assert.equal((await board('na', { do: 'put', name: `u9/${randomUUID()}`, text: '{}' })).status, 200);
});

flask('상한 사본은 하나도 옮기지 않고, 옮기다 멈춘 저장 폴더로는 받지 않는다', async (t) => {
  const s = await open(t, PROXY, { workers: 1 });
  const share = path.join(s.dir, 'share');
  fs.mkdirSync(path.join(share, 'ledger', 'log', 'u1'), { recursive: true });
  fs.writeFileSync(path.join(share, 'ledger', 'log', 'u1', '2026-12.jsonl'), Buffer.from([0x7b, 0xff, 0x0a]));
  assert.match(failing(s.file, 'import', share).said, /상한 파일이 있어 아무것도 옮기지 않았어요/);
  assert.deepEqual((await ask(s.port, 'ja', 'GET /segments')).items, []);
  fs.writeFileSync(path.join(s.data, 'import-unfinished'), '');
  assert.equal((await add(s.port, 'ja', A)).status, 503);
  fs.writeFileSync(path.join(share, 'ledger', 'log', 'u1', '2026-12.jsonl'), LINE);
  assert.match(python(s.file, 'import', share), /기록 파일 1개/);
  assert.equal((await add(s.port, 'ja', 'u1/2026-12.jsonl', SIZE)).status, 200);
});

flask('위험하거나 잘못 적은 설정이면 켜지 않고, 반쪽 글자와 겹친 헤더도 Node판처럼 다룬다', async (t) => {
  const { dir } = scene(t);
  const why = (raw) => { fs.writeFileSync(path.join(dir, 'c.json'), JSON.stringify({ dataDir: 'data', ...raw })); return failing(path.join(dir, 'c.json'), 'start').said; };
  assert.match(why({ host: '0.0.0.0' }), /암호화하지 않고/);
  assert.match(why({ host: '0.0.0.0', plainHttp: true, auth: { type: 'proxy' } }), /auth\.from에 프록시의 IP/);
  assert.match(why({ host: '0.0.0.0', plainHttp: true, auth: { type: 'none' } }), /로그인 없이/);
  assert.match(why({ auth: { type: 'app' } }), /끼울 때만/);
  assert.match(why({ prot: 1, auth: { type: 'token', form: 1 } }), /prot, auth\.form/);
  const s = await open(t, { auth: { type: 'none' } }, { workers: 1 });
  const r = await fetch(`http://127.0.0.1:${s.port}/api/v1/segment/append`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: `{"name":"${A}","at":0,"text":"\\ud800가\\n"}` });
  assert.equal((await r.json()).size, Buffer.byteLength('\ufffd가\n'));
  assert.equal((await ask(s.port, '', `GET /segment?name=${encodeURIComponent(A)}`)).text, '\ufffd가\n');
  const c = await open(t, { auth: { type: 'none' } }, { workers: 1 });
  assert.equal((await checkStorage(() => client(`http://127.0.0.1:${c.port}`, {}))).ok, true);
});
