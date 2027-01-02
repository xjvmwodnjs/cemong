'use strict';
const fsp = require('node:fs/promises');
const path = require('node:path');
const { loadConnections, hash } = require('./schema');
const { createDbClient } = require('./db');
const { createRawReader } = require('./rawRead');
const { createLedgerCaller } = require('./ledgerCall');
const { createLlmCaller } = require('./llmCall');
const { createWorkCaller } = require('./workCall');
const { createMcpClient } = require('./mcpClient');
const { uncertainWrite } = require('./transport');
const { createLogins } = require('./logins');
const { createRelay } = require('./relay');
const { isOauth } = require('./login');
const { isWindows, createWindowsTracker, isOriginAllowed } = require('./windowsAuth');
const {
  callApi, probeApi, friendly, ConnectionError,
  DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS
} = require('./httpApi');
const {
  secretMap, missingSecrets, hasMovedSecret, resolveSecretTargets, tooShort,
  toolResult, mcpText, safeTools, formatSkipped, createNamer, isHostAllowed, formatListItem
} = require('./format');

const MAX_TOOLS = 40;
const failure = (error) => ({ ok: false, error });
const changedDefinition = '연결이나 도구 설정이 바뀌었어. 다시 확인해 줘.';
const movedSecret = '주소가 바뀌어서 비밀값을 다시 넣어 줘';
const consent = (e) => e.id + ':' + e.fingerprint;

