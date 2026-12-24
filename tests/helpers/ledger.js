'use strict';
// 과제 장부 시험용: 임시 공유 폴더 하나를 여러 사람이 함께 쓰는 것처럼 만든다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { openStore } = require('../../app/main/store/db');
const { DEFAULTS } = require('../../app/main/config');
const { createLedgerApp } = require('../../app/main/ledger/setup');
const { openCache } = require('../../app/main/ledger/cache');
const { createLedger } = require('../../app/main/ledger/service');
const { openStorage } = require('../../app/main/ledger/storage');

function memoryKv() {
  const map = new Map();
  return { get: (k, d) => (map.has(k) ? structuredClone(map.get(k)) : d), set: (k, v) => { map.set(k, structuredClone(v)); } };
}
function makeTeam(t, { start = '2026-12-24T09:00:00' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-ledger-'));
  const clock = { at: new Date(start).getTime(), days(n) { this.at += n * 86400000; }, now: () => new Date(clock.at) };
  const people = [];
  t.after(() => { for (const p of people) p.ledger.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  function person(id, { alias = '', name = '', policy = {}, storage, file = ':memory:' } = {}) {
    const config = { user: { id, name, nickname: '' }, team: { dir, alias } };
    const letters = [];
    const changes = [];
    const box = { offline: false };
    const real = storage || openStorage({ kind: 'folder', dir });
    const down = () => { throw new Error('연결이 끊겼어.'); };
    const line = Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? (...a) => (box.offline && k !== 'check' ? down() : v(...a)) : v]));
    const cache = openCache(file);
    const ledger = createLedger({ cache, getStorage: () => line, getConfig: () => config, policy: () => policy, kv: memoryKv(), now: clock.now, onLetters: (l) => letters.push(...l), onChange: (c) => changes.push(c) });
    const p = { id, ledger, cache, config, letters, changes, box, storage: line };
    people.push(p);
    return p;
  }
  const files = () => { const root = path.join(dir, 'ledger', 'log'); return fs.existsSync(root) ? fs.readdirSync(root).flatMap((a) => fs.readdirSync(path.join(root, a)).map((f) => path.join(root, a, f))) : []; };
  return { dir, clock, person, files, raw: () => files().map((f) => fs.readFileSync(f, 'utf8')).join('') };
}
// 앱에 이어 붙인 모양(createLedgerApp)을 통째로 만든다. 설정은 돌려준 config를 바로 고치면 된다.
function makeApp(t, { teamDir, id = 'ua', name = '', alias = '설계 담당', client = { mock: true }, integrations } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-ledger-app-'));
  const store = openStore(path.join(dir, 'cemong.db'));
  const config = structuredClone(DEFAULTS);
  Object.assign(config.user, { id, name });
  Object.assign(config.team, { dir: teamDir, alias });
  const said = [];
  const events = [];
  const bus = new EventEmitter();
  const app = createLedgerApp({ dir, store, getConfig: () => config, integrations: integrations || { ledger: { info: () => null } }, bus, notify: (m) => said.push(m), getClient: () => client, emit: (type, data) => events.push([type, data]) });
  const quit = async () => { await app.close(); try { store.close(); } catch { /* 이미 닫힘 */ } };
  t.after(async () => { await quit(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { app, dir, store, config, said, events, bus, quit, copies: () => (fs.existsSync(path.join(dir, 'ledger')) ? fs.readdirSync(path.join(dir, 'ledger')).filter((f) => f.endsWith('.db')) : []) };
}
module.exports = { makeTeam, makeApp, memoryKv };
