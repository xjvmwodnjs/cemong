'use strict';
// 과제 장부 시험용: 임시 공유 폴더 하나를 여러 사람이 함께 쓰는 것처럼 만든다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
module.exports = { makeTeam, memoryKv };
