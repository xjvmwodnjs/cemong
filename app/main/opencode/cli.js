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

function createCliTransport({ exe, env, cwd, major, model, spawn = nodeSpawn, kill = killTree }) {
  const v2 = major >= 2; // 2.x는 켜져 있는 공용 서비스에 붙으려 하므로 따로 돌린다
  const live = new Set();

  function prompt({ sessionId, agent, text, signal, onEvent }) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const args = ['run', ...(v2 ? ['--standalone', '--archived'] : []), '--format', 'json', '--agent', agent, '--model', model, ...(sessionId ? ['--session', sessionId] : ['--title', 'CE몽'])];
      let child;
      try { child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return reject(new EngineError('OpenCode를 실행하지 못했어. 설치를 확인해 줘.', 'missing')); }
      live.add(child);
      let id = sessionId;
      let buffer = '';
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
      child.on('error', () => done(new EngineError('OpenCode를 실행하지 못했어. 설치를 확인해 줘.', 'missing')));
      child.on('close', (code) => {
        take(buffer);
        if (failed || (code !== 0 && !step)) return done(toError(failed || ''));
        // 마지막 사건이 빠진 채 끝나는 버전이 있다. 글이 있으면 답으로 인정하고, 없으면 실패로 본다.
        done(step || last ? null : toError(''));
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
    async remove(sessionId) { await exec(exe, ['session', 'delete', ...(v2 ? ['--standalone'] : []), sessionId], { env, cwd }); },
    async close() { for (const c of live) kill(c); }
  };
}
module.exports = { createCliTransport, parseLine };
