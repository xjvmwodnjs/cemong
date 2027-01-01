'use strict';
// 동료 기능을 앱의 부품(설정, 팀 폴더나 저장 서버, 비밀값 보관, 말풍선, 절전)에 잇는다. main.js는 이 함수 하나만 부른다.
// 우편함은 팀 보관함과 같은 곳을 쓴다. 자리가 바뀌면 허락한 주제와 기억한 열쇠도 따로 두어, 다른 팀에 알려 주는 일이 없게 한다.
const path = require('node:path');
const { createHash } = require('node:crypto');
const { openPost } = require('./post');
const { makeKeys, isKeys } = require('./seal');
const { createShare } = require('./share');
const { createPeers } = require('./service');
const { createLeaving } = require('./leave');
const { createOffers } = require('./offer');
const { createBox } = require('../features/box');
const { aliasOf } = require('../team/alias');
const { josa } = require('../josa');
const { only } = require('../integrations/ledgerCall');

const EVERY = 10000; // 온 쪽지를 보는 사이. 저마다 조금씩 어긋나게 돈다
const SLOWEST = 5 * 60000; // 끊겨 있을 때 가장 뜸한 사이
const DIGEST = 30 * 60000; // 대신 알려 준 일은 이 사이에 한 번만 모아서 말한다
const short = (v, n = 30) => { const s = [...String(v).replace(/\s+/g, ' ')]; return s.length > n ? `${s.slice(0, n).join('')}…` : s.join(''); };

