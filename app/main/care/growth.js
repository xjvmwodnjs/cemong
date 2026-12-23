'use strict';

const KEY = 'care.growth';
const LABELS = ['새싹', '튼튼 새싹', '꽃봉오리', '꽃', '활짝 핀 꽃'];
const STEPS = [0, 15, 50, 120, 250];
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const view = ({ points, days }) => {
  const stage = STEPS.findLastIndex((p) => points >= p);
  return { stage, stageLabel: LABELS[stage], points, nextAt: STEPS[stage + 1] ?? null, days };
};

function createGrowth({ store, now = () => new Date(), onChange = () => {} }) {
  const read = () => store.kv.get(KEY, { points: 0, days: 0, date: '', earned: 0, pats: 0, todos: {} });
  function award(kind, id) {
    const data = read();
    const before = view(data);
    const date = localDay(now());
    const newDay = date > data.date;
    if (newDay) {
      Object.assign(data, { date, earned: 3, pats: 0 });
      data.days += 1;
      data.points += 3;
    }
    let points = 0;
    if (kind === 'todo' && id && !Object.hasOwn(data.todos, id)) {
      // 상한에 닿아도 완료를 기록해야 다음 날 다시 완료해 벌 수 없다.
      data.todos[id] = true;
      points = 2;
    } else if (kind === 'pat' && data.pats < 3 && data.earned < 15) {
      data.pats += 1;
      points = 1;
    } else if (kind === 'feed' || kind === 'focus') points = kind === 'feed' ? 1 : 2;
    const earned = Math.min(points, 15 - data.earned);
    data.earned += earned;
    data.points += earned;
    const item = view(data);
    if (newDay || points) store.kv.set(KEY, data);
    if (newDay || earned) onChange(item, item.stage > before.stage);
    return item;
  }
  return { get: () => award(), peek: () => view(read()), award };
}

module.exports = { createGrowth };
