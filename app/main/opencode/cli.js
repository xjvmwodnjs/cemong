'use strict';
// 명령줄 방식(opencode run --format json). 1.x와 2.x 모두 된다. 답은 문단 단위로 온다.
const { spawn: nodeSpawn } = require('node:child_process');
const { killTree } = require('./process');
const { exec } = require('./locate');
const { toError, EngineError } = require('./errors');

// JSON 한 줄을 공통 사건으로 바꾼다. 모르는 줄은 버린다.
function parseLine(line) {
  let j;
  try { j = JSON.parse(line); } catch { return null; }
  const base = { sessionId: j.sessionID || j.part?.sessionID };
  if (j.type === 'step_start') return { ...base, type: 'step' };
  if (j.type === 'reasoning') return { ...base, type: 'reasoning' };
  if (j.type === 'text' && typeof j.part?.text === 'string') return { ...base, type: 'text', text: j.part.text };
  if (j.type === 'step_finish') return { ...base, type: 'step_end', finish: j.part?.reason };
  if (j.type === 'retry') return { ...base, type: 'retry', attempt: j.attempt || j.part?.attempt || 1, raw: j };
  if (j.type === 'error') return { ...base, type: 'error', raw: j.error || j };
  return { ...base, type: 'other' };
}

// 받은 오류로 먼저 판단하고, 그걸로 모르겠을 때만 기록을 본다.
function explain(failed, log) {
  const e = toError(failed || '');
  return e.kind === 'other' ? toError(log) : e;
}

function createCliTransport({ exe, env, cwd, major, model, spawn = nodeSpawn, kill = killTree }) {
  const v2 = major >= 2; // 2.x는 켜져 있는 공용 서비스에 붙으려 하므로 따로 돌린다
  const live = new Set();

  function prompt({ sessionId, agent, text, signal, onEvent }) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      // 1.x는 진짜 원인을 기록에만 남긴다. 오류 기록만 받아 어떤 안내를 할지 고르는 데 쓴다.
      const args = ['run', ...(v2 ? ['--standalone', '--archived'] : ['--print-logs', '--log-level', 'ERROR']), '--format', 'json', '--agent', agent, '--model', model, ...(sessionId ? ['--session', sessionId] : ['--title', 'CE몽'])];
      let child;
      try { child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch { return reject(new EngineError('OpenCode를 실행하지 못했어. 설치를 확인해 줘.', 'missing')); }
      live.add(child);
      let id = sessionId;
      let buffer = '';
      let log = '';
      let errors = '';
      let retries = 1;
      let last = '';
      let step = '';
      let failed = null;
      let finish = null;
      const onAbort = () => { kill(child); done(signal.reason); };
      let settled = false;
      function done(error) {
        if (settled) return;
        settled = true;
        live.delete(child);
        signal?.removeEventListener('abort', onAbort);
        if (error) { error.sessionId = id; reject(error); } else resolve({ sessionId: id, text: step || last, finish });
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      const take = (line) => {
        const e = line.trim() && parseLine(line);
        if (!e) return;
        if (e.sessionId) id = e.sessionId;
        if (e.type === 'step') { last = step || last; step = ''; }
        if (e.type === 'text') { step += (step ? '\n\n' : '') + e.text; onEvent({ type: 'delta', text: `${e.text}\n\n` }); return; }
        if (e.type === 'step_end') finish = e.finish;
        if (e.type === 'error') failed = e.raw;
        onEvent(e);
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => { buffer += d; let i; while ((i = buffer.indexOf('\n')) >= 0) { take(buffer.slice(0, i)); buffer = buffer.slice(i + 1); } });
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (d) => {
        log = (log + d).slice(-8000);
        errors += d;
        let i;
        while ((i = errors.indexOf('\n')) >= 0) {
          // 1.x는 다시 부르는 것을 사건으로 알려주지 않고 기록만 남긴다. 한도에 걸린 채 계속 부르지 않게 여기서 알린다.
          if (!v2 && errors.slice(0, i).includes('message="stream error"')) onEvent({ type: 'retry', sessionId: id, attempt: retries += 1, raw: errors.slice(0, i) });
          errors = errors.slice(i + 1);
        }
      });
      child.on('error', () => done(new EngineError('OpenCode를 실행하지 못했어. 설치를 확인해 줘.', 'missing')));
      child.on('close', (code) => {
        take(buffer);
        if (failed || (code !== 0 && !step)) return done(explain(failed, log));
        // 마지막 사건이 빠진 채 끝나는 버전이 있다. 글이 있으면 답으로 인정하고, 없으면 실패로 본다.
        done(step || last ? null : explain(null, log));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(text, 'utf8');
    });
  }

  return {
    kind: 'cli',
    async start() {},
    alive: () => true,
    prompt,
    async remove(sessionId) {
      const { code } = await exec(exe, ['session', 'delete', ...(v2 ? ['--standalone'] : []), sessionId], { env, cwd });
      if (code !== 0) throw new Error(`remove ${code}`);
    },
    async close() { for (const c of live) kill(c); }
  };
}
module.exports = { createCliTransport, parseLine };
