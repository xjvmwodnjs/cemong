'use strict';
// 켜 두고 쓰는 도우미 프로세스. 한 줄 보내고 한 줄 받는다. 맡은 창을 돕는 것(helper.ps1의 task)과 창을 읽고 한 동작씩 하는 것(stay)이 같이 쓴다.
const path = require('node:path');
const { spawn: spawnProcess } = require('node:child_process');
const GONE = 'Windows 도우미가 멈췄어. 다시 맡겨 줘.';
const LATE = '이 창이 응답하지 않아서 멈췄어.';

function createTaskHelper({ spawn = spawnProcess, script = path.join(__dirname, 'helper.ps1'), type = 'task' } = {}) {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // task의 -Mta: 기본값(STA)이면 뒤에서 시킨 누르기가 앞의 기다림이 끝날 때까지 실행되지 않는다.
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', ...(type === 'task' ? ['-Mta'] : []), '-File', script], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let waiting = null; // 한 번에 하나만 묻는다
  let buffer = '';
  let dead = false;
  let started = false;
  let asked = 0; // 기다리는 것까지 더한 수
  let turn = Promise.resolve();

  function close() {
    if (!dead) { dead = true; child.kill(); }
    waiting?.reject(new Error(GONE));
  }
  child.on('error', close);
  child.on('close', close);
  child.stdin.on('error', close);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    if (buffer.length > 8e6) return close();
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      try { waiting?.resolve(JSON.parse(line)); } catch { close(); }
    }
  });
  function once(message, timeout, signal) {
    if (dead || signal?.aborted) return Promise.reject(new Error(GONE));
    return new Promise((resolve, reject) => {
      // 응답하지 않는 프로그램에 붙잡히면 도우미째 끝낸다. 늦게 온 답을 다음 답으로 착각하지 않게.
      const timer = setTimeout(() => { reject(new Error(LATE)); close(); }, timeout);
      const done = (fn) => (value) => { clearTimeout(timer); signal?.removeEventListener('abort', close); waiting = null; fn(value); };
      signal?.addEventListener('abort', close, { once: true }); // 멈추면 하던 명령째 끊는다
      waiting = { resolve: done(resolve), reject: done(reject) };
      child.stdin.write(`${JSON.stringify(message)}\n`, 'utf8');
    });
  }
  const ask = (message, timeout = 8000, signal) => { asked += 1; const mine = turn.then(() => once(message, timeout, signal)).finally(() => { asked -= 1; }); turn = mine.catch(() => {}); return mine; };
  const ready = ask({ type }, 20000).then((r) => { if (r?.ok === false) { close(); throw new Error(GONE); } started = true; }); // 준비하다 실패하면 켜지지 않은 것이다
  ready.catch(() => {});
  return { ready, ask: async (message, timeout, signal) => { await ready; return ask(message, timeout, signal); }, close, alive: () => !dead, started: () => started, busy: () => started && asked > 0 };
}
module.exports = { createTaskHelper, LATE };
