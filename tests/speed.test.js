'use strict';
// 속도 재기(work.cmd speed)가 모든 기능을 실제로 돌리는지, 어처구니없이 느려진 것이 없는지 작은 자료로 본다.
// 진짜 기준은 PC마다 달라 여기서 따지지 않는다. 자세한 숫자는 work.cmd speed로 본다.
// 넉넉하게 15초로 둔다. PC가 다른 일로 바쁠 때 새 틀 넣기가 이 시험 하나로 되돌아가지 않게.
const test = require('node:test');
const assert = require('node:assert/strict');
const { speed, SMALL } = require('../scripts/speed');

test('속도 재기는 모든 구역을 오류 없이 끝까지 돌고, 15초를 넘는 것이 없다', async () => {
  const rows = await speed({ size: SMALL, times: 1 });
  assert.deepEqual([...new Set(rows.map((r) => r.area))], ['켜기', '자료', '먹이기', '개인정보', '대화', '팀', '보관함', '기능', '도구']);
  assert.deepEqual(rows.filter((r) => r.error).map((r) => `${r.name}: ${r.error}`), []);
  assert.deepEqual(rows.filter((r) => r.ms > 15000).map((r) => `${r.name} ${Math.round(r.ms)}ms`), []);
  assert.equal(new Set(rows.map((r) => `${r.area}/${r.name}`)).size, rows.length, '같은 이름이 둘이면 기준과 견줄 수 없다');
});
