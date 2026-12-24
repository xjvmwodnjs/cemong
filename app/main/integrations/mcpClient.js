'use strict';
const {
  authHeaders, request, readText, ConnectionError, LIMIT,
  DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS
} = require('./httpApi');
const { disconnected, invalid, uncertainWrite, decode, sleep, readSse, startChild } = require('./transport');
const { safeSegment } = require('./schema');

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const supportsBatch = (version) => Boolean(version && version <= '2025-03-26');
const isResponse = (msg, id) => Boolean(msg && typeof msg === 'object' && !Array.isArray(msg) && msg.id === id && !msg.method);
const hasResponse = (payload, id) => Array.isArray(payload) ? payload.some((m) => isResponse(m, id)) : isResponse(payload, id);

function createMcpClient({
  entry, fetch, getSecret = () => '', onToolsChanged = () => {}, onDisconnect = () => {},
  timeoutMs, connectTimeoutMs, callTimeoutMs, listTimeoutMs = 30000,
  listenBaseMs = 1000, listenMaxMs = 60000, drainTimeoutMs, sseLimit = LIMIT
}) {
  const connectMs = connectTimeoutMs ?? timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const callMs = callTimeoutMs ?? timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const writeDrainMs = drainTimeoutMs ?? connectMs;
  const credentials = entry?.auth?.type === 'windows' ? 'include' : 'omit';
  const appLife = new AbortController();
  let current;
  let connectTask;
  let closed = false;
  let nextId = 0;
  let failures = 0;
  let retryAt = 0;
  let listen404s = 0;

  function dispose(s, error, backoff = true, terminate = false) {
    if (s !== current) return;
    if (terminate && s.sessionId) {
      request(fetch, entry.url, { method: 'DELETE', headers: headers(s), credentials, signal: AbortSignal.timeout(1500) })
        .then((r) => r.body?.cancel()).catch(() => {});
    }
    current = undefined;
    s.life.abort(error);
    s.child?.close();
    if (backoff && !closed) retryAt = Date.now() + Math.min(30000, 500 * 2 ** Math.min(++failures, 6));
    if (!closed) onDisconnect(error);
  }

  function headers(s) {
    return { ...authHeaders(entry, s.secret), Accept: 'application/json, text/event-stream',
      ...(s.sessionId ? { 'Mcp-Session-Id': s.sessionId } : {}),
      ...(s.version ? { 'MCP-Protocol-Version': s.version } : {}) };
  }

  function receiveOne(s, msg) {
    if (s !== current) return;
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') throw invalid();
    if (typeof msg.method === 'string') {
      if (Object.hasOwn(msg, 'id')) {
        const reply = msg.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Method not found' } };
        send(s, { id: msg.id, ...reply }, AbortSignal.timeout(connectMs)).catch(() => {});
      } else if (msg.method === 'notifications/tools/list_changed') onToolsChanged();
    } else {
      const pending = s.pending.get(msg.id);
      if (pending) {
        if (Object.hasOwn(msg, 'result') && !Object.hasOwn(msg, 'error')) pending.resolve(msg.result);
        else if (Object.hasOwn(msg, 'error')) pending.reject(new ConnectionError('MCP 서버가 요청을 처리하지 못했어.'));
        else pending.reject(invalid());
      }
    }
  }

  // 협상 버전이 2025-03-26 이하일 때만 JSON-RPC 배열(batch) 응답을 허용해 분배한다.
  function receive(s, payload) {
    if (s !== current) return;
    if (Array.isArray(payload)) {
      if (!supportsBatch(s.version) || !payload.length) throw invalid();
      for (const item of payload) receiveOne(s, item);
      return;
    }
    receiveOne(s, payload);
  }

  async function send(s, message, signal, { captureSession = false, read = true, state } = {}) {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    if (Buffer.byteLength(body) > LIMIT) throw new ConnectionError('요청 내용이 너무 커서 멈췄어.');
    const combined = AbortSignal.any([signal, s.life.signal]);
    combined.throwIfAborted();
    if (s.child) { await s.child.send(body, combined); return; }
    const response = await request(fetch, s.endpoint || entry.url, {
      method: 'POST', headers: { ...headers(s), 'Content-Type': 'application/json' }, body, credentials, signal: combined
    }).catch((error) => {
      if (error?.status === 401 && message.method === 'tools/call' && !read) error.writeSent = true;
      throw error;
    });
    if (captureSession && !s.endpoint) {
      const id = response.headers.get('Mcp-Session-Id');
      if (id && !/^[\x21-\x7e]+$/.test(id)) { response.body?.cancel().catch(() => {}); throw invalid(); }
      s.sessionId = id;
    }
    const expectsResponse = message.method && Object.hasOwn(message, 'id');
    if (!expectsResponse || s.endpoint) { response.body?.cancel().catch(() => {}); return; }
    if (/^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) {
      if (state) state.sseStarted = true;
      let lastEventId = '';
      const onId = (id) => { lastEventId = id || ''; };
      const onEvent = (_event, value) => {
        const parsed = decode(value);
        receive(s, parsed);
        return hasResponse(parsed, message.id);
      };
      try {
        await readSse(response, onEvent, { onId, limit: sseLimit });
      } catch (e) {
        if (combined.aborted || e instanceof ConnectionError) throw e;
        // 응답 전 네트워크가 끊겨도 받은 이벤트 id가 있으면 GET으로 이어 받는다.
      }
      if (s.pending.has(message.id) && lastEventId && !combined.aborted) {
        for (let hop = 0; hop < 10 && s.pending.has(message.id) && lastEventId && !combined.aborted; hop += 1) {
          const prevId = lastEventId;
          try {
            const resumed = await request(fetch, entry.url, {
              method: 'GET',
              headers: { ...headers(s), Accept: 'text/event-stream', 'Last-Event-ID': lastEventId },
              credentials, signal: combined
            });
            await readSse(resumed, onEvent, { onId, limit: sseLimit });
          } catch (e) {
            if (combined.aborted) break;
            if (s.sessionId && e.status === 404) dispose(s, e, false);
            if (e instanceof ConnectionError && e.message === invalid().message) throw e;
            break;
          }
          if (lastEventId === prevId) break;
        }
      }
      if (s.pending.has(message.id)) {
        if (combined.aborted) {
          if (message.method === 'tools/call' && !read && state?.timedOut && !state?.userAborted) throw uncertainWrite();
          combined.throwIfAborted();
        }
        // 쓰기 도구는 실행 여부를 알 수 없으므로 자동 재호출하지 않고 확인을 요청한다.
        throw message.method === 'tools/call' && !read ? uncertainWrite() : disconnected();
      }
    } else {
      receive(s, decode(await readText(response)));
      if (s.pending.has(message.id)) throw disconnected();
    }
  }

  function rpc(s, method, params, signal, { read = true, rpcTimeoutMs } = {}) {
    const id = ++nextId;
    const timeout = AbortSignal.timeout(rpcTimeoutMs ?? (method === 'tools/call' ? callMs : connectMs));
    const transport = new AbortController();
    const stop = AbortSignal.any([s.life.signal, timeout, ...(signal ? [signal] : [])]);
    const state = { sseStarted: false, timedOut: false, userAborted: false };
    return new Promise((resolve, reject) => {
      const finish = (fn, value) => {
        s.pending.delete(id);
        stop.removeEventListener('abort', cancel);
        transport.abort();
        fn(value);
      };
      const cancel = () => {
        state.timedOut = timeout.aborted;
        state.userAborted = Boolean(signal?.aborted);
        // 막힌 stdio 쓰기 대기를 먼저 풀어 연결을 폐기한 뒤 취소 알림을 판단한다.
        transport.abort(stop.reason);
        if (!s.life.signal.aborted && method !== 'initialize' && s.pending.has(id)) {
          send(s, { method: 'notifications/cancelled', params: { requestId: id } }, AbortSignal.timeout(1500)).catch(() => {});
        }
        const reason = state.sseStarted && method === 'tools/call' && !read && timeout.aborted && !signal?.aborted && !s.life.signal.aborted
          ? uncertainWrite() : stop.reason;
        finish(reject, reason);
      };
      if (stop.aborted) { reject(stop.reason); return; }
      s.pending.set(id, { resolve: (v) => finish(resolve, v), reject: (e) => finish(reject, e) });
      stop.addEventListener('abort', cancel, { once: true });
      send(s, { id, method, params }, transport.signal, { captureSession: method === 'initialize', read, state }).catch((e) => {
        if (s.pending.has(id)) finish(reject, e);
      });
    });
  }

  async function legacy(s) {
    const target = new URL(entry.url);
    const folder = target.pathname.slice(0, target.pathname.lastIndexOf('/') + 1);
    const ready = Promise.withResolvers();
    const timer = setTimeout(() => ready.reject(new DOMException('Timeout', 'TimeoutError')), connectMs);
    const cancelled = () => ready.reject(s.life.signal.reason);
    s.life.signal.addEventListener('abort', cancelled, { once: true });
    (async () => {
      const response = await request(fetch, entry.url, {
        method: 'GET', headers: { ...headers(s), Accept: 'text/event-stream' }, credentials, signal: s.life.signal
      });
      await readSse(response, (event, value) => {
        if (event === 'endpoint' && !s.endpoint) {
          const url = new URL(value, entry.url);
          if (url.origin !== target.origin || url.username || url.password || url.hash) throw invalid();
          if (entry.auth?.type === 'oauth' && folder !== '/' &&
              (!url.pathname.startsWith(folder) || !url.pathname.split('/').filter(Boolean).every(safeSegment))) throw invalid();
          s.endpoint = url.href;
          ready.resolve();
        } else if (event === 'message') receive(s, decode(value));
        return false;
      }, { limit: sseLimit });
      throw disconnected();
    })().catch((e) => { ready.reject(e); if (s.endpoint) dispose(s, e); });
    return ready.promise.finally(() => { clearTimeout(timer); s.life.signal.removeEventListener('abort', cancelled); });
  }

  // 독립 GET SSE 채널이 끊기면 앱이 살아 있는 동안 최대 60초까지 간격을 늘려 다시 붙는다.
  async function listen(s) {
    let delay = listenBaseMs;
    while (!closed && s === current && !s.life.signal.aborted) {
      const openedAt = Date.now();
      try {
        const reqHeaders = {
          ...headers(s), Accept: 'text/event-stream',
          ...(s.listenLastId ? { 'Last-Event-ID': s.listenLastId } : {})
        };
        const response = await request(fetch, entry.url, { method: 'GET', headers: reqHeaders, credentials, signal: s.life.signal });
        listen404s = 0;
        await readSse(response, (_type, value) => {
          receive(s, decode(value));
          return false;
        }, { onId: (id) => { s.listenLastId = id || ''; }, limit: sseLimit });
        if (Date.now() - openedAt >= 10000) delay = listenBaseMs;
      } catch (e) {
        if (closed || s !== current || s.life.signal.aborted) return;
        if (e.status === 405) return; // 서버가 독립 GET 스트림을 지원하지 않으면 조용히 끝낸다.
        if (s.sessionId && e.status === 404) {
          const waitMs = ++listen404s > 1 ? Math.min(listenMaxMs, listenBaseMs * 2 ** Math.min(listen404s - 1, 6)) : 0;
          dispose(s, e, false);
          if (!closed) {
            if (waitMs) await sleep(waitMs, appLife.signal).catch(() => {});
            if (!closed) connect().catch(() => {});
          }
          return;
        }
      }
      if (closed || s !== current || s.life.signal.aborted) return;
      try { await sleep(delay, s.life.signal); } catch { return; }
      delay = Math.min(listenMaxMs, delay * 2);
    }
  }

  async function initialize() {
    const s = { life: new AbortController(), pending: new Map(), secret: getSecret(), listenLastId: '' };
    current = s;
    try {
      if (entry.command) {
        s.child = startChild(entry, s.secret, (msg) => receive(s, msg), (e) => dispose(s, e), { drainTimeoutMs: writeDrainMs });
      }
      const init = (protocolVersion) => rpc(s, 'initialize', {
        protocolVersion, capabilities: {}, clientInfo: { name: 'CEmong', version: '0.3' }
      }, undefined, { rpcTimeoutMs: connectMs });
      let result;
      try { result = await init(versions[0]); } catch (e) {
        if (entry.command || ![400, 404, 405].includes(e.status)) throw e;
        s.sessionId = undefined;
        await legacy(s);
        result = await init(versions.at(-1));
      }
      if (!versions.includes(result?.protocolVersion)) throw new ConnectionError('서버의 MCP 프로토콜 버전을 지원하지 않아.');
      s.version = result.protocolVersion;
      await send(s, { method: 'notifications/initialized' }, AbortSignal.timeout(connectMs));
      s.listening = !s.child && !s.endpoint;
      if (s.listening) listen(s).catch(() => {});
      return s;
    } catch (e) { dispose(s, e); throw e; }
  }

  function connect() {
    if (closed) return Promise.reject(disconnected());
    if (connectTask) return connectTask;
    if (current) return Promise.resolve(current);
    if (Date.now() < retryAt) return Promise.reject(disconnected());
    connectTask = initialize().finally(() => { connectTask = undefined; });
    return connectTask;
  }

  async function invoke(method, params, { signal, read = true, check } = {}) {
    signal?.throwIfAborted();
    const wait = connect();
    let onAbort;
    const s = await (signal ? Promise.race([wait, new Promise((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    })]).finally(() => signal.removeEventListener('abort', onAbort)) : wait);
    try {
      check?.();
      const result = await rpc(s, method, params, signal, { read });
      failures = 0;
      retryAt = 0;
      listen404s = 0;
      return result;
    } catch (e) {
      if (s.sessionId && e.status === 404) {
        dispose(s, e, false);
        if (!read || signal?.aborted) {
          connect().catch(() => {});
          throw e;
        }
        const fresh = await connect();
        try { check?.(); return await rpc(fresh, method, params, signal, { read }); } catch (err) {
          if (err.status === 404 || err.fatal || !(err instanceof ConnectionError) && err.name !== 'TimeoutError' && !signal?.aborted) dispose(fresh, err);
          throw err;
        }
      }
      if (e.fatal || (!(e instanceof ConnectionError) && e.name !== 'TimeoutError' && !signal?.aborted)) dispose(s, e);
      throw e;
    }
  }

  return {
    // 페이지가 많아도 전체 목록 조회는 절대 마감 시간(기본 30초) 안에 끝낸다.
    async list(signal) {
      const deadline = AbortSignal.timeout(listTimeoutMs);
      const total = signal ? AbortSignal.any([signal, deadline]) : deadline;
      const tools = [];
      const seen = new Set();
      let cursor;
      do {
        total.throwIfAborted();
        const page = await invoke('tools/list', cursor ? { cursor } : {}, { signal: total });
        if (!Array.isArray(page?.tools)) throw invalid();
        tools.push(...page.tools);
        cursor = page.nextCursor;
        if (cursor !== undefined && (typeof cursor !== 'string' || seen.has(cursor) || seen.size >= 100)) throw invalid();
        seen.add(cursor);
      } while (cursor);
      return tools;
    },
    call: (name, args, options) => invoke('tools/call', { name, arguments: args }, { ...options, read: options?.read === true }),
    sensitive() {
      const url = current?.endpoint ? new URL(current.endpoint) : null;
      const values = url ? [...url.searchParams.values()] : [];
      for (const pair of (url?.search.slice(1) || '').split('&')) {
        const separator = pair.indexOf('=');
        if (separator !== -1) values.push(pair.slice(separator + 1));
      }
      return [...values, current?.sessionId].filter((value) => value?.length >= 4);
    },
    close() {
      closed = true;
      appLife.abort(disconnected());
      if (current) dispose(current, disconnected(), false, true);
    }
  };
}

module.exports = { createMcpClient };
