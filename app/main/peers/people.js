'use strict';
/* 동료의 명함을 읽고 기억한다. 처음 본 열쇠를 그 사람의 것으로 적어 두고(pin), 나중에 열쇠가 바뀌면 멈춘다.
   새 PC로 옮긴 것인지, 누가 그 사람인 척하는 것인지 앱은 알 수 없으므로 확인 번호를 본인에게 물어보게 한다. */
const { readCard, checkNumber } = require('./seal');

const OLD_DAYS = 90; // 이만큼 명함이 그대로면 더 쓰지 않는 사람으로 본다(명함은 30일마다 새로 쓴다)
/* 별명 밑에 보이는 맡은 일 한 줄. 미리 알려 둔 것 가운데 제목이 이것인 글이다.
   따로 칸을 만들지 않아서 옛 판을 쓰는 동료에게도 알려 둔 것으로 보인다.
   옛 판에서 같은 제목으로 길게 적어 둔 글은 맡은 일로 보지 않는다. 고치다가 뒷줄이 사라지지 않게 알려 둔 것으로 남긴다. */
const ROLE = '맡은 일';
const ROLE_MAX = 80;
const isRole = (n) => n.title.trim() === ROLE && !n.text.trim().includes('\n') && n.text.trim().length <= ROLE_MAX;
const roleOf = (notes) => (notes.find(isRole)?.text || '').trim();
const sameKeys = (a, b) => a.sign === b.sign && a.seal === b.seal;
const pinOf = (c) => ({ id: c.id, alias: c.alias, sign: c.sign, seal: c.seal, turn: c.turn, day: c.day });

function createPeople({ getPost, kv, me, now = () => new Date() }) {
  let cards = new Map(); // 지금 우편함에 있는 명함
  let at = 0;
  let own = null;
  let last = '';
  const pins = () => new Map(kv.get('cards', []).map((p) => [p.id, p]));

  // 명함을 다시 읽는다. maxAge(ms) 안에 읽었으면 그대로 두고 null을 준다. 읽지 못하면 던진다. 사람이나 열쇠가 달라졌으면 true
  async function refresh(maxAge = 0) {
    if (at && +now() - at < maxAge) return null;
    const got = (await getPost().cards()).map(({ id, text }) => readCard(text, id)).filter(Boolean);
    const [known, next] = [pins(), new Map()];
    let changed = false;
    own = null;
    for (const c of got) {
      if (c.id === me()) { own = c; continue; }
      const pin = known.get(c.id);
      if (pin && !sameKeys(pin, c)) {
        if (!pin.next || !sameKeys(pin.next, c)) { known.set(c.id, { ...pin, next: pinOf(c) }); changed = true; }
      } else if (pin && c.turn < pin.turn) continue; // 누가 옛 명함을 도로 갖다 놓았다
      else if (!pin || pin.turn !== c.turn || pin.next) { known.set(c.id, pinOf(c)); changed = true; }
      next.set(c.id, c);
    }
    cards = next;
    at = +now();
    if (changed) kv.set('cards', [...known.values()]);
    const seal = [...next.values()].map((c) => `${c.id}${c.seal}`).sort().join();
    const moved = seal !== last;
    last = seal;
    return moved;
  }
  const oldest = () => new Date(+now() - OLD_DAYS * 86400000).toISOString().slice(0, 10);
  function list() {
    const known = pins();
    const from = oldest();
    const items = [...cards.values()].filter((c) => c.day >= from).map((c) => {
      const pin = known.get(c.id) || pinOf(c);
      const changed = Boolean(pin.next);
      return { id: c.id, alias: c.alias, number: checkNumber(pin), changed, ...(changed ? { newNumber: checkNumber(pin.next) } : {}), notes: changed ? [] : c.notes, role: changed ? '' : roleOf(c.notes), look: c.look, shelf: changed ? '' : c.shelf };
    });
    const names = new Map();
    for (const p of items) names.set(p.alias, (names.get(p.alias) || 0) + 1);
    return items.map((p) => ({ ...p, twin: names.get(p.alias) > 1 })).sort((a, b) => a.alias.localeCompare(b.alias, 'ko') || (a.id < b.id ? -1 : 1));
  }
  return {
    refresh, list,
    own: () => own, readAt: () => at,
    one: (id) => list().find((p) => p.id === id) || null,
    here: (id) => cards.has(id), // 지금 명함이 있는지. 거둔 사람이면 false
    // 쪽지를 봉하고 열 때 쓰는 열쇠. 열쇠가 바뀐 사람이면 next가 있다.
    pin: (id) => pins().get(id) || null,
    keysOf: () => { const known = pins(); return list().filter((p) => !p.changed).map((p) => known.get(p.id)).filter(Boolean); },
    // 말로 부른 이름으로 찾기. 똑같은 별명이 먼저, 없으면 그 말이 든 별명, 그것도 없으면 맡은 일("알파 담당" → 맡은 일에 알파가 있는 사람)
    match(name) {
      const want = String(name || '').trim().replace(/\s*님$/, '').toLowerCase();
      const all = list();
      const exact = all.filter((p) => p.id === name || p.number === want || p.alias.toLowerCase() === want);
      if (exact.length || !want) return exact;
      const near = all.filter((p) => p.alias.toLowerCase().includes(want));
      const job = want.replace(/\s*(?:담당자?|맡은\s*(?:사람|분)|하는\s*(?:사람|분))$/, '');
      return near.length || [...job].length < 2 ? near : all.filter((p) => p.role.toLowerCase().includes(job));
    },
    accept(id, number) {
      const known = pins();
      const pin = known.get(id);
      if (!pin?.next || checkNumber(pin.next) !== number) return false;
      known.set(id, pin.next);
      kv.set('cards', [...known.values()]);
      return true;
    }
  };
}
module.exports = { createPeople, OLD_DAYS, ROLE, ROLE_MAX, isRole, roleOf };