function createIntegrations({
  file, teamFiles = [], served, config, secrets, fetch, windowsFetch, webSessions, onWindowsHosts = () => {}, openPath, openExternal = async () => false,
  onChange = () => {}, active = true, loginTimeoutMs, spawn, now,
  timeoutMs, connectTimeoutMs, callTimeoutMs, listTimeoutMs = 30000
}) {
  const baseConnectMs = connectTimeoutMs ?? timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const baseCallMs = callTimeoutMs ?? timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
  const entryTimeoutMs = (e) => e.timeoutSec === undefined ? undefined : Math.round(e.timeoutSec * 1000);
  const entryConnectMs = (e) => entryTimeoutMs(e) ?? baseConnectMs; const entryCallMs = (e) => entryTimeoutMs(e) ?? baseCallMs;
  const entryListMs = (e) => Math.min(listTimeoutMs, entryTimeoutMs(e) ?? listTimeoutMs);

  let entries = new Map(); let states = new Map(); let secretNotices = new Map();
  let errors = []; let closed = false;
  const displayed = new Map();
  const dynamicName = createNamer();

  const preferences = () => config.get().connections;
  const policy = () => config.policy?.();
  const hasAllSecrets = (e) => !e.requiresSecret || missingSecrets(secrets, e).length === 0;
  // 정책 파일이 깨졌으면 허용 목록을 믿을 수 없으므로 모두 막는다.
  const hostAllowed = (e) => !policy()?.broken && isHostAllowed(e, policy(), preferences());
  const login = createLogins({
    secrets, fetch, webSessions, openExternal, loginTimeoutMs, stepTimeoutMs: baseConnectMs, now,
    hostAllowed: (origin) => hostAllowed({ origin }),
    loginAllowed: (e) => entries.get(e.id)?.fingerprint === e.fingerprint && enabled(e),
    refreshBindingCurrent: (e) => {
      const latest = loadConnections(teamFiles, file, served).entries.get(e.id);
      return isOauth(latest) && latest.url === e.url && latest.baseUrl === e.baseUrl && hash(latest.auth) === hash(e.auth);
    },
    onChange: () => { sync(); onChange(); }
  });
  const winHosts = createWindowsTracker(onWindowsHosts);
  const relay = createRelay({ file: served, states: () => states, ready: (e) => ready(e), authed: (...a) => authed(...a), login, fetchFor: (e) => fetchFor(e), reload: () => { load(); onChange(); } });
  const fetchFor = (e) => (e.relay ? relay.fetch : null) || login.fetchFor(e) || (isWindows(e) ? (windowsFetch || fetch) : fetch);
  const keysFor = login.keys;
  const enabled = (e) => {
    if (!active || closed || !hostAllowed(e)) return false;
    if (e.source === 'team' && e.auth.type === 'sso') return true; // 들어오는 문은 이 PC에서 끌 수 없다
    if (config.get().capabilities.connections !== true) return false;
    const p = preferences();
    return e.source === 'team' ? !p.disabled.includes(e.id) : p.enabledMine.includes(consent(e));
  };
  const ready = (e) => enabled(e) && hasAllSecrets(e) && login.signedIn(e) && !(e.relay && relay.blocked());
  const emitChange = (state) => { if (!state || states.get(state.entry.id) === state) onChange(); };

  function setStatus(state, status, error = '') {
    if (state.status === status && state.error === error) return;
    state.status = status; state.error = error;
    emitChange(state);
  }

  // 도구가 일시적으로 끊겨도 이름과 사양을 보존해 엔진을 다시 띄우지 않는다.
  function load() {
    const loaded = loadConnections(teamFiles, file, served);
    const next = new Map();
    for (const [id, entry] of loaded.entries) {
      const old = states.get(id);
      const state = old?.entry.fingerprint === entry.fingerprint ? old : {
        entry, list: entry.kind === 'mcp' ? [] : entry.tools, status: 'checking',
        error: '', note: '', lastTest: null, probed: false, life: new AbortController()
      };
      next.set(id, state);
      if (old && old !== state) { login.cancel(id); stop(old); }
    }
    for (const [id, old] of states) if (!next.has(id)) { login.cancel(id); stop(old); }
    entries = loaded.entries; states = next; errors = loaded.errors; secretNotices = loaded.secretNotices;
    sync();
  }

  function stop(state) {
    state.life.abort(); state.client?.close();
    state.client = undefined; state.task = undefined;
  }

  function sync() {
    winHosts.sync(entries, enabled);
    for (const state of states.values()) {
      const e = state.entry;
      login.sync(e);
      if (!ready(e)) {
        if (!state.life.signal.aborted) stop(state);
        let nextStatus = 'off';
        let error = '';
        if (!hostAllowed(e)) { nextStatus = 'error'; error = '팀 정책에서 이 서버 주소를 허용하지 않아.'; }
        else if (hasMovedSecret(secrets, e)) { nextStatus = 'error'; error = movedSecret; }
        else if (enabled(e)) {
          const missing = missingSecrets(secrets, e);
          if (missing.length) {
            nextStatus = 'error';
            error = missing.length > 1
              ? '설정에서 이 연결의 비밀값을 넣어줘 (' + missing.map((s) => s.label).join(', ') + ').'
              : '설정에서 이 연결의 키를 넣어줘.';
          } else if (!login.signedIn(e)) { nextStatus = 'login'; error = login.needMessage(e); } else if (e.relay) { nextStatus = 'error'; error = '과제 장부 저장소를 거쳐 가는 연결이야. 저장소를 켜고 로그인하면 바로 쓸 수 있어.'; }
        }
        setStatus(state, nextStatus, error);
      } else if (state.life.signal.aborted) {
        state.life = new AbortController();
        state.retryAt = 0; state.probed = false;
        setStatus(state, 'checking');
      }
    }
  }

  function client(state) {
    const e = state.entry;
    // db 연결은 저장된 조회만 돌리므로 도구 목록 없이 실행기를 만든다.
    if (e.kind === 'db') return (state.client ||= createDbClient({
      entry: e, getSecret: (name) => secretMap(secrets, e).get(name) || '', spawn, timeoutMs: entryCallMs(e)
    }));
    // 로그인 연결은 저장된 토큰을 Bearer로 붙이고, windows 연결은 전용 세션을 쓴다.
    state.client ||= createMcpClient({
      entry: login.entry(e), fetch: fetchFor(e), getSecret: () => login.secrets(e),
      connectTimeoutMs: entryConnectMs(e), callTimeoutMs: entryCallMs(e), listTimeoutMs: entryListMs(e),
      onToolsChanged: () => { if (state.task) state.dirty = true; else refresh(state, true, { background: true }).catch(() => {}); },
      onDisconnect: (error) => setStatus(state, 'error', friendly(error))
    });
    return state.client;
  }

  // 401이면 로그인을 갱신하고, 이미 전송한 쓰기 요청은 사용자에게 확인을 맡긴다.
  async function authed(state, signal, fn) {
    const e = state.entry;
    const mine = login.of(e);
    if (!mine) return fn();
    const life = state.life;
    const renew = (token) => {
      if (state.token !== token) { state.client?.close(); state.client = undefined; }
      state.token = token;
    };
    const attempt = () => {
      signal.throwIfAborted();
      if (!enabled(e)) throw new ConnectionError(changedDefinition);
      return fn();
    };
    const before = await mine.fresh(e);
    signal.throwIfAborted();
    renew(before);
    try { return await attempt(); } catch (err) {
      if (err?.status !== 401) throw err;
      try {
        if (enabled(e) && !life.signal.aborted) {
          const token = await mine.fresh(e, { force: true, stale: before });
          if (!signal.aborted) renew(token);
        }
      } finally {
        if (err.writeSent) throw uncertainWrite();
      }
      return attempt();
    }
  }

  function refresh(state, force = false, { background = false, recordTest = false } = {}) {
    if (state.task) return state.task;
    const e = state.entry;
    if (!ready(e) || state.life.signal.aborted) return Promise.reject(new ConnectionError('먼저 연결을 켜고 키를 확인해 줘.'));
    if (!force && (state.status === 'ok' || state.retryAt > Date.now())) {
      return Promise.resolve({ message: state.lastTest?.ok ? state.lastTest.message : '연결됐어.' });
    }
    const life = state.life;
    if (e.kind !== 'mcp') state.probed = true;
    const task = state.task = Promise.resolve().then(async () => {
      try {
        life.signal.throwIfAborted();
        let message = '연결됐어.';
        let changed = false;
        if (e.kind === 'mcp') {
          const prevKeys = keysFor(e);
          const rawList = (await authed(state, life.signal, () => client(state).list(life.signal))).filter((t) => !e.relay || Object.hasOwn(e.tools, t?.name));
          if (life.signal.aborted) return { message };
          const keys = [...prevKeys, ...keysFor(e), ...(state.client?.sensitive() || [])];
          const { tools: nextList, skipped } = safeTools(e, rawList, keys);
          const nextNote = formatSkipped(skipped);
          if (hash(nextList) !== hash(state.list)) { state.list = nextList; changed = true; }
          if (nextNote !== state.note) { state.note = nextNote; changed = true; }
        } else if (e.kind === 'db') {
          await client(state).probe(life.signal);
        } else {
          const probe = await authed(state, life.signal, () => probeApi({
            fetch: fetchFor(e), entry: login.entry(e), secrets: login.secrets(e), signal: life.signal, timeoutMs: entryConnectMs(e)
          }));
          if (life.signal.aborted) return { message: probe.message };
          message = probe.message;
          const nextNote = probe.partial ? probe.message : '';
          if (nextNote !== state.note) { state.note = nextNote; changed = true; }
        }
        if (state.status !== 'ok' || state.error !== '') { state.status = 'ok'; state.error = ''; changed = true; }
        if (recordTest) { state.lastTest = { ok: true, message, at: new Date().toISOString() }; changed = true; }
        if (changed) emitChange(state);
        return { message };
      } catch (err) {
        if (!life.signal.aborted) {
          const errMsg = friendly(err);
          state.retryAt = Date.now() + 2000;
          let changed = state.status !== 'error' || state.error !== errMsg;
          state.status = 'error'; state.error = errMsg;
          if (recordTest) { state.lastTest = { ok: false, message: errMsg, at: new Date().toISOString() }; changed = true; }
          if (changed) emitChange(state);
        }
        throw err;
      } finally {
        if (state.life === life && !life.signal.aborted) {
          state.task = undefined;
          if (state.dirty) { state.dirty = false; queueMicrotask(() => refresh(state, true, { background: true }).catch(() => {})); }
        }
      }
    });
    // 이미 정상 연결된 뒤의 백그라운드 갱신은 목록이 같으면 불필요한 변경 알림을 내지 않는다.
    if (!background || state.status !== 'ok') setStatus(state, 'checking');
    return task;
  }

  function autoProbe(state) {
    if (state.probed || state.status !== 'checking' || !ready(state.entry)) return;
    return refresh(state, false, { background: true });
  }

  function build(state, tool, name) {
    const e = state.entry;
    const bind = { fingerprint: e.fingerprint, tool: tool.name }, label = e.label + ' · ' + tool.name;
    const check = () => {
      const latest = loadConnections(teamFiles, file, served).entries.get(e.id);
      const live = states.get(e.id);
      const spec = live?.list.find((t) => t.name === tool.name);
      if (live !== state || !latest || latest.fingerprint !== e.fingerprint || !ready(e) || !spec || hash(spec) !== hash(tool)) throw new ConnectionError(changedDefinition);
    };
    return {
      name, label, description: tool.description, risk: tool.risk, capability: 'connections', parameters: tool.parameters,
      confirmAfterReading: true, source: `${e.id}:${e.fingerprint}`, // 주소가 바뀌면 다른 서버로 친다
      preview: (args) => ({ title: label + ', 실행할까?', body: [e.target, '도구 ' + tool.name, JSON.stringify(args, null, 2)].join('\n'), bind }),
      async run(args, ctx) {
        const life = state.life;
        try {
          if (!ctx.raw && (tool.risk !== 'read' || ctx.tainted) && (ctx.approved?.fingerprint !== bind.fingerprint || ctx.approved?.tool !== bind.tool)) {
            throw new ConnectionError(changedDefinition);
          }
          check();
          const signal = AbortSignal.any([life.signal, ...(ctx.signal ? [ctx.signal] : [])]);
          signal.throwIfAborted();
          const prevKeys = keysFor(e);
          if (e.kind === 'db') {
            let more = false;
            const rows = await client(state).query(tool.name, args, { signal, raw: ctx.raw, onMore: () => { more = true; ctx.onMore?.(); } });
            if (ctx.raw) return rows;
            setStatus(state, 'ok');
            const r = toolResult(e, tool, rows, true, prevKeys);
            return more ? { ...r, summary: r.summary + ' 줄이 더 있는데 앞의 ' + rows.length + '줄만 가져왔어. 전부가 아니라고 알려 줄 것.' } : r;
          }
          if (e.kind === 'api') {
            const r = await authed(state, signal, () => (check(), callApi({ fetch: fetchFor(e), entry: login.entry(e), tool, args, secrets: login.secrets(e), signal, timeoutMs: entryCallMs(e) })));
            if (ctx.raw) return r.whole;
            state.probed = true;
            setStatus(state, 'ok');
            return toolResult(e, tool, r.value, tool.risk === 'read' || r.confirmed, [...prevKeys, ...keysFor(e)]);
          }
          const r = await authed(state, signal, () => client(state).call(tool.name, args, { signal, read: tool.risk === 'read', check }));
          signal.throwIfAborted();
          if (!r || typeof r !== 'object' || !Array.isArray(r.content) && !Object.hasOwn(r, 'structuredContent')) {
            throw new ConnectionError('MCP 응답 형식을 확인해 줘.');
          }
          if (ctx.raw) { if (r.isError) throw new ConnectionError('사내 도구가 오류를 돌려줬어.'); return mcpText(r); }
          setStatus(state, 'ok');
          const value = mcpText(r);
          return toolResult(e, tool, value, tool.risk === 'read', [...prevKeys, ...keysFor(e), ...client(state).sensitive()], !r.isError, r.structuredContent ?? value);
        } catch (err) {
          if (ctx.raw) throw err;
          const summary = friendly(err);
          if (e.kind === 'api' && !life.signal.aborted && !ctx.signal?.aborted && (!(err instanceof ConnectionError) || err.status)) setStatus(state, 'error', summary);
          return { ok: false, verified: false, summary };
        }
      }
    };
  }

  function exposure(discover = false) {
    const tools = []; let overflow = 0; if (discover && active && !closed) relay.tick();
    for (const state of [...states.values()].sort((a, b) => a.entry.id.localeCompare(b.entry.id, 'en'))) {
      const e = state.entry;
      if (e.purpose || !ready(e)) continue; // 과제 장부 저장소와 대화용 API는 AI와 기능에게 보이지 않는다
      if (discover && e.kind === 'mcp') refresh(state, false, { background: true }).catch(() => {});
      for (const tool of state.list) {
        if (tool.risk === 'off') continue;
        const name = dynamicName(e, tool);
        if (name && tools.length < MAX_TOOLS) tools.push(build(state, tool, name)); else overflow++;
      }
    }
    return { tools, overflow };
  }

  async function action(fn) {
    try { return await fn(); } catch (e) { return failure(friendly(e)); }
  }

  const ledger = createLedgerCaller({ states: () => states, enabled, ready, build, login });
  const llm = createLlmCaller({ states: () => states, enabled, ready, authed, login, fetchFor });
  const readRaw = createRawReader({ states: () => states, tools: () => exposure().tools, enabled, ready, refresh });
  load();
  return {
    allowed(url) { return active && !closed && isOriginAllowed(url, entries, enabled, login.origins); },
    allowedWeb: (e, origin) => active && !closed && entries.get(e.id)?.fingerprint === e.fingerprint && enabled(e) && hostAllowed({ origin }),
    allowedWindows(url) { return active && !closed && isOriginAllowed(url, entries, enabled); },
    tools: () => exposure(true).tools,
    get: (name) => exposure().tools.find((t) => t.name === name) || null,
    // 앱 시작 뒤 켜진 연결을 백그라운드에서 미리 확인한다. 실패해도 앱에 영향을 주지 않는다.
    warmUp() {
      if (!active || closed) return Promise.resolve();
      sync(); relay.tick();
      const tasks = [];
      for (const state of states.values()) {
        if (!ready(state.entry)) continue;
        const task = state.entry.kind === 'mcp' ? refresh(state, false, { background: true }) : state.task || autoProbe(state);
        if (task) tasks.push(task);
      }
      return Promise.allSettled(tasks).then(() => {});
    },
    list() {
      sync();
      const { overflow } = exposure(true);
      const items = [...states.values()].map((state) => {
        const e = state.entry;
        // 확인 중에 머물지 않게 API·db 연결은 처음 한 번 뒤에서 확인한다.
        if (e.kind !== 'mcp') autoProbe(state)?.catch(() => {});
        displayed.set(e.id, e.fingerprint);
        return formatListItem(state, { enabled: enabled(e), secrets, keys: keysFor(e), login: login.button(e)?.status(e) });
      });
      return { ok: true, items, errors: [...errors.filter((t) => !(secretNotices.has(t) && hasAllSecrets(entries.get(secretNotices.get(t))))), ...(overflow ? ['연결 도구는 40개까지만 쓸 수 있어. ' + overflow + '개를 숨겼어.'] : [])], file };
    },
    setEnabled: (id, value) => action(() => {
      load();
      const e = entries.get(id);
      if (!e || typeof value !== 'boolean') return failure('연결과 켜기 값을 확인해 줘.');
      if (value && e.source === 'mine' && displayed.get(id) !== e.fingerprint) return failure(changedDefinition);
      if (value && !hostAllowed(e)) return failure('팀 정책에서 이 서버 주소를 허용하지 않아.');
      const before = preferences();
      const field = e.source === 'team' ? 'disabled' : 'enabledMine';
      const revised = new Set(before[field].filter((v) => e.source === 'team' ? v !== id : !v.startsWith(id + ':')));
      if (e.source === 'team' ? !value : value) revised.add(e.source === 'team' ? id : consent(e));
      config.set({ connections: { [field]: [...revised] } });
      sync();
      const state = states.get(id);
      if (!value) { state.probed = false; state.lastTest = null; state.note = ''; }
      onChange();
      const now = preferences()[field].includes(e.source === 'team' ? id : consent(e));
      if ((e.source === 'team' ? !now : now) !== value) return failure('팀 정책에서 이 설정을 바꿀 수 없게 했어.');
      if (value && ready(e) && e.kind !== 'api') refresh(state, false, { background: true }).catch(() => {});
      return { ok: true, message: value ? '연결을 켰어.' : '연결을 껐어.', toolCount: state.list.length };
    }),
    setSecret: (id, value, name) => action(() => {
      load();
      const e = entries.get(id);
      if (!e?.requiresSecret || typeof value !== 'string' || value.length > 8192 || /[\r\n\0]/.test(value)) {
        return failure('연결과 키 형식을 확인해 줘.');
      }
      if (name !== undefined && typeof name !== 'string') return failure('비밀값 이름을 확인해 줘.');
      if (displayed.has(id) && displayed.get(id) !== e.fingerprint) return failure(changedDefinition);
      const resolved = resolveSecretTargets(e, value, name);
      if (!resolved.ok) return resolved;
      if (value && resolved.targets.some((s) => s.kind === 'basic') && !value.includes(':')) {
        return failure('사용자 이름과 비밀번호를 콜론으로 이어서 넣어줘.');
      }
      if (value && resolved.targets.some((s) => tooShort(s, value))) return failure('비밀값이 네 글자보다 짧으면 답이나 기록에서 가려 줄 수 없어 저장하지 않았어.');
      for (const spec of resolved.targets) {
        const result = secrets.setNamed(id + ':' + spec.name, e.binding, value);
        if (!result.ok) return result;
      }
      if (!value && e.secretSpecs.length === 1 && secrets.getNamed(id, e.binding)) {
        const cleared = secrets.setNamed(id, e.binding, '');
        if (!cleared.ok) return cleared;
      }
      const state = states.get(id);
      login.secretChanged(id); stop(state); state.probed = false; state.lastTest = null;
      if (e.kind === 'mcp') { state.list = []; state.note = ''; }
      sync();
      onChange();
      if (ready(e) && e.kind !== 'api') refresh(state, false, { background: true }).catch(() => {});
      return { ok: true, message: value ? '키를 저장했어.' : '키를 지웠어.', toolCount: state.list.length };
    }),
    test: (id) => action(async () => {
      load();
      const state = states.get(id);
      if (!state) return failure('그 연결을 찾지 못했어.');
      const life = state.life;
      if (!ready(state.entry) || life.signal.aborted) {
        const errMsg = state.error || '먼저 연결을 켜고 키를 확인해 줘.';
        state.lastTest = { ok: false, message: errMsg, at: new Date().toISOString() }; onChange();
        return failure(errMsg);
      }
      try {
        const res = await refresh(state, true, { recordTest: true });
        if (life.signal.aborted || states.get(id) !== state) return failure(changedDefinition);
        const message = res?.message || '연결됐어.';
        if (!state.lastTest || !state.lastTest.ok || state.lastTest.message !== message) {
          state.lastTest = { ok: true, message, at: new Date().toISOString() }; onChange();
        }
        return { ok: true, message, toolCount: state.list.length };
      } catch (err) {
        const errMsg = friendly(err);
        if ((!life.signal.aborted || err?.relogin) && states.get(id) === state && (!state.lastTest || state.lastTest.ok || state.lastTest.message !== errMsg)) {
          state.lastTest = { ok: false, message: errMsg, at: new Date().toISOString() }; onChange();
        }
        return failure(errMsg);
      }
    }),
    openFile: () => action(async () => {
      await fsp.mkdir(path.dirname(file), { recursive: true });
      try { await fsp.writeFile(file, '{\n  "schema": 1,\n  "mcp": [],\n  "api": []\n}\n', { flag: 'wx' }); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
      return await openPath(file) ? failure('설정 파일을 열지 못했어. 기본 편집기를 확인해 줘.') : { ok: true };
    }),
    reload: () => action(() => { load(); onChange(); return { ok: true }; }),
    // 로그인은 사용자가 단추를 눌렀을 때만 시작한다. confirm은 다른 주소 인증 서버에 동의한 주소다.
    login: (id, confirm) => action(async () => {
      load();
      const e = entries.get(id);
      if (!e || !login.button(e)) return failure('로그인으로 쓰는 연결이 아니야.');
      if (!enabled(e)) return failure(hostAllowed(e) ? '먼저 연결을 켜 줘.' : '팀 정책에서 이 서버 주소를 허용하지 않아.');
      if (displayed.has(id) && displayed.get(id) !== e.fingerprint) return failure(changedDefinition);
      const res = await login.button(e).login(e, typeof confirm === 'string' ? confirm : undefined);
      const state = states.get(id);
      if (res.ok && state?.entry === e) {
        stop(state);
        state.probed = false;
        sync();
        onChange();
        refresh(state, false, { background: true }).catch(() => {});
      }
      return res;
    }),
    logout: (id) => action(() => {
      load();
      const e = entries.get(id);
      if (!e || !login.button(e)) return failure('로그인으로 쓰는 연결이 아니야.');
      const res = login.button(e).logout(e);
      const state = states.get(id);
      stop(state);
      Object.assign(state, { ...(e.kind === 'mcp' ? { list: [] } : {}), note: '', lastTest: null, probed: false, token: undefined });
      sync();
      onChange();
      return res;
    }),
    sync,
    // 자동 수집용: 켜져 있고 준비된 읽기 도구만 감싸지 않은 원본 값을 돌려준다.
    readRaw: (...a) => action(() => readRaw(...a)), ledger, llm, work: createWorkCaller({ states: () => states, enabled, ready, refresh, build }),
    wipe() {
      login.reset();
      for (const state of states.values()) {
        stop(state); state.probed = false; state.lastTest = null; state.note = '';
        if (state.entry.kind === 'mcp') state.list = [];
      }
      sync();
      onChange();
    },
    close() { closed = true; winHosts.clear(); login.close(); for (const state of states.values()) stop(state); }
  };
}
module.exports = { createIntegrations };
