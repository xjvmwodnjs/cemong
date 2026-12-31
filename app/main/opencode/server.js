'use strict';
// CE몽 전용 로컬 서버 방식(2.x). 0.3초 만에 뜨고 답이 글자 단위로 온다. 사용자가 쓰는 OpenCode 서비스와는 따로 돈다.
const crypto = require('node:crypto');
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');
const { killTree } = require('./process');
const { parseModel } = require('./settings');
const { toError, EngineError } = require('./errors');
const { orAbort } = require('./abort');

function createServerTransport({ exe, env, cwd, model, spawn = nodeSpawn, fetch = globalThis.fetch, kill = killTree, startMs = 20000 }) {
  const password = crypto.randomBytes(24).toString('hex');
  const headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`, 'content-type': 'application/json' };
  const listeners = new Map(); // sessionId → {event, fail}
  const stream = new AbortController();
  let child = null;
  let url = '';
  let ready = false;
  const settling = new Map(); // 멈춘 세션 → 정말 멈췄는지 확인하는 중인 일

  async function api(method, route, body) {
    const res = await fetch(url + route, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(60000) });
    const text = await res.text();
    if (!res.ok) throw toError(`${res.status} ${text.slice(0, 2000)}`);
    return text ? JSON.parse(text) : {};
  }

  function lost() {
    ready = false;
    for (const l of [...listeners.values()]) l.fail(new EngineError('OpenCode와 연결이 끊겼어. 다시 한번 말해줘!', 'lost'));
  }

  // 사건 통로. 첫 연결 사건이 와야 시작된 것으로 본다. 그 전에 보내면 답의 앞부분을 놓친다.
  async function listen(onConnected) {
    const res = await fetch(`${url}/api/event`, { headers, signal: stream.signal });
    if (!res.ok) throw new Error(`event ${res.status}`);
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true }).replace(/\r/g, '');
      let i;
      while ((i = buffer.indexOf('\n\n')) >= 0) {
        const data = buffer.slice(0, i).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n');
        buffer = buffer.slice(i + 2);
        let e;
        try { e = JSON.parse(data); } catch { continue; }
        if (e.type === 'server.connected') onConnected();
        listeners.get(e.data?.sessionID)?.event(e.type, e.data);
      }
    }
  }

  async function start() {
    child = spawn(exe, ['serve', '--hostname', '127.0.0.1', '--port', '0'], { cwd, env: { ...env, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const opened = child;
    url = await new Promise((resolve, reject) => {
      let out = '';
      const fail = () => { clearTimeout(timer); reject(new Error('serve failed')); };
      const timer = setTimeout(fail, startMs);
      const read = (d) => { if (out.length > 20000) return; out += d; const m = out.match(/https?:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); resolve(m[0]); } };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.once('error', fail);
      child.once('close', fail);
    }).catch((e) => { kill(opened); throw e; });
    child.on('close', lost);
    // 암호가 걸리지 않은 서버라면 다른 프로그램도 쓸 수 있으므로 쓰지 않는다.
    try {
      const open = await fetch(`${url}/api/session`, { redirect: 'error', signal: AbortSignal.timeout(startMs) });
      await open.body?.cancel();
      if (open.status !== 401) throw new Error('server without password');
    } catch (e) { await kill(opened); throw e; }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no events')), startMs);
      listen(() => { clearTimeout(timer); ready = true; resolve(); }).then(lost, (e) => { clearTimeout(timer); lost(); reject(e); });
    }).catch((e) => { kill(child); throw e; });
    warm();
  }

  // 작업 폴더를 한 번 물어보면 OpenCode가 설정을 읽고 CE몽 도구에 미리 붙어 둔다. 안 하면 첫 질문이 1.5초쯤 그 일을 기다린다.
  // 읽기만 하는 주소라 AI를 부르지 않는다. 이 주소가 없는 버전이면 그냥 넘어간다.
  function warm() {
    const here = `?${new URLSearchParams({ 'location[directory]': cwd })}`;
    fetch(`${url}/api/location` + here, { headers, redirect: 'error', signal: AbortSignal.any([stream.signal, AbortSignal.timeout(20000)]) })
      .then((res) => res.body?.cancel()).catch(() => {});
  }

  // files: 그림을 보여 줄 때만. 그때는 그림을 보는 모델(other)로 세션을 만든다.
  async function prompt({ sessionId, agent, text, files, model: other, signal, onEvent }) {
    signal?.throwIfAborted();
    const m = parseModel(other || model);
    let id = sessionId;
    if (!id) {
      const made = api('POST', '/api/session', { agent, title: 'CE몽', model: { providerID: m.providerID, id: m.modelID }, location: { directory: cwd } });
      // 만드는 사이에 멈췄다면 뒤늦게 생긴 빈 세션을 치운다.
      try { id = (await orAbort(made, signal)).data.id; } catch (e) { made.then((r) => remove(r.data.id)).catch(() => {}); throw e; }
    }
    onEvent({ type: 'session', sessionId: id });
    let step = '';
    let last = '';
    let finish = null;
    const answer = new Promise((resolve, reject) => {
      listeners.set(id, {
        fail: reject,
        event(type, d) {
          if (type === 'session.step.started') { last = step || last; step = ''; onEvent({ type: 'step' }); }
          else if (type === 'session.reasoning.started') onEvent({ type: 'reasoning' });
          else if (type === 'session.text.delta') { step += d.delta || ''; onEvent({ type: 'delta', text: d.delta || '' }); }
          else if (type === 'session.text.ended') { if (typeof d.text === 'string' && d.text.length > step.length) step = d.text; }
          else if (type === 'session.step.ended') { finish = d.finish || null; onEvent({ type: 'step_end' }); }
          else if (type === 'session.retry.scheduled') onEvent({ type: 'retry', attempt: d.attempt || 1, at: d.at, raw: d.error });
          else if (type === 'session.execution.succeeded') resolve();
          else if (type === 'session.execution.failed') reject(toError(d.error || d));
          else if (type === 'session.execution.interrupted') reject(new EngineError('중간에 멈췄어. 다시 말해줄래?', 'interrupted'));
        }
      });
    });
    let sent = null;
    // 보내기가 등록되기 전에 멈춤이 먼저 닿으면 AI가 계속 돈다. 등록이 끝난 뒤 한 번 더 멈춘다.
    const halt = () => api('POST', `/api/session/${id}/interrupt`).catch(() => {});
    const onAbort = () => {
      const work = Promise.all([halt(), Promise.resolve(sent).catch(() => {}).then(halt)]).finally(() => settling.delete(id));
      settling.set(id, work);
      listeners.get(id)?.fail(signal.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (signal?.aborted) { answer.catch(() => {}); throw signal.reason; }
      // 보내기와 답 기다리기를 함께 지켜봐야 어느 쪽이 먼저 실패해도 놓치지 않는다.
      sent = api('POST', `/api/session/${id}/prompt`, { text, ...(files ? { files } : {}) });
      await Promise.all([sent, answer]);
      return { sessionId: id, text: step || last, finish };
    } catch (e) { if (e && typeof e === 'object') e.sessionId = id; throw e; } finally {
      signal?.removeEventListener('abort', onAbort);
      listeners.delete(id);
    }
  }

  // 파일 하나를 OpenCode가 읽은 그대로 받는다. AI는 부르지 않는다. 그 폴더에 있는 OpenCode 설정은 읽지 않는다(settings.js의 buildEnv와 OFF).
  async function read(file, { signal, most }) {
    const name = encodeURIComponent(path.basename(file)); const here = `?${new URLSearchParams({ 'location[directory]': path.dirname(file) })}`;
    const res = await fetch(`${url}/api/fs/read/${name}` + here, { headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(120000)].filter(Boolean)) });
    const parts = []; let size = 0;
    if (res.ok) for await (const part of res.body) { size += part.length; if (size > most) break; parts.push(part); } else await res.body?.cancel();
    return res.ok && size <= most ? Buffer.concat(parts) : null;
  }

  async function remove(sessionId) {
    await settling.get(sessionId);
    const res = await fetch(`${url}/api/session/${sessionId}`, { method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    await res.body?.cancel();
    if (!res.ok && res.status !== 404) throw new Error(`remove ${res.status}`);
  }

  return {
    kind: 'server', start, prompt, read,
    alive: () => ready && child?.exitCode === null,
    handle: () => ({ pid: child?.pid, url, password }),
    remove,
    models: async () => (await api('GET', `/api/model?${new URLSearchParams({ 'location[directory]': cwd })}`)).data || [], // 이름과 할 수 있는 일만 온다. AI를 부르지 않는다
    async close() { ready = false; stream.abort(); kill(child); }
  };
}

// 지난번에 CE몽이 갑자기 꺼져서 남은 서버를 끈다. 그때의 암호로 답하는 서버만 우리 것이다.
async function reapOrphan(saved, { fetch = globalThis.fetch, killPid = (pid) => process.kill(pid) } = {}) {
  if (!Number.isInteger(saved?.pid) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(saved.url || '') || !saved.password) return false;
  try {
    const ask = (h) => fetch(`${saved.url}/api/session/active`, { headers: h, signal: AbortSignal.timeout(2000) }).then((r) => r.status);
    if ((await ask({})) !== 401 || (await ask({ authorization: `Basic ${Buffer.from(`opencode:${saved.password}`).toString('base64')}` })) !== 200) return false;
    killPid(saved.pid);
    return true;
  } catch { return false; }
}
module.exports = { createServerTransport, reapOrphan };
