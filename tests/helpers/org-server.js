'use strict';
// 조직을 켠 사내 Flask 서버 하나와, 거기에 이어진 여러 사람의 PC. tests/org-server.test.js와 tests/org-lead.test.js가 쓴다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PYTHON, scene, python, startFlask } = require('./flask');
const { ledgerConnection } = require('../../scripts/fake-storage');
const { callApi } = require('../../app/main/integrations/httpApi');
const { openCache } = require('../../app/main/ledger/cache');
const { openStorage } = require('../../app/main/ledger/storage');
const { createLedger } = require('../../app/main/ledger/service');
const { createOrg } = require('../../app/main/ledger/org');

const flask = (name, run) => test(name, { skip: !PYTHON && 'CEMONG_FLASK_PYTHON이 없어 건너뜀' }, run);
const RAW = { auth: { type: 'proxy' }, managers: ['hq'] };
const PEOPLE = '로그인,그룹,파트,역할\nga1,1그룹,A파트,담당자\nga2,1그룹,A파트,과제담당자\nga9,1그룹,A파트,파트장\ngb1,1그룹,B파트,담당자\ng19,1그룹,,그룹장\ngc1,2그룹,C파트,담당자\nboss,,,팀장\nstaff,,,스태프\n';

// 서버 하나와, 거기에 이어진 PC들
async function open(t, { people = PEOPLE, on = true, raw: set = {} } = {}) {
  const at = scene(t);
  const state = { dir: at.dir, file: path.join(at.dir, 'config.json'), data: path.join(at.dir, 'data'), s: null };
  const start = async () => { state.s = await startFlask({ ...RAW, ...set }, at.dir); state.url = `http://127.0.0.1:${state.s.port}`; };
  const stop = async () => { const s = state.s; state.s = null; await s?.close(); };
  at.onStop(stop);
  await start();
  const cli = (...args) => python(state.file, 'org', ...args);
  const turnOn = async () => {
    await stop();
    const said = cli('on', '공정팀');
    if (people) { fs.writeFileSync(path.join(at.dir, '명단.csv'), people); cli('people', path.join(at.dir, '명단.csv')); }
    await start();
    return said;
  };
  if (on) await turnOn();
  const pcs = new Map();
  function pc(login, id = `u-${login}`) {
    if (pcs.has(login)) return pcs.get(login);
    const cache = openCache(':memory:');
    const kv = new Map();
    const config = { user: { id, name: '' }, team: { alias: `${login} 담당` } };
    const call = async (name, args) => { const entry = { ...ledgerConnection(`${state.url}/api/v1`), purpose: 'ledger', headers: { 'x-remote-user': login } }; return (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value; };
    const storage = openStorage({ kind: 'api', call });
    const said = [];
    const org = createOrg({ call, cache, alias: () => config.team.alias, me: () => id, say: (b) => said.push(b.text) });
    const ledger = createLedger({ cache, getStorage: () => storage, getConfig: () => config, kv: { get: (k, d) => (kv.has(k) ? kv.get(k) : d), set: (k, v) => kv.set(k, v) }, org, waitMs: 20000 });
    at.onStop(async () => { await ledger.idle(); ledger.close(); });
    const me = {
      login, id, cache, org, ledger, call, said, config,
      sync: async () => { const r = await ledger.sync(); await org.refresh(); return r; },
      sees: async () => { const r = await me.sync(); assert.equal(r.ok, true, r.error); return ledger.projects().map((p) => p.name).sort(); },
      make: async (name, place) => { const r = await ledger.addProject({ name, place }); assert.deepEqual([r.ok, r.verified], [true, true], r.error || r.note); await org.refresh(); return r.id; },
      note: async (project, title) => { const r = await ledger.addRecord({ project, kind: 'progress', title, text: title }); return r; },
      titles: (project) => (ledger.open(project)?.records || []).map((r) => r.title).sort()
    };
    pcs.set(login, me);
    return me;
  }
  const raw = async (login, method, where, body) => { const r = await fetch(`${state.url}/api/v1${where}`, { method, headers: { 'x-remote-user': login, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  return Object.assign(state, { start, stop, cli, turnOn, pc, raw });
}
const unitOf = (me, name) => me.org.view().units.find((u) => u.name === name).id;
module.exports = { flask, open, unitOf };
