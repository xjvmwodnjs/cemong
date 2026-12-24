'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { validCommand } = require('./schema');
const { chunks, ConnectionError, LIMIT } = require('./httpApi');
const { reapOrphans } = require('./orphans');

const disconnected = () => new ConnectionError('MCP 연결이 끊겼어. 잠시 뒤에 다시 해줘.', undefined, true);
const invalid = () => new ConnectionError('MCP 응답 형식을 확인해 줘.', undefined, true);
const uncertainWrite = () => new ConnectionError('실행됐는지 확인이 안 돼. 그쪽 화면에서 먼저 확인해 줘.');
const decode = (text) => { try { return JSON.parse(text); } catch { throw invalid(); } };

// 취소 신호가 오면 타이머를 남기지 않고 바로 깨어난다.
function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// SSE는 줄과 이벤트 경계가 조각 경계와 다르므로 각각 크기 한도를 두고 모은다.
async function readSse(response, onEvent, { onId, limit = LIMIT } = {}) {
  if (!/^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) {
    response.body?.cancel().catch(() => {});
    throw invalid();
  }
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let type = 'message';
  let data = [];
  let eventBytes = 0;
  let lastId = '';
  let sawId = false;

  // 장시간 유지되는 GET 스트림은 전체 누적 바이트 대신 줄·이벤트 단위로 제한한다.
  for await (const chunk of chunks(response, Infinity)) {
    if (chunk.byteLength > limit && !chunk.includes(10) && !chunk.includes(13)) throw invalid();
    buffer += decoder.write(chunk);
    let end;
    while ((end = buffer.search(/[\r\n]/)) >= 0) {
      if (buffer[end] === '\r' && end === buffer.length - 1) break;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + (buffer.slice(end, end + 2) === '\r\n' ? 2 : 1));
      if (Buffer.byteLength(line) > limit) throw invalid();
      if (!line) {
        const eventType = type;
        const payload = data.join('\n');
        const hadId = sawId;
        type = 'message';
        data = [];
        eventBytes = 0;
        sawId = false;
        if (hadId) onId?.(lastId);
        if (payload && onEvent(eventType, payload, lastId)) return;
        continue;
      }
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        type = line.slice(6).trim();
        eventBytes += Buffer.byteLength(line);
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
        eventBytes += Buffer.byteLength(line);
      } else if (line.startsWith('id:')) {
        const value = line.slice(3).replace(/^ /, '');
        if (!value.includes('\0')) { lastId = value; sawId = true; }
        eventBytes += Buffer.byteLength(line);
      }
      if (eventBytes > limit) throw invalid();
    }
    if (Buffer.byteLength(buffer) > limit) throw invalid();
  }
  buffer += decoder.end();
  if (Buffer.byteLength(buffer) > limit) throw invalid();
}

function lookupSecret(secretValues, name) {
  if (secretValues instanceof Map) return secretValues.get(name) || '';
  if (secretValues && typeof secretValues === 'object') return secretValues[name] || '';
  return typeof secretValues === 'string' ? secretValues : '';
}

function setEnv(env, key, value) {
  for (const k of Object.keys(env)) if (k.toUpperCase() === key.toUpperCase()) delete env[k];
  Object.defineProperty(env, key, { value, enumerable: true, configurable: true });
}

function environment(entry, secretValues) {
  // 앱의 다른 키나 OpenCode 환경이 자식 프로그램으로 가지 않게 한다. (ELECTRON_RUN_AS_NODE는 키트의 test.cmd에서만 있다)
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(PATH|SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|HOME|LANG|APPDATA|LOCALAPPDATA|ELECTRON_RUN_AS_NODE)$/i.test(k)));
  for (const [key, value] of Object.entries(entry.env || {})) setEnv(env, key, value);
  const specs = Array.isArray(entry.secretSpecs)
    ? entry.secretSpecs.filter((s) => s.kind === 'env')
    : (entry.envKeys || []).map((name) => ({ name, env: name }));
  for (const spec of specs) {
    const value = lookupSecret(secretValues, spec.name);
    if (!value) throw new ConnectionError('설정에서 이 연결의 키를 넣어줘.');
    setEnv(env, spec.env, value);
  }
  return env;
}

