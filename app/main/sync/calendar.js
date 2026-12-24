'use strict';
// 가져온 일정. 원본은 사내 달력이고 여기는 사본이라, 새로 읽을 때마다 그 수집의 것을 통째로 바꾼다.
const KEY = 'calendar';
function createCalendar({ store, now = () => new Date() }) {
  const all = () => Object.values(store.kv.get(KEY, {})).flat();
  return {
    replace(source, items) { store.kv.set(KEY, { ...store.kv.get(KEY, {}), [source]: items }); },
    // from, to는 Date나 ISO 글. 안 적으면 지금부터 24시간. 겹치는 일정을 시작 순서로 준다.
    list({ from = now(), to = new Date(+new Date(from) + 86400000) } = {}) {
      const a = new Date(from).toISOString();
      const b = new Date(to).toISOString();
      return all().filter((e) => e.start < b && (e.end || e.start) >= a).sort((x, y) => x.start.localeCompare(y.start));
    }
  };
}
module.exports = { createCalendar };
