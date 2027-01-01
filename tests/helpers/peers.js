'use strict';
// 팀 폴더 하나를 함께 쓰는 여러 PC를 흉내 낸다. PC마다 저장소와 열쇠가 따로 있다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');
const { openStore } = require('../../app/main/store/db');
const { DEFAULTS } = require('../../app/main/config');
const { createPeersApp } = require('../../app/main/peers/setup');

function memorySecrets() {
  const all = new Map();
  return { all, getNamed: (n, b) => (all.get(n)?.b === b ? all.get(n).v : ''), setNamed: (n, b, v) => { all.set(n, { b, v }); return { ok: true, saved: true }; } };
}
function makeOffice(t, { start = '2026-12-24T09:00:00' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-peers-'));
  const clock = { at: new Date(start).getTime(), days(n) { this.at += n * 86400000; }, minutes(n) { this.at += n * 60000; }, now: () => new Date(clock.at) };
  const all = [];
  t.after(() => { for (const p of all) p.quit(); fs.rmSync(dir, { recursive: true, force: true }); });
  function pc(id, { alias = '', name = '', teamDir = dir, secrets = memorySecrets(), integrations, policy = {}, power, file, watching, ledger, offerWait } = {}) {
    const home = file ? path.dirname(file) : fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-pc-'));
    const store = openStore(path.join(home, 'cemong.db'), { now: clock.now });
    const config = structuredClone(DEFAULTS);
    Object.assign(config.user, { id, name });
    Object.assign(config.team, { dir: teamDir, alias });
    config.capabilities.peers = true;
    const said = [];
    const bus = new EventEmitter();
    const app = createPeersApp({ store, getConfig: () => config, policy: () => policy, integrations: integrations || { ledger: { info: () => null } }, secrets, bus, notify: (m) => said.push(m), power, watching, ledger, offerWait, now: clock.now });
    let live = true;
    const p = { id, app, store, config, said, bus, secrets, home, feed: (title, text) => store.feeds.add({ title, text }), get peers() { return app.get(); }, tick: (o) => app.get().again(o),
      quit(keep = false) { if (live) { live = false; app.close(); store.close(); } if (!keep) fs.rmSync(home, { recursive: true, force: true }); } };
    all.push(p);
    return p;
  }
  const under = (name) => { const at = path.join(dir, 'peers', name); return fs.existsSync(at) ? fs.readdirSync(at, { recursive: true }).map(String).filter((f) => f.endsWith('.json')).map((f) => path.join(at, f)) : []; };
  return { dir, clock, pc, letters: () => under('box'), cards: () => under('cards'), shelves: () => under('shelf'), raw: () => ['box', 'cards', 'shelf'].flatMap(under).map((f) => fs.readFileSync(f, 'utf8')).join('\n') };
}
const quick = { ms: 60, every: 10 };
async function two(t, options = {}) { // 묻는 사람 a, 답하는 사람 b
  const office = makeOffice(t);
  const a = office.pc('ua00000001', { alias: '설계 담당' });
  const b = office.pc('ub00000002', { alias: '공정 담당', name: '김하늘', ...options });
  await b.tick(); await a.tick({ people: 0 }); await b.tick({ people: 0 });
  return { office, a, b };
}
const alpha = (b, extra = {}) => b.peers.share.putTopic({ words: '알파', all: true, ...extra });
const only = (item) => item.to[0];
module.exports = { makeOffice, memorySecrets, quick, two, alpha, only };
