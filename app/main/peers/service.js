'use strict';
/* 동료 CE몽과 묻고 답하기. 우편함(post/)에 봉한 쪽지(seal.js)를 넣고 꺼낸다.
     묻는 쪽   ask → 쪽지를 보냄 → 답이 오면 onAnswer. 상대 PC가 꺼져 있으면 맡겨 둔 묶음에서 먼저 찾고, 쪽지는 켜질 때 읽힌다
     답하는 쪽 받은 질문 → 주인이 허락한 것에서 찾기(share.js) → 있으면 바로 답, 없으면 주인에게 묻기(onAsk)
   답하는 쪽은 AI를 쓰지 않는다. 질문은 찾을 낱말로만 쓰이므로 질문에 적힌 지시로 이 PC가 움직이는 일이 없다.
   누가 언제 켜져 있는지는 적지 않는다. 사람마다 물은 수는 하루 상한을 지키려고 그날만 이 PC에서 세고, 보여 주지 않는다. */
const { randomUUID, createHash } = require('node:crypto');
const { writeCard, checkNumber, sealLetter, openLetter, sealShelf, openShelf } = require('./seal');
const { letterName, parseLetter, LIMITS } = require('./post');
const { pool } = require('../ledger/storage/folder');
const { createPeople } = require('./people');
const { createHistory, createRoom, DAILY } = require('./history');
const { createLife, OFF } = require('./life');
const { search, terms } = require('./share');
const { aliasOf } = require('../team/alias');
const { privateError } = require('../team/redact');
const { localDay } = require('../localTime');

const DAY = 86400000;
const KEEP = 30; // 묻고 답한 기록을 두는 날
const CAP = { ...DAILY, wide: 200, turn: 60 }; // 하루에 받는 질문, 한 번에 묻는 사람, 한 번에 읽는 쪽지
const LATE = { wide: 1, one: 14 }; // 이만큼(날) 지나도 안 읽힌 질문은 거두고, 못 보냈던 것은 이제 보내지 않는다
const FINAL = ['found', 'no']; // 더 기다릴 것이 없는 답
const DONE = [...FINAL, 'passed', 'full', 'limit', 'gone', 'changed'];
const STUCK = { gone: '물어본 사람이 동료 기능을 꺼 뒀어. 다시 켜면 그때 전할게.', full: '물어본 사람의 우편함이 가득 찼어. 자리가 나면 전할게.', changed: '물어본 사람의 확인 번호가 바뀌었어. 동료 화면에서 본인이 맞는지 확인하면 전할게.' };
const sha = (v) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const itemsOf = (v) => (Array.isArray(v) ? v : []).slice(0, 6).map((i) => ({ title: text(i?.title, 120), text: text(i?.text, 1700), day: text(i?.day, 10) })).filter((i) => i.text);

