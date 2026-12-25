'use strict';
// 진짜 앱을 임시 폴더로 띄우고 화면이 쓰는 기능(window.cemong)을 밖에서 불러 본다. 장시간 시험과 연습 회사가 함께 쓴다.
// 실제 %APPDATA%\CEmong은 절대 건드리지 않는다.
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const ROOT = path.join(__dirname, '..');

function findElectron(root = ROOT) {
  return [
    path.join(root, 'runtime', 'electron.exe'),
    path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
  ].find((p) => fs.existsSync(p));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function fetchJson(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('CDP HTTP timeout')));
    req.on('error', reject);
  });
}

// Node 내장 WebSocket으로 대상 Electron 창의 window.cemong API를 실행한다.
function cdpEval(wsUrl, expression, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* 무시 */ }
      if (err) reject(err); else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error('CDP evaluate timeout')), timeoutMs);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true }
      }));
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id !== 1) return;
      if (msg.error) return finish(new Error(msg.error.message || 'CDP error'));
      if (msg.result?.exceptionDetails) {
        return finish(new Error(msg.result.exceptionDetails.text || 'Renderer exception'));
      }
      finish(null, msg.result?.result?.value);
    });
    ws.addEventListener('error', () => finish(new Error('CDP socket error')));
    ws.addEventListener('close', () => finish(new Error('CDP socket closed before reply')));
  });
}

async function waitForTarget(cdpPort, matchFn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${cdpPort}/json`);
      const found = Array.isArray(list) && list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && matchFn(t));
      if (found) return found;
    } catch { /* 앱 기동 대기 */ }
    await delay(250);
  }
  throw new Error('대상 창을 찾지 못했어.');
}

async function waitForWindowClosed(cdpPort, matchFn, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${cdpPort}/json`);
      if (Array.isArray(list) && !list.some((t) => t.type === 'page' && matchFn(t))) return true;
    } catch { return true; }
    await delay(200);
  }
  return false;
}

// Windows에서 Electron의 app.getPath('appData')는 APPDATA 환경 변수를 무시한다. 그래서 임시 시작 파일에서 app.setPath를 먼저 부른다.
// 시작 파일이 있는 폴더(dir)의 policy.json과 connections.json을 앱이 팀 설정으로 읽는다. before에는 앱보다 먼저 할 일을 적는다.
function launchApp({ dir, appData, localAppData, cdpPort, before = [], args = [], more = {}, exe = findElectron() }) {
  const boot = path.join(dir, 'boot.js');
  fs.writeFileSync(boot, [
    "'use strict';",
    "const { app, shell } = require('electron');",
    `app.setPath('appData', ${JSON.stringify(appData)});`,
    "process.on('message', (msg) => { if (msg === 'quit') app.quit(); });",
    ...before,
    `require(${JSON.stringify(path.join(ROOT, 'app', 'main', 'main.js'))});`
  ].join('\n') + '\n', 'utf8');
  const env = { ...process.env, ...more, APPDATA: appData, LOCALAPPDATA: localAppData };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, [boot, ...(cdpPort ? [`--remote-debugging-port=${cdpPort}`, '--remote-debugging-address=127.0.0.1'] : []), ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let tail = '';
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (c) => { said = (said + c).slice(-20000); });
  child.stderr.on('data', (c) => { tail = (tail + c).slice(-1000); });
  return { child, errors: () => tail, output: () => said };
}

// 먼저 정상 종료(app.quit)를 보내 before-quit 정리 경로가 모두 실행되게 한다.
async function quitApp(child) {
  const gone = async (ms) => { const until = Date.now() + ms; while (child.exitCode === null && child.signalCode === null && Date.now() < until) await delay(200); return child.exitCode !== null || child.signalCode !== null; };
  try { if (child.connected) child.send('quit'); } catch { /* 이미 끝난 앱 */ }
  if (await gone(6000)) return;
  try { child.kill(); } catch { /* 이미 끝난 앱 */ }
  await gone(3000);
}

module.exports = { ROOT, findElectron, getFreePort, cdpEval, waitForTarget, waitForWindowClosed, launchApp, quitApp, delay };
