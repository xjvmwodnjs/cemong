'use strict';
/* 두고 온 명함과 묶음 거두기. 끊긴 채 동료 기능을 끄거나 자리를 옮기면 있던 우편함에 내 자료가 남는다.
   어느 우편함인지 적어 두고, 이어질 때까지 다시 해 본다. 앱을 껐다 켜도 이어서 한다. */
const KEY = 'peers:leave';
const GIVE_UP = 90 * 86400000; // 이만큼 지난 명함은 동료의 앱이 쓰지 않는다(people.js)
const [SOON, SLOWEST] = [30000, 10 * 60000];

// open(spot): 그 우편함   near(spot): 닿을 길이 있는지. 다른 서버로 바꾼 뒤의 옛 서버는 길이 없다
function createLeaving({ store, open, near = () => true, now = () => new Date(), onChange = () => {} }) {
  let list = store.kv.get(KEY, []);
  let timer = null;
  let fails = 0;
  let on = false;
  let closed = false;
  const running = new Map();
  const same = (a, b) => a.key === b.key && a.id === b.id;

  function save() {
    if (closed) return; // 저장소가 닫혔다. 적어 둔 것이 남아 있으니 다음에 켤 때 한 번 더 거둔다
    store.kv.set(KEY, list);
    // 저장소가 폴더 이름에서 개인정보를 뺐으면 다음에 켤 때 엉뚱한 곳을 찾게 된다. 그런 것은 켜 있는 동안만 기억한다
    const kept = store.kv.get(KEY, []);
    const whole = (x, i) => x.dir === kept[i].dir && x.key === kept[i].key;
    if (!list.every(whole)) store.kv.set(KEY, list.filter(whole));
    onChange();
  }
  const forget = (gone) => { const left = list.filter((x) => !gone(x)); if (left.length !== list.length) { list = left; save(); } };
  // one: 적어 둔 그 한 건. 빠르게 끄고 켜서 같은 자리를 또 거두기 시작했으면, 먼저 하던 일이 끝나도 나중 것의 자국은 건드리지 않는다
  async function take(one, run) {
    try { await run(); forget((x) => x === one); return true; } catch { if (list.includes(one) && !one.failed) { one.failed = true; save(); } return false; }
  }
  function begin(one, run) {
    const p = take(one, run).then((ok) => { if (running.get(one.key) === p) running.delete(one.key); if (!ok) plan(); return ok; });
    running.set(one.key, p);
    return p;
  }
  function plan(ms = Math.min(SLOWEST, SOON * 2 ** fails)) { if (!on || timer || !list.length) return; timer = setTimeout(() => { timer = null; void retry(); }, ms); timer.unref?.(); }

  async function retry() {
    const fresh = list.filter((x) => +now() - Date.parse(x.at) < GIVE_UP);
    if (fresh.length !== list.length) { list = fresh; save(); }
    const all = [];
    for (const spot of list) {
      const post = running.has(spot.key) || !near(spot) ? null : open(spot);
      if (post) all.push(begin(spot, async () => { await post.putShelf(spot.id, ''); await post.putCard(spot.id, ''); }));
    }
    fails = (await Promise.all(all)).includes(false) || !all.length ? fails + 1 : 0;
    plan();
  }
  return {
    retry,
    // spot: { key, id, kind, dir }  run: 지금 거두는 일
    leave(spot, run) { const one = { ...spot, at: now().toISOString(), failed: false }; list = [...list.filter((x) => !same(x, spot)), one]; save(); fails = 0; return begin(one, run); },
    // 그 자리로 되돌아왔다. 거두는 중이었으면 끝난 뒤에 새로 두도록 기다릴 것을 준다
    back(spot) { const busy = running.get(spot.key) || null; forget((x) => same(x, spot)); return busy; },
    keep: save, // 저장소를 비운 다음에 다시 적어 둔다
    left: () => list.filter((x) => x.failed && near(x)).length,
    // 닿을 길이 없는 옛 서버에 남은 것. 되돌아오면 거두지만, 주인이 할 수 있는 일이 없으니 한 번 알리고 주인이 닫으면 잊는다
    stranded: () => list.filter((x) => !near(x) && !running.has(x.key)).length,
    letGo() { forget((x) => !near(x)); },
    start() { on = true; plan(SOON / 3); },
    close() { on = false; closed = true; clearTimeout(timer); timer = null; }
  };
}
module.exports = { createLeaving };
