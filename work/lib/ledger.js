'use strict';
// 합격 시험용 팀 보관함. 저장소만 메모리에 있고 장부, 신호등, 담을 거리는 앱의 진짜 코드다. 팀원 한 명("다른 팀원")이 함께 쓴다.
const { openCache } = require('../../app/main/ledger/cache');
const { createLedger } = require('../../app/main/ledger/service');
const { createBasket } = require('../../app/main/ledger/basket');
const { createHash } = require('node:crypto');

function memoryStorage() {
  const files = new Map();
  let info = null;
  const of = (name) => files.get(name) || Buffer.alloc(0);
  const tag = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
  return {
    id: 'memory', where: '시험용',
    async check() { return { ok: true }; },
    async list({ from = '' } = {}) { return [...files].filter(([name]) => name.slice(-13, -6) >= from).map(([name, b]) => ({ name, size: b.length, tag: tag(b) })); },
    async read(name, from = 0) { return of(name).subarray(from); },
    async append(name, bytes, at) { if (of(name).length !== at) return { ok: false, moved: true }; files.set(name, Buffer.concat([of(name), bytes])); return { ok: true, size: of(name).length }; },
    async replace(name, bytes, old) { if (tag(of(name)) !== old) return { ok: false, moved: true }; files.set(name, Buffer.from(bytes)); return { ok: true, tag: tag(bytes) }; },
    async readInfo() { return info; },
    async writeInfo(text) { info = text; }
  };
}
const memoryKv = () => { const map = new Map(); return { get: (k, d) => (map.has(k) ? structuredClone(map.get(k)) : d), set: (k, v) => { map.set(k, structuredClone(v)); } }; };

// given.projects: [{ name, customer, goal, due, stage, follow, at, records: [{ kind, title, text, due, was, status, mine, at }] }]. ended: 끝난 날
// given.basket: [{ title, text }] (글에 과제 이름이 들어 있어야 담을 거리가 된다)
function createTestLedger({ given, store, getConfig, now, addFeed, setClock }) {
  const storage = memoryStorage();
  const open = (config) => { const cache = openCache(':memory:'); return { cache, ledger: createLedger({ cache, getStorage: () => storage, getConfig: config, kv: memoryKv(), now }) }; };
  const mine = open(getConfig);
  const other = open(() => ({ ...getConfig(), user: { id: 'other-member', name: '', nickname: '' }, team: { ...getConfig().team, alias: '다른 팀원' } }));
  const basket = createBasket({ cache: mine.cache, ledger: mine.ledger, store, getConfig });
  const must = (r, what) => { if (!r.ok) throw new Error(`시험 상황(given)의 ${what}: ${r.error}`); return r; };
  return {
    get: () => mine.ledger, basket: () => basket,
    async fill() {
      const start = now();
      for (const { records = [], follow = false, at, ended, ...p } of given.projects || []) {
        setClock(at || new Date(+start - 7 * 86400000));
        const { id } = must(await mine.ledger.addProject(p), `과제 '${p.name}'`);
        mine.ledger.follow(id, follow);
        await other.ledger.sync();
        for (const { mine: own = true, at: when, status, was, ...r } of records) {
          setClock(when || at || new Date(+start - 86400000));
          const by = own ? mine.ledger : other.ledger;
          const made = must(await by.addRecord({ project: id, kind: 'progress', ...r, ...(was ? { due: was } : {}) }), `기록 '${r.title}'`);
          if (was) must(await by.setRecord(made.id, { due: r.due }), `기록 '${r.title}'의 기한`);
          if (status === 'done') must(await by.setRecord(made.id, { status }), `기록 '${r.title}'`);
        }
        if (ended) { setClock(ended); must(await mine.ledger.setProject(id, { stage: 'done' }), `과제 '${p.name}'의 끝난 날`); }
      }
      setClock(start);
      must(await mine.ledger.sync(), '맞추기');
      for (const f of given.basket || []) if (!await basket.offer(addFeed(f))) throw new Error(`시험 상황(given)의 담을 거리 '${f.title}': 글에 과제 이름을 넣어 줘.`);
    },
    close() { mine.ledger.close(); other.ledger.close(); }
  };
}
module.exports = { createTestLedger, memoryStorage };
