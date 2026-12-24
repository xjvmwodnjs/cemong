'use strict';
// 저장 직전의 마지막 문. 어느 코드가 부르든 저장소에 쓰는 글은 모두 여기를 지난다. 끄는 설정은 없다.
// 개인정보가 섞인 글은 가린 글로 바뀌어 저장되고, 무엇을 몇 곳 뺐는지 세기만 한다.
const { clean, cleanDeep, safeKey, addHits, listHits } = require('../privacy/clean');

const VERSION = 1; // 규칙을 강하게 고치면 하나 올린다. 다음에 켤 때 이미 쌓인 자료를 새 규칙으로 다시 훑는다.
const KEY = 'privacy';

function createGuard({ getOptions = () => ({}) } = {}) {
  const total = new Map();
  let refused = 0;
  let dirty = false;
  const options = () => { const { own = [], me = '', patterns = [] } = getOptions() || {}; return { own, me, patterns }; };
  const count = (hits) => { if (hits.length) { addHits(total, hits); dirty = true; } };
  return {
    options,
    text(value, extra) {
      if (value === null || value === undefined) return value;
      if (typeof value === 'object' || typeof value === 'function') throw new Error('글자만 저장할 수 있어.');
      const r = clean(String(value), { ...options(), ...extra });
      count(r.hits);
      return r.text;
    },
    deep(value) {
      const hits = new Map();
      const out = cleanDeep(value, options(), hits);
      count(listHits(hits));
      return out;
    },
    count, // 저장소에 오기 전에 가린 것(ingest/feed.js)도 함께 센다
    key: (value) => safeKey(String(value), options()),
    refuse() { refused += 1; dirty = true; },
    load(saved) { if (!saved) return; for (const [k, n] of Object.entries(saved.removed || {})) total.set(k, (total.get(k) || 0) + n); refused += saved.refused || 0; },
    state: () => ({ version: VERSION, removed: Object.fromEntries(total), refused }),
    changed() { const was = dirty; dirty = false; return was; },
    reset() { total.clear(); refused = 0; dirty = false; }
  };
}
module.exports = { createGuard, VERSION, KEY };
