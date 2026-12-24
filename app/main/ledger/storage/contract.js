'use strict';
// 저장소 합격 시험. 빈 저장소를 주는 함수만 넘기면 약속을 하나씩 확인하고 어긴 것을 글로 돌려준다. 시험과 landing이 함께 쓴다.
const { guarded } = require('./index');

async function checkStorage(open, { prefix = `check-${Date.now().toString(36)}` } = {}) {
  const problems = [];
  const s = guarded(await open());
  const a = `${prefix}a/2026-11.jsonl`;
  const b = `${prefix}b/2026-12.jsonl`;
  const step = async (label, run) => { try { const bad = await run(); if (bad) problems.push(`${label}: ${bad}`); } catch (error) { problems.push(`${label}: ${error.message}`); } };
  const find = async (name, from) => (await s.list({ from })).find((x) => x.name === name);
  const one = Buffer.from('{"글":"첫 줄 😀"}\n');
  const two = Buffer.from('{"글":"둘째 줄"}\n');

  await step('연결 확인', async () => { const r = await s.check(); return r?.ok === true ? '' : `check()가 ok를 주지 않음 (${r?.error || ''})`; });
  await step('없는 파일에 처음 붙이기', async () => { const r = await s.append(a, one, 0); return r.ok && r.size === one.length ? '' : `size ${r.size}, 바라는 값 ${one.length}`; });
  await step('이어 붙이기', async () => { const r = await s.append(a, two, one.length); return r.ok && r.size === one.length + two.length ? '' : `size ${r.size}`; });
  await step('크기가 다르면 붙이지 않기', async () => {
    const r = await s.append(a, two, 1);
    if (r.ok || r.moved !== true) return 'moved를 돌려주지 않음';
    return (await s.read(a, 0)).length === one.length + two.length ? '' : '거절했는데 내용이 바뀜';
  });
  await step('처음부터 읽기', async () => ((await s.read(a, 0)).equals(Buffer.concat([one, two])) ? '' : '붙인 것과 다름'));
  await step('가운데부터 읽기(바이트 기준)', async () => ((await s.read(a, one.length)).equals(two) ? '' : 'from은 글자 수가 아니라 바이트 수'));
  await step('목록', async () => {
    await s.append(b, one, 0);
    const [x, y] = [await find(a), await find(b)];
    if (!x || !y) return '방금 만든 파일이 목록에 없음';
    if (x.size !== one.length + two.length) return `size가 바이트 수와 다름 (${x.size})`;
    return x.tag ? '' : 'tag가 비어 있음';
  });
  await step('달로 거르기', async () => (!(await find(a, '2026-12')) && await find(b, '2026-12') ? '' : 'from보다 앞선 달이 섞이거나 뒤의 달이 빠짐'));
  await step('붙이면 tag가 바뀜', async () => { const old = await find(b); await s.append(b, two, one.length); return (await find(b)).tag !== old.tag ? '' : '내용이 바뀌었는데 tag가 그대로'; });
  await step('통째로 바꾸기', async () => {
    const old = await find(a);
    const r = await s.replace(a, two, old.tag);
    if (!r.ok) return '맞는 tag인데 거절함';
    return (await s.read(a, 0)).equals(two) && (await find(a)).tag !== old.tag ? '' : '바꾼 내용이나 tag가 맞지 않음';
  });
  await step('옛 tag로는 못 바꿈', async () => { const r = await s.replace(a, one, 'old-tag'); return r.ok || r.moved !== true ? '낡은 tag를 받아들임' : (await s.read(a, 0)).equals(two) ? '' : '거절했는데 내용이 바뀜'; });
  await step('큰 파일', async () => {
    const big = Buffer.from(`${'가나다라마바사아자차카타파하 0123456789\n'.repeat(45000)}`);
    const name = `${prefix}c/2026-12.jsonl`;
    const r = await s.append(name, big.subarray(0, 900000 - (900000 % 54)), 0);
    if (!r.ok) return '90만 바이트를 못 붙임';
    const r2 = await s.append(name, big.subarray(900000 - (900000 % 54)), 900000 - (900000 % 54));
    return r2.ok && (await s.read(name, 0)).equals(big) ? '' : '나눠 붙인 큰 파일이 그대로 읽히지 않음';
  });
  await step('팀 설정', async () => { await s.writeInfo('{"schema":1,"name":"확인"}'); return (await s.readInfo()) === '{"schema":1,"name":"확인"}' ? '' : '쓴 설정과 읽은 설정이 다름'; });
  return { ok: !problems.length, problems };
}
module.exports = { checkStorage };
