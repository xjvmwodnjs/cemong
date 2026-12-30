'use strict';
/* 묻고 답한 기록(내 PC에만 있다). 수를 넘으면 끝난 것만 오래된 것부터 버린다.
   답을 기다리는 질문, 아직 안 읽은 답, 아직 못 보낸 답은 버리지 않는다. 버리면 늦게 온 답이 갈 곳을 잃는다. */
const CAP = { sent: 40, got: 200, open: 300 }; // 남겨 두는 끝난 기록의 수, 끝나지 않은 것의 상한
const WAITING = ['queued', 'full', 'sent', 'passed', 'changed'];
const open = {
  sent: (x) => x.fresh || x.to.some((t) => WAITING.includes(t.state)),
  got: (x) => x.state === 'waiting' || Boolean(x.out)
};

function createHistory({ kv, onChange }) {
  const all = (name) => kv.get(name, []);
  const save = (name, list) => { kv.set(name, list); onChange(); };
  return {
    sent: () => all('sent'), got: () => all('got'),
    find: (name, id) => all(name).find((x) => x.id === id) || null,
    full: (name) => all(name).filter(open[name]).length >= CAP.open,
    add(name, item) {
      let left = CAP[name];
      save(name, [item, ...all(name)].filter((x) => open[name](x) || (left -= 1) >= 0));
      return item;
    },
    change(name, id, patch) {
      const list = all(name);
      const i = list.findIndex((x) => x.id === id);
      if (i < 0) return null;
      list[i] = { ...list[i], ...patch };
      save(name, list);
      return list[i];
    },
    drop(name, gone) { const list = all(name); const left = list.filter((x) => !gone(x)); if (left.length !== list.length) save(name, left); }
  };
}
module.exports = { createHistory, CAP };