// 정상 종료 경로에서는 부모가 살아 있을 때 taskkill /T로 자식·손자 트리 전체를 먼저 끝낸다.
// 부모가 먼저 비정상 종료하면 orphans.js가 남은 자식을 찾아 끝낸다.
// 한계: 자식까지 이미 죽고 손자만 남았거나 CE몽 자체가 강제로 꺼진 때는 찾지 못한다(대개 stdin이 닫히면 스스로 끝난다).
const dying = new Set();
// 끝내라고 한 프로그램이 모두 사라질 때까지 기다린다. 앱을 바로 닫는 곳(연결 시험)에서 쓴다.
const allGone = async () => { while (dying.size) await Promise.all([...dying]); };
function killTree(child, after) {
  let gone;
  const wait = new Promise((r) => { gone = r; });
  dying.add(wait);
  const finish = () => { try { after?.(); } catch { /* 이미 닫힌 스트림은 무시한다. */ } dying.delete(wait); gone(); };
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) { finish(); return; }
  if (process.platform === 'win32') {
    const bin = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = spawn(bin, ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
    let done = false;
    const settle = (fallback) => {
      if (done) return;
      done = true;
      if (fallback) { try { child.kill(); } catch { /* 이미 종료됨 */ } }
      finish();
    };
    killer.on('error', () => settle(true));
    killer.on('exit', (code) => settle(code !== 0));
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill(); } catch { /* 이미 종료됨 */ } }
    finish();
  }
}

function startChild(entry, secretValues, receive, fail, { drainTimeoutMs = 15000 } = {}) {
  if (!validCommand(entry.command)) throw invalid();
  const env = environment(entry, secretValues);
  const from = Date.now();
  let closing = false;
  const child = spawn(entry.command, entry.args || [], {
    shell: false, windowsHide: true, detached: process.platform !== 'win32',
    env, stdio: ['pipe', 'pipe', 'pipe']
  });
  let buffer = Buffer.alloc(0);
  let stderr = Buffer.alloc(0);
  let dead = false;

  // 진단용 꼬리만 메모리에 두고 화면이나 로그로 보내지 않는다.
  child.stderr.on('data', (chunk) => { stderr = Buffer.concat([stderr, chunk]).subarray(-4096); });
  child.stdout.on('data', (chunk) => {
    try {
      buffer = Buffer.concat([buffer, chunk]);
      let end;
      while ((end = buffer.indexOf(10)) >= 0) {
        if (end > LIMIT) throw invalid();
        const line = buffer.subarray(0, end).toString('utf8').trim();
        buffer = buffer.subarray(end + 1);
        if (line) receive(decode(line));
      }
      if (buffer.length > LIMIT) throw invalid();
    } catch (e) { fail(e); }
  });
  child.on('error', () => { dead = true; fail(disconnected()); });
  child.on('exit', () => {
    dead = true;
    if (!closing && child.pid) {
      const left = reapOrphans({ pid: child.pid, from, to: Date.now() }).catch(() => 0).finally(() => dying.delete(left));
      dying.add(left);
    }
    fail(disconnected());
  });
  child.stdin.on('error', () => { dead = true; fail(disconnected()); });

  // stdin 버퍼가 차면 drain을 제한 시간 안에서 기다리고, 넘기면 막힌 연결을 폐기한다.
  function waitDrain(signal) {
    const timer = AbortSignal.timeout(drainTimeoutMs);
    const stop = signal ? AbortSignal.any([signal, timer]) : timer;
    if (stop.aborted) { fail(disconnected()); return Promise.reject(stop.reason); }
    return new Promise((resolve, reject) => {
      const finish = (fn, value) => {
        child.stdin.off('drain', onDrain);
        child.stdin.off('close', onClose);
        child.stdin.off('error', onClose);
        stop.removeEventListener('abort', onAbort);
        fn(value);
      };
      const onDrain = () => finish(resolve);
      const onClose = () => finish(reject, disconnected());
      const onAbort = () => {
        dead = true;
        fail(disconnected());
        finish(reject, stop.reason);
      };
      child.stdin.once('drain', onDrain);
      child.stdin.once('close', onClose);
      child.stdin.once('error', onClose);
      stop.addEventListener('abort', onAbort, { once: true });
    });
  }

  return {
    async send(line, signal) {
      if (dead || child.stdin.destroyed || !child.stdin.writable) throw disconnected();
      if (child.stdin.writableNeedDrain) await waitDrain(signal);
      if (dead || child.stdin.destroyed || !child.stdin.writable) throw disconnected();
      if (!child.stdin.write(line + '\n')) await waitDrain(signal);
    },
    close() {
      closing = true;
      if (dead && (child.exitCode !== null || child.signalCode !== null)) {
        child.stdin.destroy();
        return;
      }
      dead = true;
      stderr = Buffer.alloc(0);
      // taskkill /T가 부모를 볼 수 있게 stdin은 트리 정리 뒤에 닫는다.
      killTree(child, () => {
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
      });
    }
  };
}

module.exports = { disconnected, invalid, uncertainWrite, decode, sleep, readSse, startChild, killTree, allGone };
