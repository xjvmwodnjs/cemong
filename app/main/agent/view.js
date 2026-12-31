'use strict';
const { isObject, tidyRows, columnsOf } = require('../features/blocks');
const { columnLabel } = require('../features/columnNames');

const NO_OVERRIDES = new Map();
function longest(data, depth) {
  if (Array.isArray(data) && data.every(isObject)) return data;
  if (!depth || !isObject(data)) return [];
  let best = [];
  for (const value of Object.values(data)) {
    const found = longest(value, depth - 1);
    if (found.length > best.length) best = found;
  }
  return best;
}

// clean: 화면에 보일 줄만 골라낸 뒤에 개인정보를 가린다. 수천 줄이 와도 100줄만 훑는다.
function viewOf(tool, data, { label = tool?.label || tool?.name || '', names = NO_OVERRIDES, clean = (v) => v } = {}) {
  const found = longest(data, 2);
  if (found.length < 3) return null;
  const shown = clean(found.slice(0, 100));
  if (!Array.isArray(shown) || !shown.every(isObject)) return null; // 사적인 자료라 통째로 막힌 것
  const wrapped = (v) => typeof v === 'string' && /<\/?자료/.test(v);
  const rows = tidyRows(shown, { max: 100, allow: (v) => !wrapped(v) && !(Array.isArray(v) && v.some(wrapped)) });
  const columns = columnsOf(rows, undefined, undefined, (key) => columnLabel(key, names))
    .filter(({ key }) => rows.some((row) => typeof row[key] === 'string' || Number.isFinite(row[key]) || typeof row[key] === 'boolean'));
  if (!columns.length) return null;
  const visible = new Set(columns.map(({ key }) => key));
  return { label: label.slice(0, 120), total: found.length - Math.min(found.length, 100) + shown.length, rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => visible.has(k)))), columns };
}

const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
function prefix(view, count) {
  const rows = view.rows.slice(0, count);
  const keys = new Set(rows.flatMap(Object.keys));
  return { ...view, rows, columns: view.columns.filter(({ key }) => keys.has(key)) };
}
function limitViews(views, budget = 60 * 1024) {
  const all = [...views];
  if (bytes(all) <= budget) return all;
  let remaining = budget - 2 - Math.max(0, all.length - 1);
  return all.flatMap((view, i) => {
    const share = Math.floor(remaining / (all.length - i));
    if (bytes(prefix(view, 0)) > share) return [];
    let low = 0;
    let high = view.rows.length;
    // 열 이름도 크기에 들어가므로 남긴 줄에 쓰인 열만 센다.
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (bytes(prefix(view, mid)) <= share) low = mid; else high = mid - 1;
    }
    const kept = prefix(view, low);
    remaining -= bytes(kept);
    return [kept];
  });
}
module.exports = { viewOf, limitViews };
