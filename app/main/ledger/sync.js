'use strict';
// 저장소와 내 PC 사본을 맞춘다. 남의 파일은 늘어난 꼬리만 읽고, 내 것은 못 보낸 사건만 붙인다. 붙인 뒤에는 다시 읽어 확인한다.
const { setImmediate: breathe } = require('node:timers/promises');
const { encode, decode, seed, readLines, eraseIn, parseName, segmentName, hash } = require('./log');

const monthOf = (date, back = 0) => { const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1)); return d.toISOString().slice(0, 7); };
const merge = (into, more) => { for (const k of ['projects', 'records']) for (const id of more?.[k] || []) into[k].add(id); return into; };

const MAX_PUSH = 800000; // 한 번에 올리는 바이트. 사내 API가 받는 크기(2MB)보다 넉넉히 작게 둔다

function createLedgerSync({ cache, getStorage, getAuthor, now = () => new Date() }) {
  let running = null;
  let last = { ok: null, at: null, error: '' };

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
      cache.tx(() => parts.forEach((write) => merge(changed, write())));
      await breathe();
    }
  }

  async function pull(storage, changed, full) {
    const from = full ? '' : monthOf(now(), 1);
    const listed = await storage.list({ from });
    const me = getAuthor();
    const known = new Map(cache.segments().map((s) => [s.name, s]));
    const todo = listed.filter((s) => { const k = known.get(s.name); return !k || k.size !== s.size || k.tag !== s.tag; });
    const many = todo.length > 100 && !cache.waitingCount();
    if (many) cache.bulk(true);
    try { await readAll(storage, todo, changed, me); } finally { if (many) cache.bulk(false); }
    // 저장소에서 사라진 남의 파일은 사본에서도 뺀다. 목록이 통째로 비었으면 저장소를 잘못 고른 것일 수 있어 그대로 둔다.
    if (full && listed.length) {
      const now2 = new Set(listed.map((s) => s.name));
      for (const [name, seg] of known) {
        if (now2.has(name)) continue;
        if (parseName(name).author !== me) merge(changed, cache.dropSegment(name)); else if (seg.size) merge(changed, lostMine(name));
      }
    }
    return { listed, got: todo.length };
  }

  // 내 파일이 저장소에서 사라졌다. 내 PC에 있는 것을 모두 다시 보낼 것으로 돌린다.
  const lostMine = (name) => cache.absorb(name, Buffer.alloc(0), { size: 0, tag: '', from: 0, mine: true });

  async function push(storage, changed) {
    const me = getAuthor();
    const mine = () => cache.waiting().filter((e) => e.author === me);
    let sent = 0;
    for (const name of new Set(mine().map((e) => segmentName(me, e.at)))) {
      for (let round = 0; ; round += 1) {
        const seg = cache.segment(name);
        const size = seg?.size || 0;
        let sum = seg?.sum || seed(name);
        const todo = mine().filter((e) => segmentName(me, e.at) === name).slice(0, 400); // 다시 읽는 사이 올라간 것은 빠지고, 다시 보낼 것은 들어온다
        if (!todo.length) break;
        // 줄은 다 적혔는데 줄바꿈만 빠졌으면 줄바꿈만 붙인다. 그냥 다시 보내면 같은 줄이 두 번 쌓인다.
        if (seg && seg.used < size && round < 3 && decode((await storage.read(name, seg.used)).toString('utf8')).event) {
          const r = await storage.append(name, Buffer.from('\n'), size);
          if (r.ok) { merge(changed, cache.absorb(name, await storage.read(name, 0), { size: r.size, tag: r.tag || '', from: 0, mine: true })); continue; }
        }
        const lines = [];
        let bulk = 0;
        for (const e of todo) { const made = encode(e, sum); lines.push(made.line); sum = made.sum; bulk += Buffer.byteLength(made.line); if (bulk > MAX_PUSH) break; } // 남은 것은 다음 바퀴에
        // 쓰다 끊긴 반쪽 줄이 있으면 줄을 바꾸고 시작한다. 반쪽 줄은 읽을 때 건너뛴다.
        const bytes = Buffer.from((seg && seg.used < size ? '\n' : '') + lines.join(''));
        const r = await storage.append(name, bytes, size);
        if (r.moved || !r.ok) {
          if (round >= 3) throw new Error('저장소의 내 파일이 계속 바뀌고 있어. 잠시 뒤에 다시 해 볼게.');
          const fresh = (await storage.list({ from: parseName(name).month })).find((s) => s.name === name);
          merge(changed, fresh ? cache.absorb(name, await storage.read(name, 0), { ...fresh, from: 0, mine: true }) : lostMine(name));
          continue;
        }
        const back = await storage.read(name, size);
        if (!back.equals(bytes)) throw new Error('저장소에 적은 내용을 다시 읽어 보니 달라. 저장소 상태를 확인해 줘.');
        const got = readLines(back, { name, prev: seg?.sum || seed(name) });
        cache.absorb(name, back, { size: r.size, tag: r.tag || '', from: seg ? seg.used + (seg.used < size ? size - seg.used : 0) : 0, mine: true });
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
    for (const w of cache.wipes()) groups.set(w.seg, [...(groups.get(w.seg) || []), w.id]);
    for (const [name, ids] of groups) {
      for (let round = 0; ; round += 1) {
        const fresh = (await storage.list({ from: parseName(name).month })).find((s) => s.name === name);
        if (!fresh) { cache.wiped(ids); break; }
        const bytes = await storage.read(name, 0);
        const made = eraseIn(bytes, new Set(ids), now().toISOString().slice(0, 10));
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

  async function info(storage) {
    const text = await storage.readInfo();
    let value = null;
    try { value = JSON.parse(text || 'null'); } catch { /* 깨진 설정 */ }
    // 파일이 사라지거나 깨졌으면 마지막으로 본 설정을 그대로 쓴다. 비었다고 보면 관리자가 지운 기록이 잠깐 되살아난다.
    if (!value && cache.meta('info')?.managers.length) return null;
    const idList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 50) : []);
    const ids = idList(value?.managers);
    const former = idList(value?.former).filter((v) => !ids.includes(v)); // 물러난 관리자. 예전에 지우고 가린 것이 되살아나지 않게 기억한다
    const keep = Number.isInteger(value?.keepMonths) && value.keepMonths >= 0 && value.keepMonths <= 240 ? value.keepMonths : 0;
    const next = { schema: 1, name: typeof value?.name === 'string' ? value.name.slice(0, 60) : '', managers: ids, keepMonths: keep, ...(former.length ? { former } : {}) };
    cache.setMeta('info', next);
    return cache.setManagers([...ids, ...former]);
  }

  // 한 번에 하나만 돈다. 도는 중에 또 부르면 끝난 뒤 한 번 더 돈다(방금 적은 것이 빠지지 않게).
  let again = null;
  function run(options = {}) {
    if (running) { again ||= running.then(() => { again = null; return run(options); }); return again; }
    running = (async () => {
      const storage = getStorage();
      const changed = { projects: new Set(), records: new Set() };
      if (!storage) { last = { ok: null, at: null, error: '' }; return { ok: false, off: true, changed, sent: 0, got: 0 }; }
      try {
        const day = now().toISOString().slice(0, 10);
        const full = options.full === true || cache.meta('fullDay') !== day || !cache.segments().length;
        merge(changed, await info(storage));
        const { got } = await pull(storage, changed, full);
        if (full) cache.setMeta('fullDay', day);
        await erase(storage, changed);
        const sent = await push(storage, changed);
        last = { ok: true, at: now().toISOString(), error: '' };
        cache.setMeta('syncedAt', last.at);
        return { ok: true, changed, sent, got };
      } catch (error) {
        last = { ok: false, at: last.at, error: error.message };
        return { ok: false, changed, sent: 0, got: 0, error: error.message };
      }
    })().finally(() => { running = null; });
    return running;
  }
  return { run, state: () => ({ ...last, at: last.at || cache.meta('syncedAt') }), busy: () => Boolean(running), idle: () => Promise.resolve(again || running) };
}
module.exports = { createLedgerSync, monthOf };
