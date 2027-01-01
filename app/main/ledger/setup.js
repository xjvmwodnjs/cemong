'use strict';
// 과제 장부를 앱의 부품(설정, 팀 폴더, 사내 연결, 말풍선)에 잇는다. main.js는 이 함수 하나만 부른다.
// 저장소가 바뀌면 사본도 다른 파일을 쓴다. 다른 팀의 기록이나 아직 못 보낸 내 기록이 섞이지 않게 하려는 것이다.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { openCache } = require('./cache');
const { openStorage } = require('./storage');
const { createLedger, aliasOf } = require('./service');
const { createBasket } = require('./basket');
const { letterOf, word } = require('./letters');
const { createOrg } = require('./org');
const { createInvite } = require('./invite');
const { only } = require('../integrations/ledgerCall');

const NO_TEAM = '팀 폴더가 아직 연결 안 됐어. 설정에서 팀 폴더를 골라 줘.';
const NO_API = '과제 장부로 쓰는 사내 연결이 없어. 설정 → 사내 연결을 확인해 줘.';
const MAX_WAIT_MIN = 30;

function createLedgerApp({ dir, store, getConfig, policy = () => ({}), integrations, bus, notify = () => {}, getClient, emit = () => {}, onMade = () => {}, version = '', now = () => new Date() }) {
  const root = path.join(dir, 'ledger');
  const NONE = { key: '', ledger: null, basket: null, org: null };
  let current = NONE;
  const retired = new Set(); // 저장소를 바꾸면 하던 일을 마친 뒤 닫는다
  let timer = null;
  let soon = null;
  let fails = 0;
  let closed = false;

  // 지금 설정이 가리키는 저장소. 고를 수 없으면 이유(why)를 준다.
  function place() {
    const c = getConfig();
    if (c.capabilities.team !== true) return { why: '팀 기능이 꺼져 있어. 설정에서 켜 줘.' };
    if (c.ledger.store === 'api') {
      const info = integrations.ledger.info();
      const call = info && only(integrations.ledger, info.key);
      return info ? { key: `api\n${info.key}`, call, open: () => openStorage({ kind: 'api', call, where: info.label }) } : { why: NO_API };
    }
    return c.team.dir ? { key: `folder\n${path.resolve(c.team.dir).toLowerCase()}`, open: () => openStorage({ kind: 'folder', dir: getConfig().team.dir }) } : { why: NO_TEAM };
  }

  const kvFor = (name) => ({ get: (k, d) => store.kv.get(`${k}:${name}`, d), set: (k, v) => store.kv.set(`${k}:${name}`, v) });
  // 한꺼번에 바뀐 것은 화면에 한 번만 알린다.
  const changed = () => { if (!soon && !closed) soon = setTimeout(() => { soon = null; bus.emit('data', { kind: 'ledger' }); }, 150); };
  function retire(old) {
    if (!old.ledger) return;
    const job = old.ledger.idle().catch(() => {}).then(() => { try { old.ledger.close(); } catch { /* 이미 닫힘 */ } retired.delete(job); });
    retired.add(job);
  }
  function parts() {
    if (closed) return current;
    const want = place();
    if ((want.key || '') === current.key) return current;
    retire(current);
    if (!want.key) { current = NONE; return current; }
    const name = createHash('sha256').update(want.key).digest('hex').slice(0, 12);
    fs.mkdirSync(root, { recursive: true });
    const cache = openCache(path.join(root, `${name}.db`));
    const storage = want.open();
    const org = want.call ? createOrg({ call: want.call, cache, alias: () => aliasOf(getConfig()), me: () => getConfig().user.id, onChange: changed, say: sayOrg, version }) : null;
    const ledger = createLedger({ cache, getStorage: () => storage, getConfig, policy, kv: kvFor(name), now, onChange: changed, onLetters: tell, onMade, org });
    current = { key: want.key, ledger, org, basket: createBasket({ cache, ledger, store, getConfig, getClient, onChange: changed }) };
    fails = 0;
    return current;
  }
  const get = () => parts().ledger;

  function tell(letters) {
    emit('ledger_letter', { letters });
    const { text, id, kind } = letterOf(getConfig(), letters);
    if (!getConfig().pet.dnd) notify({ event: kind === 'thank' ? 'cheer' : 'news', text, ttlMs: 20000, actions: [{ id: `open_record:${id}`, label: '볼래' }] });
  }

  const sayOrg = ({ open, ...bubble }) => { if (getConfig().pet.dnd) return false; notify({ event: 'news', ttlMs: 20000, ...bubble, actions: open ? [{ id: open === 'manage' ? 'open_manage' : 'open_org', label: '볼래' }] : [] }); return true; };
  // 기록을 맞춘 뒤 내 자리와 보이는 곳도 맞춘다. 못 해도 기록은 그대로다.
  async function match() {
    const { ledger, org } = parts();
    const r = await ledger?.sync();
    const mine = r && !r.off && org ? await org.refresh().catch((error) => console.error('[ledger] 조직', error.message)) : null;
    return mine?.fresh ? ledger.sync() : r; // 옮겨 온 내 기록의 주인이 방금 확인됐다. 바로 받아 온다
  }

  async function tick() {
    clearTimeout(timer);
    if (closed) return;
    let r = null;
    try { r = await match(); } catch (error) { console.error('[ledger]', error.message); }
    fails = r && !r.ok && !r.off ? fails + 1 : 0;
    // 저장소가 끊겨 있으면 점점 뜸하게 본다. 팀 전체가 같은 순간에 몰리지 않게 조금씩 어긋나게 한다.
    const minutes = Math.min(MAX_WAIT_MIN, getConfig().ledger.everyMin * 2 ** Math.min(fails, 4));
    if (!closed) timer = setTimeout(tick, minutes * 60000 * (0.85 + Math.random() * 0.3));
  }

  function status() {
    const ledger = get();
    const base = { alias: aliasOf(getConfig()), me: getConfig().user.id, store: getConfig().ledger.store };
    return ledger ? { ...base, ...ledger.status(), basket: parts().basket.count() } : { ...base, on: false, why: place().why, waiting: 0, basket: 0 };
  }
  const app = {
    get, key: () => parts().key, // 지금 저장소의 이름표. 승인한 뒤 저장소가 바뀌었는지 볼 때 쓴다
    basket: () => parts().basket, status, word: (kind, values) => word(getConfig(), kind, values),
    start(delay = 6000) { timer = setTimeout(tick, delay); },
    sync: async () => (get() ? match() : { ok: false, off: true, error: place().why }),
    // 조직별로 나눠 보기. 공유 폴더를 쓰는 팀에는 없다
    org: () => parts().org,
    // 먹인 자료를 보고 담을 거리를 만든다. 실패해도 자료를 먹이는 일은 그대로 끝난다.
    async feed(feed) { try { const got = await parts().basket?.offer(feed); if (got) emit('ledger_offer', got); return got; } catch (error) { console.error('[ledger] 담을 거리', error.message); return null; } },
    forgetFeed(id) { parts().basket?.dropFeed(id); changed(); },
    forgetGone() { try { parts().basket?.dropGone(); changed(); } catch (error) { console.error('[ledger] 담을 거리 정리', error.message); } },
    // 내 PC의 사본을 모두 지운다. 팀 저장소에 올린 기록은 그대로 남으므로, 거두려면 먼저 eraseMine을 쓴다.
    async wipe() {
      const old = current;
      current = NONE;
      retire(old);
      await Promise.all(retired);
      fs.rmSync(root, { recursive: true, force: true });
      changed();
    },
    async close() { if (closed) return; closed = true; clearTimeout(timer); clearTimeout(soon); retire(current); current = NONE; await Promise.all(retired); }
  };
  return Object.assign(app, { invite: createInvite({ ledger: app, integrations }) }); // 대화창에 붙여 넣은 초대장
}
module.exports = { createLedgerApp };