// after: 이 자리에서 전에 두고 온 것을 거두는 중이면 그것이 끝날 때까지 기다린다
function createPeers({ getPost: rawPost, getKeys, kv: rawKv, share, getConfig, after = null, now = () => new Date(), onChange = () => {}, onAnswer = () => {}, onAsk = () => {}, onGave = () => {} }) {
  const { over, job, getPost, kv, end } = createLife({ getPost: rawPost, kv: rawKv });
  const me = () => getConfig().user.id;
  const people = createPeople({ getPost, kv, me, now });
  const { sent, got, add, change, drop, find: seek, full } = createHistory({ kv, onChange: () => { if (!over()) onChange(); } });
  const room = createRoom({ kv, now, full });
  const strangers = new Map(); // 명함이 없는 사람의 쪽지 → 처음 본 때
  const later = new Map(); // 받을 수 없다는 말을 아직 못 전한 질문 → 다시 볼 때
  const waiters = new Set(); // 지금 화면이나 대화에서 답을 기다리는 질문
  let conflict = false;
  let lost = false; // 누가 우편함을 비우거나 옛 명함을 도로 갖다 놓았다
  let error = '';
  let at = '';
  let turn = 1; // 허락이나 자료가 바뀔 때마다 하나씩 는다
  let stocked = 0; // 맡겨 둔 묶음에 담은 turn. 만드는 사이에 또 바뀌었으면 둘이 달라 다시 만든다
  let missed = false; // 맡겨 둔 묶음이 내가 아는 명함과 달랐다. 명함을 다시 읽는다
  let busy = null;

  const restock = () => { turn += 1; };
  const settled = async () => { if (after) { await after; after = null; } };
  const find = (id) => seek('sent', id);
  const targets = (id, patchOf) => { const rec = find(id); return rec && change('sent', id, { to: rec.to.map((t) => ({ ...t, ...patchOf(t) })) }); };
  const expired = (rec) => +now() - Date.parse(rec.at) > (rec.wide ? LATE.wide : LATE.one) * DAY;
  const target = (rec, id, patch) => targets(rec.id, (t) => (t.peer === id ? patch : {}));

  async function publish(post, keys, force = false) {
    const c = getConfig();
    const card = { alias: aliasOf(c), notes: share.notes().map((n) => ({ id: n.id, title: n.title, text: n.text, day: localDay(n.updatedAt) })), shelf: kv.get('shelf', {}).mark || '', look: c.pet?.character || '' };
    const mark = sha({ card, sign: keys.sign.open });
    const old = kv.get('mine', null);
    const day = localDay(now().toISOString());
    // 날짜는 30일에 한 번만 바꾼다. 날마다 바꾸면 누가 언제 PC를 켰는지 보인다.
    if (!force && !lost && old?.mark === mark && Date.parse(day) - Date.parse(old.day) < 30 * DAY) return;
    const count = Math.max((old?.turn || 0) + 1, Math.floor(+now() / 1000));
    await post.putCard(me(), writeCard(keys, { id: me(), turn: count, day, ...card }));
    kv.set('mine', { mark, turn: count, day, sign: keys.sign.open });
    lost = false;
  }
  // 내 번호의 명함이 다른 열쇠로 바뀌어 있으면 다른 PC에서도 이 번호를 쓰는 것이다. 서로 덮어쓰지 않게 이쪽이 멈춘다.
  async function look(maxAge) {
    const moved = await people.refresh(maxAge);
    const mine = kv.get('mine', null);
    if (mine && moved !== null) { // 방금 읽은 것으로만 따진다. 전에 읽어 둔 것은 그 뒤에 내가 새로 쓴 명함보다 옛것이다
      const own = people.own();
      conflict = Boolean(own && own.sign !== mine.sign);
      lost = !own || (!conflict && own.turn !== mine.turn);
      if (lost && kv.get('shelf', {}).plain) { kv.set('shelf', {}); restock(); } // 명함이 없어졌거나 옛것이면 맡겨 둔 것도 새로 둔다
    }
    if (moved) { restock(); onChange(); }
  }
  async function stock(post, keys) {
    if (stocked === turn) return;
    const [from, old, all] = [turn, kv.get('shelf', {}), people.keysOf()];
    const groups = share.away() && getConfig().peers.reply === 'auto' ? (await share.shelf()).map((g) => ({ cards: g.all ? all : all.filter((p) => g.to.includes(p.id)), docs: g.docs })).filter((g) => g.cards.length) : [];
    if (turn !== from) return; // 모으는 사이에 허락이 바뀌었다. 처음부터 다시 모은다
    const plain = groups.length ? sha(groups.map((g) => [g.cards.map((c) => [c.id, c.seal]), g.docs])) : '';
    if ((old.plain || '') !== plain) {
      const count = Math.floor(+now() / 1000);
      let list = groups;
      let sealed = list.length ? sealShelf(keys, { id: me(), turn: count, groups: list }) : '';
      for (let n = 0; n < 8 && Buffer.byteLength(sealed) > LIMITS.shelf; n += 1) { list = list.map((g) => ({ ...g, docs: g.docs.slice(0, Math.ceil(g.docs.length / 2)) })); sealed = sealShelf(keys, { id: me(), turn: count, groups: list }); }
      await post.putShelf(me(), sealed);
      kv.set('shelf', plain ? { plain, mark: sha(sealed) } : {});
    }
    stocked = from;
  }
  async function lay(post, keys) { // 묶음을 두고, 그 표시가 든 명함을 둔다. 두는 사이에 허락이 바뀌었으면 바로 다시 한다
    for (let n = 0; n < 3 && stocked !== turn; n += 1) await stock(post, keys);
    if (stocked !== turn) { await post.putShelf(me(), ''); kv.set('shelf', {}); } // 자꾸 바뀌어 따라잡지 못했다. 거둔 허락이 담겼을지 모르는 묶음은 치우고 다음 차례에 새로 둔다
    await publish(post, keys);
  }

  const stateOf = (put) => (put === false ? 'gone' : put === 'full' ? 'full' : 'sent'); // 우편함의 put이 돌려준 것
  async function deliver(post, keys) {
    for (const rec of sent()) {
      const list = rec.to.filter((t) => ['queued', 'full'].includes(t.state));
      if (!list.length || expired(rec)) continue;
      const done = new Map();
      try {
        await pool(list, 8, async ({ peer }) => {
          const pin = people.pin(peer);
          if (!pin || pin.next) { done.set(peer, pin ? 'changed' : 'gone'); return; }
          const ok = await post.put(peer, letterName(me(), rec.id), sealLetter(keys, { from: me(), to: pin, id: rec.id, value: { kind: 'ask', q: rec.q, wide: rec.wide, direct: rec.direct, at: rec.at } }), () => !over());
          if (ok !== 'later') done.set(peer, stateOf(ok));
        });
      } finally {
        // 목록에는 있는데 명함이 없다는 것은 막 껐거나, 공유 폴더가 잠깐 못 본 것이다. 목록을 새로 읽어도 없을 때만 끝낸다
        if ([...done.values()].includes('gone')) await look(0).catch(() => {});
        targets(rec.id, (t) => (done.has(t.peer) ? { state: done.get(t.peer) === 'gone' && people.here(t.peer) ? 'queued' : done.get(t.peer) } : {}));
      }
    }
    for (const g of got()) if (g.out && !(g.stuck === 'gone' && !people.here(g.peer))) await hand(post, keys, g.id);
  }
  const sendAnswer = (post, keys, pin, letter, value, still) => post.put(pin.id, letterName(me(), letter), sealLetter(keys, { from: me(), to: pin, id: letter, value: { kind: 'answer', ...value, at: now().toISOString() } }), still);
  const hintsOf = (found) => found.filter((f) => !f.note).map((f) => f.id);
  /* 답 하나를 보낸다. 대신 찾은 답은 글을 적어 두지 않고 보내는 순간의 허락으로 다시 찾는다. 끊긴 사이에 주인이 허락을 거뒀으면 보내지 않고 주인에게 묻는다.
     found: 방금 찾은 것. 찾은 때와 보내는 때 사이에 기다림이 없을 때만 준다 */
  async function hand(post, keys, id, found = null) {
    let g = seek('got', id);
    const pin = g?.out && people.pin(g.peer);
    if (!pin) return;
    if (pin.next) { if (g.stuck !== 'changed') change('got', id, { stuck: 'changed' }); return; }
    const from = turn;
    let items = g.out.items || [];
    if (g.out.by === 'auto') {
      const seen = found || share.find({ question: g.q, who: g.peer, wide: g.wide });
      items = getConfig().peers.reply === 'auto' ? seen.map((f) => f.item) : [];
      if (!items.length && g.wide) { drop('got', (x) => x.id === id); return; }
      if (!items.length) { g = change('got', id, { state: 'waiting', by: '', gave: [], hints: hintsOf(seen), out: { state: 'passed', letter: randomUUID() } }); onAsk(g); }
      else if (sha(items.map((i) => i.title)) !== sha(g.gave)) change('got', id, { gave: items.map((i) => i.title) });
    }
    const { out } = g;
    const put = await sendAnswer(post, keys, pin, out.letter, { re: id, ...out, items }, () => !over() && (out.by !== 'auto' || turn === from));
    if (put === 'later') return; // 놓기 바로 앞에 허락이 바뀌었다. 다음 차례에 바뀐 허락으로 다시 찾는다
    if (seek('got', id)?.out?.letter !== out.letter) return; // 보내는 사이에 주인이 직접 답했다. 그 답은 다음에 나간다
    const stuck = stateOf(put);
    if (stuck !== 'sent') { if (g.stuck !== stuck) change('got', id, { stuck }); return; }
    const done = change('got', id, { out: null, stuck: '' }); // 보낸 글은 남기지 않고 무엇을 알려 줬는지(gave)만 남긴다
    if (out.by === 'auto') onGave(done);
  }

  async function asked(post, keys, pin, id, v) { // 받을 수 없다는 말도 못 전했으면 false
    const q = text(v.q, 1000).trim();
    const when = Date.parse(v.at);
    const age = +now() - when;
    if (!q || !(age > -2 * DAY) || age > (v.wide ? DAY : KEEP * DAY) || got().some((g) => g.id === id)) return;
    if (!room(pin.id)) return v.wide || (await sendAnswer(post, keys, pin, randomUUID(), { re: id, state: 'limit' })) === true;
    const found = v.direct ? [] : share.find({ question: q, who: pin.id, wide: v.wide === true });
    if (v.wide && !found.length) return; // 모두에게 물은 것은 아는 사람만 답하고 주인을 부르지 않는다
    const base = { id, peer: pin.id, alias: pin.alias, q, at: now().toISOString(), wide: v.wide === true, direct: v.direct === true };
    const auto = found.length > 0 && getConfig().peers.reply === 'auto';
    if (auto) add('got', { ...base, state: 'answered', by: 'auto', gave: found.map((f) => f.item.title), out: { state: 'found', by: 'auto', said: '', letter: randomUUID() } });
    else onAsk(add('got', { ...base, state: 'waiting', hints: hintsOf(found), out: { state: 'passed', letter: randomUUID() } }));
    await hand(post, keys, id, auto ? found : null);
  }
  function answered(pin, letter, v) {
    const rec = find(v.re);
    const mine = rec?.to.find((t) => t.peer === pin.id);
    const state = ['found', 'no', 'passed', 'limit'].includes(v.state) ? v.state : '';
    if (!mine || !state || (mine.letters || []).includes(letter) || (FINAL.includes(mine.state) && mine.by === 'person')) return;
    if (FINAL.includes(mine.state) && !FINAL.includes(state)) return; // 늦게 온 "전해 둘게"가 답을 덮지 않게
    const by = v.by === 'person' ? 'person' : 'auto';
    const items = itemsOf(v.items);
    const same = mine.by === 'shelf' && by === 'auto' && sha(items.map((i) => i.title)) === sha((mine.items || []).map((i) => i.title)); // 맡겨 둔 묶음에서 이미 본 것
    const keep = state === 'passed' && mine.items?.length ? {} : { items, said: text(v.said, 3000), by };
    const next = target(rec, pin.id, { state, ...keep, when: now().toISOString(), letters: [...(mine.letters || []), letter].slice(-10) });
    if (!FINAL.includes(state) || same) return;
    if (waiters.has(rec.id)) return;
    change('sent', rec.id, { fresh: true });
    onAnswer(next, next.to.find((t) => t.peer === pin.id));
  }

  async function receive(post, keys) {
    const names = await post.names(me());
    const there = new Set(names);
    for (const seen of [strangers, later]) for (const name of seen.keys()) if (!there.has(name)) seen.delete(name);
    let done = 0; // 아직 못 읽는 쪽지가 앞에 쌓여 있어도 뒤의 것이 밀리지 않게, 치운 것만 센다
    for (const name of names) {
      if (done >= CAP.turn) break;
      if (later.get(name) > +now()) continue;
      const { from, id } = parseLetter(name);
      if (!people.pin(from)) await look(20000);
      let pin = people.pin(from);
      if (!pin) { // 명함보다 쪽지가 먼저 보일 수 있어 한 시간은 둔다
        const first = strangers.get(name) || +now();
        strangers.set(name, first);
        if (+now() - first > 3600000) { await post.drop(me(), name); strangers.delete(name); }
        continue;
      }
      if (pin.next) continue; // 주인이 새 열쇠를 확인하면 그때 읽는다
      const body = await post.read(me(), name);
      let v = body && openLetter(keys, { me: me(), from: pin, id, text: body });
      if (body && !v) { await look(20000); pin = people.pin(from); if (pin.next) continue; v = openLetter(keys, { me: me(), from: pin, id, text: body }); }
      if (v?.kind === 'ask' && (await asked(post, keys, pin, id, v)) === false) { later.set(name, +now() + 600000); continue; } // 질문을 그대로 두고 나중에 다시 본다
      if (v?.kind === 'answer') answered(pin, id, v);
      await post.drop(me(), name);
      done += 1;
    }
    return done;
  }

  // 답을 기다리는 동안, 꺼져 있을 때 읽으라고 맡겨 둔 묶음에서 찾아 본다. 한 번 찾아 본 묶음(tried)은 바뀔 때까지 다시 열지 않는다.
  const open = (t) => ['sent', 'full'].includes(t.state) && !t.items?.length;
  async function fromShelves(post, keys) {
    const list = sent().filter((r) => !r.direct && !(r.wide && +now() - Date.parse(r.at) > DAY) && r.to.some(open));
    if (!list.length) return;
    const known = new Map(people.list().map((p) => [p.id, p])); // 질문과 사람 수만큼 되풀이하지 않게 한 번만 만든다
    for (const rec of list) await fromShelf(post, keys, rec, known);
  }
  async function fromShelf(post, keys, rec, known) {
    if (!terms(rec.q).length) return;
    const list = rec.to.filter(open).map((t) => ({ p: known.get(t.peer), tried: t.tried })).filter(({ p, tried }) => p?.shelf && p.shelf !== tried);
    if (!list.length) return;
    const looked = new Map();
    await pool(list, 6, async ({ p }) => {
      const sealed = await post.shelf(p.id);
      if (!sealed || sha(sealed) !== p.shelf) { missed = true; return; } // 막 새로 맡긴 것이거나, 누가 옛것으로 바꿔 놓은 것
      const items = itemsOf(search(rec.q, openShelf(keys, { me: me(), from: people.pin(p.id), text: sealed }), rec.wide ? 2 : 5));
      looked.set(p.id, { tried: p.shelf, ...(items.length ? { items, by: 'shelf', when: now().toISOString() } : {}) });
    });
    if (!looked.size) return;
    const next = targets(rec.id, (t) => looked.get(t.peer) || {});
    const first = next?.to.find((t) => looked.get(t.peer)?.items);
    if (!first || waiters.has(rec.id)) return;
    change('sent', rec.id, { fresh: true });
    onAnswer(next, first);
  }

  async function prune(post) {
    const day = localDay(now().toISOString());
    if (kv.get('pruned', '') === day) return;
    const before = (days) => new Date(+now() - days * DAY).toISOString();
    const old = (t) => ['queued', 'sent', 'full'].includes(t.state); // queued도 끊기며 들어갔을 수 있다
    for (const rec of sent().filter((x) => expired(x) && x.to.some(old))) { // 모두에게 물은 것은 하루가 지나면 아무도 답하지 않는다
      await pool(rec.to.filter(old), 6, (t) => post.drop(t.peer, letterName(me(), rec.id)));
      targets(rec.id, (t) => (old(t) ? { state: 'late' } : {}));
    }
    for (const name of ['sent', 'got']) drop(name, (x) => x.at < before(KEEP));
    if (kv.get('count', {}).day !== day) kv.set('count', {});
    kv.set('pruned', day);
  }

  // 한 번 도는 일: 명함과 묶음을 맞추고, 보낼 것을 보내고, 온 것을 읽는다. 겹쳐 부르면 하던 것을 함께 기다린다.
  const run = job(async ({ people: maxAge = 600000 } = {}) => {
    await settled();
    const post = getPost();
    const k = getKeys();
    if (!post) return { ok: false, off: true };
    if (!k.ok) { error = k.error; return { ok: false, error }; }
    try {
      await look(missed ? Math.min(maxAge, 60000) : maxAge);
      missed = false;
      if (conflict) { error = ''; return { ok: false, conflict: true }; }
      await lay(post, k.keys);
      await deliver(post, k.keys);
      const n = await receive(post, k.keys);
      await fromShelves(post, k.keys);
      await prune(post);
      if (stocked !== turn) await lay(post, k.keys); // 도는 사이에 거둔 허락을 다음 차례까지 두지 않는다
      if (error) { error = ''; onChange(); }
      at = now().toISOString();
      return { ok: true, letters: n };
    } catch (e) {
      if (over()) return { ok: false, off: true, error: OFF };
      const said = e.message || '우편함에 연결하지 못했어.';
      if (error !== said) { error = said; onChange(); }
      return { ok: false, error };
    }
  });
  const tick = (options) => { busy ||= run(options).finally(() => { busy = null; }); return busy; };
  const again = async (options) => { if (busy) await busy; return tick(options); }; // 방금 바뀐 것까지 담아 새로 돈다
  async function reply(id, patch) { // 주인이 정한 답을 적어 두고 보낸다. 지금 못 전했으면 까닭을 돌려준다
    change('got', id, { ...patch, done: now().toISOString(), stuck: '' });
    const r = await again();
    const left = seek('got', id);
    return { ok: true, ...(left?.out ? { waiting: r.ok ? STUCK[left.stuck] || '' : `${r.error} 이어지면 전할게.` } : {}) };
  }

  return {
    tick, again, people, share,
    find, sent, got,
    // 보내기 전에 실제로 나갈 글을 보여 준다.
    prepare(value) {
      const { text: q, hits } = share.safe(String(value ?? '').slice(0, 1000));
      const no = !q.trim() ? '무엇을 물어볼지 적어 줘.' : privateError('', q);
      return no ? { ok: false, error: no } : { ok: true, q: q.trim(), hits };
    },
    async ask({ to, text: value, direct = false }) {
      const ready = this.prepare(value);
      if (!ready.ok) return ready;
      if (full('sent')) return { ok: false, error: '답을 기다리는 질문이 너무 많아. 이제 필요 없는 것을 지우고 다시 물어봐 줘.' };
      const first = await again({ people: 30000 }); // 내 명함이 먼저 있어야 상대가 읽을 수 있다
      if (!first.ok) return { ok: false, error: first.conflict ? '이 번호를 다른 PC에서도 쓰고 있어. 동료 화면에서 어느 PC로 쓸지 골라 줘.' : first.error || '우편함에 연결하지 못했어.' };
      const wide = to === 'all';
      const ids = wide ? people.list().filter((p) => !p.changed).slice(0, CAP.wide).map((p) => p.id) : [...new Set([].concat(to).map(String))].slice(0, 20);
      const list = ids.map((id) => people.one(id)).filter(Boolean);
      if (!list.length) return { ok: false, missing: true, error: wide ? '아직 동료 기능을 켠 사람이 없어.' : '그 동료를 못 찾았어. 상대도 동료 기능을 켜야 해.' };
      if (!wide && list.every((p) => p.changed)) return { ok: false, changed: true, error: `${list[0].alias}의 확인 번호가 바뀌었어. 동료 화면에서 본인이 맞는지 확인해 줘.` };
      const rec = add('sent', { id: randomUUID(), q: ready.q, wide, direct: direct === true && !wide, at: now().toISOString(), fresh: false, to: list.map((p) => ({ peer: p.id, alias: p.alias, state: 'queued' })) });
      waiters.add(rec.id); // 묻자마자 맡겨 둔 것에서 찾은 답은 돌려주는 값에 있다
      let r;
      try { r = await again(); if (r.ok && missed) r = await again({ people: 0 }); } finally { waiters.delete(rec.id); }
      const item = find(rec.id);
      return item ? { ok: true, item, hits: ready.hits, ...(r.ok ? {} : { waiting: r.error }) } : { ok: false, error: r.error || OFF };
    },
    // 답을 잠깐 기다린다. 맡겨 둔 묶음에서 이미 찾았으면 짧게만 기다린다.
    async wait(id, { ms = 25000, every = 1500, signal } = {}) {
      waiters.add(id);
      const start = Date.now();
      try {
        for (;;) {
          const rec = find(id);
          if (!rec || over() || signal?.aborted) return rec;
          const open = rec.to.filter((t) => !DONE.includes(t.state));
          const limit = rec.wide ? Math.min(ms, 12000) : open.every((t) => t.items?.length) ? Math.min(ms, 6000) : ms;
          if (!open.length || Date.now() - start >= limit) return rec;
          await new Promise((r) => { setTimeout(r, every); });
          await tick();
        }
      } finally { waiters.delete(id); }
    },
    seen(id) { for (const x of sent()) if (x.fresh && (!id || x.id === id)) change('sent', x.id, { fresh: false }); },
    forget: job(async (id) => { // 물은 것을 목록에서 지운다. 아직 안 읽힌 쪽지도 거둔다
      const rec = find(id);
      if (!rec) return { ok: false };
      const post = getPost();
      if (post) await pool(rec.to.filter((t) => t.state === 'sent'), 6, (t) => post.drop(t.peer, letterName(me(), rec.id))).catch(() => {});
      drop('sent', (x) => x.id === id);
      return { ok: true };
    }),
    // 주인이 직접 답한다. peek이면 보낼 글만 보여 준다. seen: 그때 준 표시(mark). 그 사이에 글이 바뀌었으면 보내지 않고 바뀐 글을 보여 준다
    async answer(id, { said = '', feeds = [], peek = false, seen } = {}) {
      const g = seek('got', id);
      if (!g || g.state !== 'waiting') return { ok: false, error: '이미 답한 질문이야.' };
      const mine = share.safe(String(said).slice(0, 3000)).text.trim();
      const no = mine && privateError('', mine);
      if (no) return { ok: false, error: no };
      const given = share.give(g.q, (Array.isArray(feeds) ? feeds : []).map(String));
      if (!mine && !given.length) return { ok: false, error: seen ? '고른 자료가 그 사이에 없어졌어. 다시 골라 줘.' : '한마디를 적거나 알려 줄 자료를 골라 줘.' };
      const [items, mark] = [given.map((f) => f.item), sha([mine, given])];
      if (peek || (seen !== undefined && seen !== mark)) return { ok: peek, said: mine, items, mark, ...(peek ? {} : { changed: true, error: '그 사이에 자료나 고른 것이 바뀌었어. 지금 글을 다시 보고 보내 줘.' }) };
      return reply(id, { state: 'answered', by: 'person', gave: items.map((i) => i.title), said: mine, hints: [], out: { state: 'found', by: 'person', said: mine, items, letter: randomUUID() } });
    },
    async decline(id) {
      if (seek('got', id)?.state !== 'waiting') return { ok: false, error: '이미 답한 질문이야.' };
      return reply(id, { state: 'declined', hints: [], out: { state: 'no', by: 'person', letter: randomUUID() } });
    },
    restock,
    // 옛 열쇠로 잠가 보낸 질문은 그 사람의 새 PC가 못 읽고 버렸을 것이므로, 답이 없던 것은 새 열쇠로 다시 보낸다.
    accept(id, number) {
      const ok = people.accept(String(id), String(number));
      if (ok) { for (const rec of sent()) if (!rec.wide && rec.to.some((t) => t.peer === String(id) && ['sent', 'changed'].includes(t.state))) target(rec, String(id), { state: 'queued' }); restock(); onChange(); }
      return { ok, ...(ok ? {} : { error: '확인 번호가 또 바뀌었어. 목록을 새로 보고 다시 해 줘.' }) };
    },
    takeOver: job(async () => { await settled(); const [post, k] = [getPost(), getKeys()]; if (!post || !k.ok) return { ok: false, error: k.error || '우편함이 없어.' }; try { await publish(post, k.keys, true); conflict = false; return await again({ people: 0 }); } catch (e) { return { ok: false, error: e.message }; } }),
    // 동료 기능을 끄거나 자리를 옮기거나 자료를 모두 지울 때. 부르는 순간 이 서비스는 멈추고, 하던 일이 끝나면 우편함에서 내 명함과 묶음을 거둔다. 못 거두면 던진다.
    async withdraw() {
      kv.set('mine', null); kv.set('shelf', { plain: '?' }); // 돌아왔을 때 무엇이 남아 있든 새로 두게 한다
      await end();
      await settled();
      const post = rawPost();
      if (post) { await post.putShelf(me(), ''); await post.putCard(me(), ''); }
    },
    // 우편함이 정말 되는지 나에게 쪽지를 한 통 보내 본다.
    trial: job(async () => {
      await settled();
      const [post, k] = [getPost(), getKeys()];
      if (!post) return { ok: false, error: '우편함이 없어.' };
      if (!k.ok) return { ok: false, error: k.error };
      const id = randomUUID();
      const card = { id: me(), sign: k.keys.sign.open, seal: k.keys.seal.open };
      const name = letterName(me(), id);
      const start = Date.now();
      try {
        await publish(post, k.keys);
        await post.put(me(), name, sealLetter(k.keys, { from: me(), to: card, id, value: { kind: 'trial', id } }));
        const back = openLetter(k.keys, { me: me(), from: card, id, text: await post.read(me(), name) });
        await post.drop(me(), name);
        const left = (await post.names(me())).includes(name);
        return back?.id === id && !left ? { ok: true, ms: Date.now() - start } : { ok: false, error: left ? '우편함의 쪽지를 지우지 못했어. 폴더의 지우기 권한을 확인해 줘.' : '보낸 쪽지와 받은 쪽지가 달라.' };
      } catch (e) { return { ok: false, error: e.message }; }
    }),
    status() {
      const k = getKeys();
      return { on: true, error: k.ok ? error : k.error, conflict, at, number: k.ok ? checkNumber({ id: me(), sign: k.keys.sign.open, seal: k.keys.seal.open }) : '', waiting: got().filter((g) => g.state === 'waiting').length, fresh: sent().filter((x) => x.fresh).length };
    }
  };
}
module.exports = { createPeers, CAP, KEEP, DONE, FINAL };
