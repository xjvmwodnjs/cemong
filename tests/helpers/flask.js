'use strict';
// Flask판 서버(server-flask/)를 시험에 쓴다. 파이썬과 Flask가 있는 곳에서만 돌아서, 환경 변수로 파이썬을 알려 줄 때만 켠다:
//   CEMONG_FLASK_PYTHON=파이썬 경로   CEMONG_SERVER=flask 이면 helpers/server.js의 server()가 Node판 대신 이것을 켠다.
// 워커 두 개를 따로 켜고 요청을 번갈아 보낸다. 사내에서 gunicorn 같은 것으로 여러 프로세스를 켤 때와 같은 모양이다.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createHmac } = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const PYTHON = process.env.CEMONG_FLASK_PYTHON || '';
const HOME = path.join(__dirname, '../../server-flask');
const ENV = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' };

function python(file, ...args) { return execFileSync(PYTHON, [path.join(HOME, 'serve.py'), `--config=${file}`, ...args], { env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }

function worker(file, script = [path.join(HOME, 'serve.py'), `--config=${file}`, 'start']) {
  const child = spawn(PYTHON, script, { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  const ended = new Promise((resolve) => { child.once('exit', resolve); });
  const port = new Promise((resolve, reject) => {
    const hear = (part) => { said += part; const m = /https?:\/\/[^:]+:(\d+)\//.exec(said); if (m) resolve(Number(m[1])); };
    child.stdout.on('data', hear); child.stderr.on('data', hear);
    ended.then(() => reject(new Error(said || '켜지지 않음')));
  });
  // Windows의 가상 환경 python.exe는 진짜 파이썬을 따로 띄우고 기다리기만 한다. 앞의 것만 끄면 서버가 남는다
  const kill = () => { if (process.platform === 'win32' && child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill(); };
  return { child, port, said: () => said, stop: async () => { kill(); await ended; } };
}

// 요청을 워커에 번갈아 넘긴다
function front(ports) {
  let turn = 0;
  const agent = new http.Agent({ keepAlive: true });
  const server = http.createServer((req, res) => {
    const to = http.request({ host: '127.0.0.1', port: ports[turn = (turn + 1) % ports.length], method: req.method, path: req.url, headers: req.headers, agent }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    to.on('error', () => res.destroy());
    req.pipe(to);
  });
  return new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); agent.destroy(); }) })); });
}

async function startFlask(raw, dir, { workers = 2 } = {}) {
  const data = path.join(dir, 'data');
  const file = path.join(dir, 'config.json');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ port: 0, dataDir: 'data', lockDir: 'lock', ...raw }));
  python(file, 'init');
  const all = Array.from({ length: workers }, () => worker(file));
  let door;
  try { door = await front(await Promise.all(all.map((w) => w.port))); } catch (e) { await Promise.all(all.map((w) => w.stop())); throw e; }
  const people = () => JSON.parse(fs.readFileSync(path.join(data, 'people.json'), 'utf8'));
  return {
    flask: true, port: door.port, file, workers: all,
    close: async () => { await door.close(); await Promise.all(all.map((w) => w.stop())); },
    people: {
      count: () => { const ids = Object.values(people().ids); const sealed = ids.filter((w) => w === 'sealed').length; return { paired: ids.length - sealed, sealed }; },
      mark: (login) => createHmac('sha256', people().key).update(login.trim().toLowerCase()).digest('hex').slice(0, 32),
      seal: async () => Number(/(\d+)개/.exec(python(file, 'seal'))?.[1] || 0)
    },
    tokens: {
      add: (label) => { const [, id, token] = /^(\S+) {2}.*\s+(cml_\S+)/.exec(python(file, 'token', 'add', label)); return { id, token }; },
      drop: (id) => /없앴어요/.test(python(file, 'token', 'drop', id))
    }
  };
}
// 임시 폴더 하나와, 거기서 켠 것들. 켠 것을 모두 끈 다음에 폴더를 지운다
function scene(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-flask-'));
  const stops = [];
  t.after(async () => { for (const stop of stops) await stop(); await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { dir, onStop: (stop) => stops.push(stop) };
}
module.exports = { scene, PYTHON, HOME, ENV, python, worker, startFlask };
