'use strict';
// 조회 결과를 정해진 크기로 줄인다. SQLite는 작업자 안에서 줄여, 큰 덩어리가 앱 쪽으로 넘어오지 않게 한다.
const MARK = '…(줄임)';
// 대화에 넣을 때와, 자동 수집처럼 본문을 통째로 써야 할 때의 크기.
const SIZES = { chat: { cell: 2000, total: 100000 }, raw: { cell: 20000, total: 2000000 } };

const clip = (text, max) => (text.length <= max ? text : max > MARK.length ? text.slice(0, max - MARK.length) + MARK : MARK);
function shapeCell(value, max) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return clip(value, max);
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  return '[파일]';
}

// 줄을 하나씩 받아 limit과 전체 크기 안에서 모은다. add가 거짓이면 더 읽지 않아도 된다. more는 다 담지 못했다는 뜻이다.
function createRows({ limit, raw = false }) {
  const { cell, total } = SIZES[raw ? 'raw' : 'chat'];
  const rows = [];
  let left = total;
  let more = false;
  return {
    add(row) {
      if (rows.length >= limit) { more = true; return false; }
      const shaped = {};
      let size = 0;
      for (const [key, value] of Object.entries(row || {})) {
        // 첫 줄은 버리지 않는 대신, 칸이 많고 길어도 전체 크기를 넘지 않게 뒤쪽 칸을 줄인다.
        shaped[key] = shapeCell(value, rows.length ? cell : Math.min(cell, Math.max(0, left - size)));
        size += String(shaped[key]).length;
      }
      if (rows.length && size > left) { more = true; return false; }
      left -= size;
      rows.push(shaped);
      return true;
    },
    result: () => ({ rows, more })
  };
}

module.exports = { createRows, SIZES };
