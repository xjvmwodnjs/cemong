'use strict';
// 상자: 기능마다 따로 쓰는 작은 저장소. DB 표를 새로 만들지 않아도 되고, 다른 기능의 자료는 보이지 않는다.
const crypto = require('node:crypto');
const MAX_ITEMS = 1000;
const MAX_CHARS = 1000000;

function createBox({ store, feature, now = () => new Date(), on = () => true }) {
  return (name) => {
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(name || '')) throw new Error('상자 이름은 영문 소문자로 적어 줘.');
    const key = `feature:${feature}:${name}`;
    const read = () => store.kv.get(key, {});
    const live = () => { if (!on()) throw new Error('기능이 꺼졌거나 시간이 지나 멈춘 일이라 저장하지 않아.'); };
    const write = (all) => {
      live();
      const ids = Object.keys(all);
      // 넘치면 오래 안 바뀐 것부터 버린다. 기능 하나가 저장소를 가득 채우지 못하게 한다.
      if (ids.length > MAX_ITEMS) for (const id of ids.sort((a, b) => all[a].updatedAt.localeCompare(all[b].updatedAt)).slice(0, ids.length - MAX_ITEMS)) delete all[id];
      if (JSON.stringify(all).length > MAX_CHARS) throw new Error('상자가 가득 찼어. 본문 대신 자료 id만 저장해 줘.');
      store.kv.set(key, all);
    };
    return {
      get: (id) => (Object.hasOwn(read(), id) ? structuredClone(read()[id]) : null),
      list: ({ where = () => true, limit = MAX_ITEMS } = {}) => Object.values(read()).filter(where).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit),
      put(value) {
        const all = read();
        const id = String(value.id || crypto.randomUUID());
        if (['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('쓸 수 없는 id야.');
        const at = now().toISOString();
        all[id] = { ...(Object.hasOwn(all, id) ? all[id] : { createdAt: at }), ...structuredClone(value), id, updatedAt: at };
        write(all);
        return structuredClone(all[id]);
      },
      remove(id) { const all = read(); if (!Object.hasOwn(all, id)) return false; delete all[id]; write(all); return true; },
      clear() { live(); store.kv.set(key, {}); }
    };
  };
}
module.exports = { createBox };
