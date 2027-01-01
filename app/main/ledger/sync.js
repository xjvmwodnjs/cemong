'use strict';
// 저장소와 내 PC 사본을 맞춘다. 남의 파일은 늘어난 꼬리만 읽고, 내 것은 못 보낸 사건만 붙인다. 붙인 뒤에는 다시 읽어 확인한다.
const { setImmediate: breathe } = require('node:timers/promises');
const { encode, seed, readLines, eraseIn, isTorn, parseName, hash } = require('./log');

const monthOf = (date, back = 0) => { const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1)); return d.toISOString().slice(0, 7); };
const merge = (into, more) => { for (const k of ['projects', 'records']) for (const id of more?.[k] || []) into[k].add(id); return into; };

const MAX_PUSH = 800000; // 한 번에 올리는 바이트. 사내 API가 받는 크기(2MB)보다 넉넉히 작게 둔다

function createLedgerSync({ cache, getStorage, getAuthor, now = () => new Date(), overdue = () => [] }) {
  let running = null;
  let last = { ok: null, at: null, error: '', refused: 0 };

  // 늘어난 부분만 읽는다. 앞쪽이 바뀐 파일(내용 지움, 옛 백업)은 마지막으로 읽은 줄이 제자리에 없으므로 통째로 다시 읽는다.
  // 읽기는 여럿이 함께, 적기는 한 묶음으로 한다. 돌려주는 함수를 부르면 사본에 적는다.
  async function readSegment(storage, seg, mine) {
    const old = cache.segment(seg.name);
    if (old && seg.size > old.used && old.lastSize > 0) {
      const start = old.used - old.lastSize;
      const bytes = await storage.read(seg.name, start);
      if (hash(bytes.toString('utf8', 0, old.lastSize - 1)) === old.lastHash) return () => cache.absorb(seg.name, bytes.subarray(old.lastSize), { size: seg.size, tag: seg.tag, from: old.used, mine });
    }
    const bytes = await storage.read(seg.name, 0);
    return () => cache.absorb(seg.name, bytes, { size: Math.max(seg.size, bytes.length), tag: seg.tag, from: 0, mine });
  }
  // 처음 받을 때는 일 년 치가 한꺼번에 온다. 조금씩 나눠 적고 사이사이 쉬어서 캐릭터가 멈추지 않게 한다.
  async function readAll(storage, todo, changed, me) {
    for (let i = 0; i < todo.length;) {
      let size = 0;
      const group = [];
      while (i < todo.length && group.length < 8 && (!group.length || size + todo[i].size < 200000)) { size += todo[i].size; group.push(todo[i]); i += 1; }
      const parts = await Promise.all(group.map((seg) => readSegment(storage, seg, parseName(seg.name).author === me)));
      // 크기가 아니라 걸린 시간으로 끊는다. 느린 PC에서도 한 번에 멈추는 틈이 짧다.
      for (let k = 0; k < parts.length;) {
        const until = performance.now() + 12;
        cache.tx(() => { do { merge(changed, parts[k]()); k += 1; } while (k < parts.length && performance.now() < until); });
        await breathe();
      }
    }
  }

  // there는 팀 설정이 남아 있다는 뜻이다. 파일이 하나도 없어도 같은 저장소라고 믿을 수 있다.
  async function pull(storage, changed, full, there) {
    let listed = await storage.list({ from: full ? '' : monthOf(now(), 1) });
    // 조직별로 나눠 보는 서버는 지금 보이는 범위의 지문(org)을 함께 준다. 달라졌으면 옛 달까지 모두 다시 맞춘다.
    if (Boolean(listed.org) !== Boolean(cache.meta('org'))) cache.rehome(Boolean(listed.org));
    if ((listed.org || '') !== (cache.meta('org') || '') && !full) { full = true; listed = await storage.list({ from: '' }); }
    const me = getAuthor();
    const known = new Map(cache.segments().map((s) => [s.name, s]));
    const todo = listed.filter((s) => { const k = known.get(s.name); return !k || k.size !== s.size || k.tag !== s.tag; });
    const many = todo.length > 100 && !cache.waitingCount();
    if (many) cache.bulk(true);
    try { await readAll(storage, todo, changed, me); } finally { if (many) cache.bulk(false); }
    // 저장소에서 사라진 남의 파일은 사본에서도 뺀다. 목록이 통째로 비었으면 저장소를 잘못 고른 것일 수 있어 그대로 둔다.
    if (full && (listed.length || there || listed.org)) {
      const now2 = new Set(listed.map((s) => s.name));
      for (const [name, seg] of known) {
        if (now2.has(name)) continue;
        if (parseName(name).author === me) { if (seg.size) merge(changed, lostMine(name)); } else if (listed.length || listed.org) merge(changed, cache.dropSegment(name));
      }
    }
    merge(changed, cache.sweep());
    cache.setMeta('org', listed.org || '');
    return { full, got: todo.length };
  }

  // 내 파일이 저장소에서 사라졌다. 내 PC에 있는 것을 모두 다시 보낼 것으로 돌린다.
  let lost = false;
  const lostMine = (name) => { lost = true; return cache.absorb(name, Buffer.alloc(0), { size: 0, tag: '', from: 0, mine: true }); };
  // 올리기 전에 뺀다. 남이 지웠거나 기간이 다 된 글이 잠깐이라도 되살아나지 않게 하려는 것이다.
  function settle(changed) {
    merge(changed, cache.purge([...new Set([...cache.ended(getAuthor()), ...(lost ? overdue() : [])])], { over: true }));
    lost = false;
  }
  async function reread(storage, name, changed) {
    const fresh = (await storage.list({ from: parseName(name).month })).find((s) => s.name === name);
    merge(changed, fresh ? cache.absorb(name, await storage.read(name, 0), { ...fresh, from: 0, mine: true }) : lostMine(name));
  }
  // 쓰다 끊긴 내 파일의 끝을 고친다. 줄바꿈만 빠졌으면 붙이고(다시 보내면 같은 줄이 두 번 쌓인다), 반쪽 줄이면 잘라 낸다(두면 나중에 지운 글이 거기 남는다).
  async function mend(storage, name, changed) {
    const seg = cache.segment(name);
    if (!seg || seg.used >= seg.size) return false;
    const fresh = (await storage.list({ from: parseName(name).month })).find((s) => s.name === name);
    const bytes = fresh ? await storage.read(name, 0) : Buffer.alloc(0);
    const end = bytes.lastIndexOf(10) + 1;
    // 그사이 바뀌었으면 저장소가 받지 않는다. 어느 쪽이든 다시 읽는다.
    if (end < bytes.length) await (isTorn(bytes.toString('utf8', end)) ? storage.replace(name, bytes.subarray(0, end), fresh.tag) : storage.append(name, Buffer.from('\n'), bytes.length));
    await reread(storage, name, changed);
    return true;
  }
  const BUSY = '저장소의 내 파일이 계속 바뀌고 있어. 잠시 뒤에 다시 해 볼게.';

  async function push(storage, changed) {
    const me = getAuthor();
    const upto = cache.waiting().at(-1)?.clock || 0; // 보내는 사이에 새로 적은 것은 다음 차례에 보낸다. 안 그러면 끝나지 않을 수 있다
    const mine = () => cache.waiting().filter((e) => e.author === me && e.clock <= upto);
    let sent = 0;
    for (const s of cache.segments()) if (s.used < s.size && parseName(s.name).author === me) await mend(storage, s.name, changed);
    last.refused = 0;
    for (const name of new Set(mine().map((e) => e.seg))) {
      for (let round = 0; ; round += 1) {
        if (await mend(storage, name, changed)) { if (round >= 3) throw new Error(BUSY); continue; }
        const seg = cache.segment(name);
        const size = seg?.size || 0;
        let sum = seg?.sum || seed(name);
        const todo = mine().filter((e) => e.seg === name).slice(0, 400); // 다시 읽는 사이 올라간 것은 빠지고, 다시 보낼 것은 들어온다
        if (!todo.length) break;
        const lines = [];
        let bulk = 0;
        for (const e of todo) { const made = encode(e, sum); lines.push(made.line); sum = made.sum; bulk += Buffer.byteLength(made.line); if (bulk > MAX_PUSH) break; } // 남은 것은 다음 바퀴에
        const bytes = Buffer.from(lines.join(''));
        const r = await storage.append(name, bytes, size).catch((error) => { if (error.status === 403 && parseName(name).project) return null; throw error; });
        if (!r) { last.refused += todo.length; break; } // 이제 볼 수 없는 과제다. 글은 내 PC에 두고 나머지를 마저 보낸다
        if (r.moved || !r.ok) {
          if (round >= 3) throw new Error(BUSY);
          await reread(storage, name, changed);
          settle(changed);
          continue;
        }
        const back = await storage.read(name, size);
        if (!back.equals(bytes)) throw new Error('저장소에 적은 내용을 다시 읽어 보니 달라. 저장소 상태를 확인해 줘.');
        const got = readLines(back, { name, prev: seg?.sum || seed(name) });
        cache.absorb(name, back, { size: r.size, tag: r.tag || '', from: size, mine: true });
        cache.sent(got.events.map((e) => e.id));
        sent += got.events.length;
        round = -1;
      }
    }
    return sent;
  }

  // 지우기로 한 내용을 저장소의 내 파일에서 진짜로 없앤다.
  async function erase(storage, changed) {
    const groups = new Map();
    const over = new Map();
    for (const w of cache.wipes()) { if (groups.has(w.seg)) groups.get(w.seg).push(w.id); else groups.set(w.seg, [w.id]); over.set(w.id, w.over); }
    for (const [name, ids] of groups) {
      for (let round = 0; ; round += 1) {
        const fresh = (await storage.list({ from: parseName(name).month })).find((s) => s.name === name);
        if (!fresh) { cache.wiped(ids); break; }
        const bytes = await storage.read(name, 0);
        const made = eraseIn(bytes, new Set(ids), now().toISOString().slice(0, 10), over);
        if (made.count) {
          const r = await storage.replace(name, made.bytes, fresh.tag);
          if (!r.ok) { if (round >= 3) throw new Error('저장소의 내 파일이 계속 바뀌어서 지우지 못했어. 잠시 뒤에 다시 해 볼게.'); continue; }
          const back = await storage.read(name, 0);
          if (!back.equals(made.bytes)) throw new Error('지운 뒤 다시 읽어 보니 달라. 저장소 상태를 확인해 줘.');
          merge(changed, cache.absorb(name, back, { size: r.size, tag: r.tag, from: 0, mine: true }));
        }
        cache.wiped(ids);
        break;
      }
    }
  }

  async function info(storage, changed) { // 팀 설정이 남아 있는지 돌려준다
    const text = await storage.readInfo();
    let value = null;
    try { value = JSON.parse(text || 'null'); } catch { /* 깨진 설정 */ }
    // 파일이 사라지거나 깨졌으면 마지막으로 본 설정을 그대로 쓴다. 비었다고 보면 관리자가 지운 기록이 잠깐 되살아난다.
    const there = Boolean(text?.trim());
    cache.setMeta('infoBroken', there && !value);
    if (!value && cache.meta('info')?.managers.length) return there;
    const idList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 50) : []);
    const ids = idList(value?.managers);
    const former = idList(value?.former).filter((v) => !ids.includes(v)); // 물러난 관리자. 예전에 지우고 가린 것이 되살아나지 않게 기억한다
    const keep = Number.isInteger(value?.keepMonths) && value.keepMonths >= 0 && value.keepMonths <= 240 ? value.keepMonths : 0;
    const next = { schema: 1, name: typeof value?.name === 'string' ? value.name.slice(0, 60) : '', managers: ids, keepMonths: keep, ...(former.length ? { former } : {}) };
    merge(changed, cache.setInfo(next));
    return there;
  }

  // 한 번에 하나만 돈다. 도는 중에 또 부르면 끝난 뒤 한 번 더 돈다(방금 적은 것이 빠지지 않게).
  let again = null;
  function run(options = {}) {
    if (running) { again ||= running.then(() => { again = null; return run(options); }); return again; }
    running = (async () => {
      const storage = getStorage();
      const changed = { projects: new Set(), records: new Set() };
      if (!storage) { last = { ok: null, at: null, error: '', refused: 0 }; return { ok: false, off: true, changed, sent: 0, got: 0 }; }
      try {
        const day = now().toISOString().slice(0, 10);
        const all = options.full === true || cache.meta('fullDay') !== day || !cache.segments().length;
        const there = await info(storage, changed);
        const { got, full } = await pull(storage, changed, all, there);
        if (full) cache.setMeta('fullDay', day);
        settle(changed);
        // 새로 쓴 것을 먼저 올리고 옛 줄을 지운다. 사이에 끊겨도 다른 사람에게 과제가 사라진 것으로 보이지 않는다. 못 올려도 지우기는 한다.
        let stuck = null;
        const sent = await push(storage, changed).catch((error) => { stuck = error; return 0; });
        await erase(storage, changed);
        if (stuck) throw stuck;
        last = { ok: true, at: now().toISOString(), error: '', refused: last.refused };
        cache.setMeta('syncedAt', last.at);
        return { ok: true, changed, sent, got };
      } catch (error) {
        last = { ok: false, at: last.at, error: error.message, refused: last.refused };
        return { ok: false, changed, sent: 0, got: 0, error: error.message };
      }
    })().finally(() => { running = null; });
    return running;
  }
  return { run, state: () => ({ ...last, at: last.at || cache.meta('syncedAt') }), busy: () => Boolean(running), idle: () => Promise.resolve(again || running) };
}
module.exports = { createLedgerSync, monthOf };
