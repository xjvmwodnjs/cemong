'use strict';
// 저장소 합격 시험. 빈 저장소를 주는 함수만 넘기면 약속을 하나씩 확인하고 어긴 것을 글로 돌려준다. 시험과 landing이 함께 쓴다.
const { guarded } = require('./index');

async function checkStorage(open, { prefix = `check-${Date.now().toString(36)}` } = {}) {
  const problems = [];
  const s = guarded(await open());
  const a = `${prefix}a/2026-11.jsonl`;
  const b = `${prefix}b/2026-12.jsonl`;
  let steps = 0;
  const step = async (label, run) => { steps += 1; try { const bad = await run(); if (bad) problems.push(`${label}: ${bad}`); } catch (error) { problems.push(`${label}: ${error.message}`); } };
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
    if (!r2.ok || !(await s.read(name, 0)).equals(big)) return '나눠 붙인 큰 파일이 그대로 읽히지 않음';
    // 내용을 지울 때는 한 달치를 한 요청에 담아 보낸다. 앞에 있는 프록시가 큰 요청을 막으면 여기서 드러난다.
    const r3 = await s.replace(name, big.subarray(54), (await find(name)).tag);
    return r3.ok && (await s.read(name, 0)).equals(big.subarray(54)) ? '' : '2MB가 넘는 파일을 통째로 바꾸지 못함. 내용을 지울 수 없게 되므로 서버나 프록시가 받는 요청 크기를 늘려야 함';
  });
  await step('팀 설정', async () => { await s.writeInfo('{"schema":1,"name":"확인"}'); return (await s.readInfo()) === '{"schema":1,"name":"확인"}' ? '' : '쓴 설정과 읽은 설정이 다름'; });
  await step('비우기', async () => { // 시험 흔적이 팀 장부에 섞이지 않게 내용을 비운다
    for (const x of (await s.list({ from: '' })).filter((f) => f.name.startsWith(prefix) && f.size)) if (!(await s.replace(x.name, Buffer.alloc(0), x.tag)).ok) return '빈 내용으로 바꾸지 못함';
    await s.writeInfo(''); // 팀 설정을 못 바꾸는 사람이 시험해도 위에서 비운 것은 남는다
    return (await s.list({ from: '' })).some((f) => f.name.startsWith(prefix) && f.size) || await s.readInfo() ? '비웠는데 내용이 남음' : '';
  });
  return { ok: !problems.length, problems, steps };
}

// 이미 쓰고 있는 저장소는 읽기만 확인한다. 아무것도 적지 않는다.
async function checkReading(storage) {
  const problems = [];
  const s = guarded(storage);
  const r = await s.check();
  if (!r?.ok) return { ok: false, problems: [r?.error || '연결되지 않음'], files: 0 };
  const files = await s.list({ from: '' });
  if (files.some((f) => !f.tag)) problems.push('목록에 tag가 비어 있는 파일이 있음');
  const one = files.filter((f) => f.size > 0).sort((a, b) => a.size - b.size)[0];
  if (one) {
    const all = await s.read(one.name, 0);
    if (all.length < one.size) problems.push(`목록의 size(${one.size})보다 적게 읽힘(${all.length}). size는 바이트 수여야 함`);
    const half = all.indexOf(10) + 1;
    if (!(await s.read(one.name, half)).subarray(0, all.length - half).equals(all.subarray(half))) problems.push('from 바이트부터 읽은 내용이 다름');
  }
  await s.readInfo();
  return { ok: !problems.length, problems, files: files.length };
}
module.exports = { checkStorage, checkReading };
