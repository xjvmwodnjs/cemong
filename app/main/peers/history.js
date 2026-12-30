'use strict';
/* 묻고 답한 기록(내 PC에만 있다). 수를 넘으면 끝난 것만 오래된 것부터 버린다.
   답을 기다리는 질문, 아직 안 읽은 답, 아직 못 보낸 답은 버리지 않는다. 버리면 늦게 온 답이 갈 곳을 잃는다. */
const { localDay } = require('../localTime');

const CAP = { sent: 40, got: 200, open: 300 }; // 남겨 두는 끝난 기록의 수, 끝나지 않은 것의 상한
const DAILY = { one: 40, all: 600 }; // 이 PC가 하루에 한 사람에게서, 모두에게서 받는 질문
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
// 하루에 답하는 수. 고장 난 프로그램이 되풀이해 물어도 자료를 훑어 가지 못한다. 사람마다 센 수는 그날만 두고 보여 주지 않는다.
const createRoom = ({ kv, now, full }) => function room(peer) {
  const day = localDay(now().toISOString());
  if (full('got')) return false; // 주인을 기다리는 질문이 너무 많이 쌓였다
  const c = kv.get('count', {});
  const today = c.day === day ? c : { day, all: 0, each: [] };
  const mine = today.each.find((e) => e.peer === peer) || { peer, n: 0 };
  if (today.all >= DAILY.all || mine.n >= DAILY.one) return false;
  kv.set('count', { day, all: today.all + 1, each: [...today.each.filter((e) => e.peer !== peer), { peer, n: mine.n + 1 }] });
  return true;
};
module.exports = { createHistory, createRoom, CAP, DAILY };