// secrets: 이 PC의 개인 열쇠를 두는 곳   power: { block(), release(id), onBattery() } 자리를 비운 동안 PC가 잠들지 않게 할 때 쓴다
// ledger: 과제 장부(ledger/setup.js). 내가 적은 기록과 조직을 여기서 본다
function createPeersApp({ store, getConfig, policy = () => ({}), integrations, secrets, bus, notify = () => {}, ledger = null, power = null, watching = () => false, now = () => new Date(), every = EVERY, offerWait }) {
  const NONE = { key: '', scope: '', peers: null };
  let current = NONE;
  let keys = null;
  let timer = null;
  let soon = null;
  let fails = 0;
  let closed = false;
  let started = false;
  let locked = false; // 화면이 잠겨 있으면 말을 걸지 않고 모아 둔다
  let held = { gave: 0, ask: [], answer: [] };
  let told = 0;
  let awake = null;

  function place() {
    const c = getConfig();
    if (c.capabilities.peers !== true) return { off: true, why: '동료 기능이 꺼져 있어.' };
    if (c.capabilities.team !== true) return { why: '팀 기능이 꺼져 있어. 설정에서 켜 줘.' };
    if (c.ledger.store === 'api') {
      const info = integrations.ledger.info();
      return info ? { key: `api\n${info.key}`, kind: 'api', open: () => openPost({ kind: 'api', call: only(integrations.ledger, info.key), where: info.label }) } : { why: '과제 장부로 쓰는 사내 연결이 없어. 설정 → 사내 연결을 확인해 줘.' };
    }
    return c.team.dir ? { key: `folder\n${path.resolve(c.team.dir).toLowerCase()}`, kind: 'folder', dir: c.team.dir, open: () => openPost({ kind: 'folder', dir: c.team.dir }) } : { why: '팀 폴더가 아직 연결 안 됐어. 설정에서 팀 폴더를 골라 줘.' };
  }
  // 전에 쓰던 우편함. 서버는 지금 이어진 것이 바로 그 서버일 때만 닿는다
  const near = ({ kind, key }) => kind === 'folder' || key === `api\n${integrations.ledger.info()?.key}`;
  const formerPost = ({ kind, key, dir }) => (kind === 'folder' ? openPost({ kind, dir }) : openPost({ kind, call: only(integrations.ledger, key.slice(4)), where: '전에 쓰던 서버' }));
  const leaving = createLeaving({ store, open: formerPost, near, now, onChange: () => changed() });
  const spotOf = (p) => ({ key: p.key, kind: p.kind, ...(p.dir ? { dir: p.dir } : {}), id: getConfig().user.id });
  function getKeys() {
    const id = getConfig().user.id;
    if (keys?.id === id) return keys;
    try { const saved = JSON.parse(secrets.getNamed('(peers)', id) || 'null'); if (isKeys(saved)) { keys = { ok: true, id, keys: saved }; return keys; } } catch { /* 깨졌으면 새로 만든다 */ }
    const made = makeKeys();
    const r = secrets.setNamed('(peers)', id, JSON.stringify(made));
    if (!r.ok) return { ok: false, error: '이 PC에서 암호화 저장을 못 써서 동료 기능을 쓸 수 없어.' }; // 열쇠를 맨글로 두지 않는다
    keys = { ok: true, id, keys: made };
    return keys;
  }
  const changed = () => { if (!soon && !closed) soon = setTimeout(() => { soon = null; bus.emit('data', { kind: 'peers' }); }, 120); };

  // ── 말풍선 ──
  const quiet = () => locked || getConfig().pet.dnd;
  const team = () => ledger?.org() || null;
  const offers = createOffers({ share: () => current.peers?.share || null, team, ledger: () => ledger?.get() || null, getConfig, notify, quiet: () => quiet() || watching(), now, wait: offerWait });
  function tell() {
    if (!quiet()) offers.tell();
    const { gave, ask, answer } = held;
    if (quiet() || (!gave && !ask.length && !answer.length)) return;
    held = { gave: 0, ask: [], answer: [] };
    if (watching()) return; // 동료 화면을 보고 있으면 거기에 바로 보인다
    if (answer.length) {
      const [a] = answer;
      notify({ event: 'news', ttlMs: 30000, actions: [{ id: `open_peers:sent:${a.id}`, label: '볼래' }],
        text: answer.length > 1 ? `동료들한테서 답이 ${answer.length}개 왔어!` : `${a.alias}한테서 답이 왔어! "${short(a.q)}"` });
    }
    if (ask.length) {
      const [g] = ask;
      notify({ event: 'news', ttlMs: 40000, actions: [{ id: `open_peers:got:${g.id}`, label: '답할래' }],
        text: ask.length > 1 ? `동료 질문 ${ask.length}개가 너를 기다려.` : `${g.alias}${josa(g.alias, '이', '가')} 물어봤어. "${short(g.q)}"` });
    }
    if (gave) { told = +now(); notify({ event: 'news', ttlMs: 12000, actions: [{ id: 'open_peers:got:', label: '볼래' }], text: `동료가 물어봐서 네가 허락해 둔 자료로 ${gave}번 답해 줬어.` }); }
  }
  const onAnswer = (rec, t) => { held.answer.push({ id: rec.id, q: rec.q, alias: t.alias }); tell(); };
  const onAsk = (g) => { held.ask.push(g); tell(); };
  const onGave = () => { held.gave += 1; if (+now() - told > DIGEST) tell(); };

  function parts() {
    if (closed) return current;
    const want = place();
    if ((want.key || '') === current.key) return current;
    const old = current;
    current = NONE;
    if (old.peers) void leaving.leave(old.spot, () => old.peers.withdraw()); // 끄거나 자리를 옮기면 있던 곳의 명함과 묶음을 거둔다. 끊겨 있으면 이어질 때까지 다시 한다
    if (!want.key) return current;
    const scope = createHash('sha256').update(want.key).digest('hex').slice(0, 12);
    const post = want.open();
    const kv = { get: (k, d) => store.kv.get(`peers:${scope}:${k}`, d), set: (k, v) => store.kv.set(`peers:${scope}:${k}`, v) };
    const share = createShare({ store, getConfig, policy, ledger: () => ledger?.get() || null, team, box: createBox({ store, feature: `peers-${scope}`, now }), onChange: () => { current.peers?.restock(); changed(); hurry(1500); } });
    const spot = spotOf(want);
    current = { key: want.key, scope, spot, peers: createPeers({ getPost: () => post, after: leaving.back(spot), getKeys, kv, share, getConfig, now, onChange: changed, onAnswer, onAsk, onGave }) };
    fails = 0;
    return current;
  }
  const get = () => parts().peers;
  // 과제 기록이 바뀌면 맡겨 둔 묶음도 다시 만든다
  bus.on?.('data', (p) => { if (p?.kind === 'ledger' && current.peers?.share.records()) current.peers.restock(); if (p?.kind === 'ledger' && team()?.on()) changed(); });

  // 자리를 비워도 답할 수 있게 PC가 저절로 잠들지 않게 한다. 전원이 꽂혀 있을 때만, 화면은 꺼져도 된다.
  function keepAwake() {
    const want = Boolean(!closed && power && getConfig().peers.awake === true && parts().peers && !power.onBattery());
    if (want && awake === null) awake = power.block();
    if (!want && awake !== null) { power.release(awake); awake = null; }
  }
  async function tick() {
    clearTimeout(timer);
    timer = null;
    if (closed) return;
    let r = null;
    try { r = await get()?.tick(); } catch (error) { console.error('[peers]', error.message); r = { ok: false }; }
    try { keepAwake(); if (r) tell(); } catch (error) { console.error('[peers]', error.message); }
    fails = r && !r.ok && !r.off && !r.conflict ? fails + 1 : 0;
    // 꺼져 있으면 일정을 잡지 않는다. 설정이 바뀌면 settingsChanged가 다시 돌린다.
    if (!closed && r) hurry(Math.min(SLOWEST, every * 2 ** Math.min(fails, 5)) * (0.85 + Math.random() * 0.3), true);
  }
  function hurry(ms, later = false) { if (closed || !started) return; if (timer && later) return; clearTimeout(timer); timer = setTimeout(tick, ms); }

  function status() {
    const peers = get();
    const want = place();
    const c = getConfig();
    const base = { alias: aliasOf(c), look: c.pet.character, reply: c.peers.reply, awake: c.peers.awake, autostart: c.app.autostart, store: c.ledger.store };
    const [left, stranded] = [leaving.left(), leaving.stranded()]; // 전에 쓰던 우편함에서 아직 못 거둔 것, 서버를 바꿔 이제 닿을 길이 없는 것
    return peers ? { ...base, left, stranded, place: current.scope, ...peers.status() } : { ...base, left, stranded, on: false, off: want.off === true, why: want.why, waiting: 0, fresh: 0 };
  }
  return {
    get, status, why: () => place().why || '',
    place: () => parts().scope, // 지금 우편함의 이름표. 화면이 보고 있던 것과 같은지 볼 때 쓴다
    start(delay = 9000) { started = true; hurry(delay); leaving.start(); },
    settingsChanged() { if (!closed) { parts().peers?.restock(); keepAwake(); hurry(300); changed(); } },
    // 자료가 들어오거나(feed) 지워지면(없음) 맡겨 둔 묶음을 다시 만든다.
    fed(feed) { try { const p = current.peers; if (p && (!feed || p.share.touches(feed))) p.restock(); if (p && feed) offers.see(feed.id); } catch (error) { console.error('[peers]', error.message); } },
    made(ids) { try { for (const id of ids) offers.see(`rec:${id}`); } catch (error) { console.error('[peers]', error.message); } }, // 내가 과제 기록을 적었다
    press: (value) => offers.press(value),
    team,
    // 절전에서 깨어나면 그물이 이어질 틈을 조금 두고 바로 본다.
    resumed() { fails = 0; hurry(4000); },
    leaving,
    powerChanged: keepAwake,
    locked() { locked = true; },
    unlocked() { locked = false; tell(); },
    // 내 PC의 자료를 모두 지운 바로 다음에 부른다. 부르는 순간 하던 일이 멈춰, 읽는 중이던 질문이 비운 저장소에 도로 적히지 않는다
    async wipe() { const old = current; current = NONE; keys = null; held = { gave: 0, ask: [], answer: [] }; leaving.keep(); if (old.peers) await leaving.leave(old.spot, () => old.peers.withdraw()); },
    close() { closed = true; offers.close(); leaving.close(); clearTimeout(timer); clearTimeout(soon); if (awake !== null) { power.release(awake); awake = null; } }
  };
}
module.exports = { createPeersApp };
