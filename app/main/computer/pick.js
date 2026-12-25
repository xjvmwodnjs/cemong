'use strict';
// AI나 사용자가 부른 이름이 화면의 무엇인지 고른다. 하나로 정해지지 않으면 짐작하지 않고 여럿을 돌려준다.
const { norm } = require('./direct');
const { inRow, rowName } = require('./tables');

const label = (i) => `${i.line && i.line !== i.name && i.type !== 'DataItem' ? `${i.line} 줄의 ` : ''}${i.name || i.code || i.type}`;
// 표의 칸("상세"라고 적힌 칸)과 그 안의 단추("상세")가 함께 맞으면 단추를, 열 이름과 입력칸이 함께 맞으면 입력칸을 뜻한 것이다.
const real = (hits) => { const own = hits.filter((i) => !i.cell); return own.length ? own : hits; };

// exact: 외운 일을 다시 할 때. 이름이 똑같은 것만 고른다. "수량"이 없어졌다고 "지난번 수량"에 적으면 안 된다.
function match(screen, target, kinds, exact = false) {
  const said = String(target).trim(); const all = screen.items;
  const id = /^#?\d+$/.test(said) ? Number(said.replace('#', '')) : 0;
  const one = id && all.find((i) => i.id === id);
  if (one) return [one];
  const wanted = norm(said);
  const fits = (test) => { const hit = real(all.filter((i) => test(norm(i.name)) || test(norm(i.code)) || (i.cell && Boolean(i.value) && test(norm(i.value))))); const right = hit.filter((i) => kinds?.has(i.type)); return right.length ? right : hit; };
  const same = fits((n) => n === wanted);
  if (same.length || wanted.length < 2) return same;
  const line = inRow(screen, said, norm);
  return line.length || exact ? line : fits((n) => n.includes(wanted));
}
// 번호(#12)로 고른 것도 다음에 다시 찾을 수 있는 이름으로. 그 이름으로 찾아 꼭 이것 하나가 나올 때만 준다. 없으면 ''.
function nameFor(screen, item, kinds) {
  const row = rowName(screen, item);
  return [item.name, row && row !== item.name && `${row} ${item.name}`, item.code].find((n) => n && !/^#?\d+$/.test(n) && ((hits) => hits.length === 1 && hits[0].id === item.id)(match(screen, n, kinds))) || '';
}
function many(screen, hits) {
  return hits.slice(0, 6).map((i) => { const row = rowName(screen, i); return `#${i.id} ${label(i).slice(0, 30)}(${row && row !== i.name ? `"${row}" 줄` : i.type})`; }).join(', ');
}
module.exports = { match, many, label, rowName, nameFor };
