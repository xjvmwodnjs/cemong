'use strict';
// 두뇌 시험이 함께 쓰는 준비물: 메모리 저장소, 승인 문지기, 흉내 OpenCode
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS } = require('../../app/main/config');
const { openStore } = require('../../app/main/store/db');
const { createBus } = require('../../app/main/bus');
const { createRegistry } = require('../../app/main/agent/registry');
const { createGate } = require('../../app/main/agent/gate');
const { createInstant } = require('../../app/main/agent/instant');
const { createOpenCodeEngine } = require('../../app/main/opencode/engine');

function setup(t, { decide = 'deny' } = {}) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const config = structuredClone(DEFAULTS);
  config.opencode = { ...config.opencode, model: 'corp/test', allowedProviders: ['corp'], maxCallsPerMinute: 0 };
  const getConfig = () => config;
  const registry = createRegistry({ getConfig });
  const bus = createBus();
  const events = [];
  const send = (event) => {
    events.push(event);
    if (event.type === 'approval') gate.respond(event.id, decide);
  };
  const gate = createGate({ bus, send });
  const now = () => new Date(2026, 11, 23, 10);
  const deps = { store, registry, gate, bus, getConfig, now, baseCtx: { store, bus } };
  const instant = createInstant(deps);
  return { ...deps, config, send, events, instant };
}

function setupEngine(t, deps, { prompt } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-fast-'));
  const stats = { starts: 0, probes: 0, installed: true, prompts: [] };
  const stub = (options) => {
    let live = false;
    return {
      async start() { live = true; stats.starts += 1; },
      alive: () => live,
      async prompt(p) {
        stats.prompts.push(p);
        const sessionId = p.sessionId || 'mock-session';
        p.onEvent({ type: 'session', sessionId });
        p.onEvent({ type: 'delta', text: '확인했어.' });
        const request = async (name, args) => {
          const mcp = JSON.parse(options.env.OPENCODE_CONFIG_CONTENT).mcp.cemong;
          const reply = await fetch(mcp.url, {
            method: 'POST', headers: { ...mcp.headers, 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'ai.opencode/sessionID': sessionId } } })
          });
          const data = (await reply.text()).split('\n').find((line) => line.startsWith('data: '));
          return JSON.parse(data.slice(6)).result.content[0].text;
        };
        await prompt?.(p, request);
        return { sessionId, text: '확인했어.' };
      },
      async remove() {},
      async close() { live = false; }
    };
  };
  const engine = createOpenCodeEngine({
    ...deps, dir, transports: { cli: stub, server: stub }, reap: async () => false,
    locate: () => { stats.probes += 1; return stats.installed ? 'opencode.exe' : null; },
    run: async () => ({ out: '2.2.7' })
  });
  t.after(async () => { await engine.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { engine, stats, run: (text, feedIds, clip) => engine.run({ text, feedIds, clip, send: deps.send }) };
}

module.exports = { setup, setupEngine };
