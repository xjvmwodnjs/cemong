'use strict';
// 네 PC가 무작위로 적고, 고치고, 지우고, 합치고, 치우고, 신고하고, 관리자가 지우고, 끊기고, 파일을 잃고, 규칙이 새로워진다. 씨앗이 같으면 늘 같은 순서라 실패하면 그대로 다시 볼 수 있다.
// 마지막에 모두 이어지면 지켜야 할 것: 모두 같은 모습, 두 번 적힌 줄 없음, 지운 글 없음, 지우지 않은 글은 모두 남음.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { makeTeam } = require('./helpers/ledger');
const { readLines } = require('../app/main/ledger/log');

const dice = (seed) => { let s = seed >>> 0; return (n) => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return ((s ^ (s >>> 13)) >>> 0) % n; }; };

async function storm(t, seed, steps) {
  const roll = dice(seed);
  const pick = (list) => list[roll(list.length)];
  const team = makeTeam(t, { start: '2026-11-20T09:00:00' });
  const people = ['ua', 'ub', 'uc', 'ud'].map((id) => team.person(id, { alias: `별명 ${id}` }));
  const cut = new Map(people.map((p) => [p.id, 0]));
  for (const p of people) { // 가끔 다 적고도 답을 못 받거나, 줄바꿈 앞에서 끊긴다
    const { append } = p.storage;
    p.storage.append = async (name, bytes, at) => {
      const luck = cut.get(p.id) ? roll(6) : 9;
      if (luck === 0) { await append(name, bytes, at); throw new Error('답을 못 받음'); }
      if (luck === 1) { await append(name, bytes.subarray(0, -1), at); throw new Error('줄바꿈 앞에서 끊김'); }
      if (luck === 2) { await append(name, bytes.subarray(0, Math.floor(bytes.length / 2)), at); throw new Error('가운데서 끊김'); }
      return append(name, bytes, at);
    };
    cut.set(p.id, 1);
  }
  await people[0].ledger.addProject({ name: '과제 처음' });
  if (seed % 3) fs.writeFileSync(path.join(team.dir, 'ledger', 'ledger.json'), JSON.stringify({ schema: 1, name: '', managers: ['ua'], keepMonths: 0 })); // 세 번에 한 번은 관리자가 없는 팀
  for (const p of people) await p.ledger.sync();
  const alive = new Map(); // 글 → 기록 번호
  const dead = new Set();
  const flagged = new Set(); // 신고된 글. 14일이 지나면 지워지므로 남아 있는지는 보지 않는다
  let put = false; // 과제를 치운 적이 있는지
  let made = 0;
  for (let i = 0; i < steps; i += 1) {
    const p = pick(people);
    const mine = [...alive].filter(([, v]) => v.author === p.id);
    const projects = p.ledger.projects({ all: true });
    team.clock.at += 1000 * 60 * (1 + roll(300));
    const what = roll(25);
    if (what < 7 && projects.length) { made += 1; const word = `글${seed}번의${made}째끝`; const r = await p.ledger.addRecord({ project: pick(projects).id, kind: pick(['note', 'risk', 'decision']), title: word }); if (r.ok) alive.set(word, { id: r.id, author: p.id }); }
    else if (what === 7) await p.ledger.addProject({ name: `과제 ${seed} ${made += 1}` });
    else if (what === 8 && mine.length) { const [word, v] = pick(mine); made += 1; const next = `글${seed}번의${made}째끝`; const r = await p.ledger.rewriteRecord(v.id, { title: next }); if (r.ok) { alive.delete(word); dead.add(word); alive.set(next, v); } }
    else if (what === 9 && mine.length) { const [word, v] = pick(mine); if ((await p.ledger.eraseRecord(v.id)).ok) { alive.delete(word); dead.add(word); } }
    else if (what === 10 && projects.length > 1) await p.ledger.mergeProject(pick(projects).id, pick(projects).id);
    else if (what === 11 && projects.length) await p.ledger.setProject(pick(projects).id, { stage: pick(['doing', 'hold', 'plan']), goal: `목표 ${made += 1}` });
    else if (what < 14) p.box.offline = !p.box.offline;
    else if (what === 20) { const seen = p.cache.records({ limit: 1000 }).items; if (seen.length) { const x = pick(seen); if (roll(3)) await p.ledger.thank(x.id); else if ((await p.ledger.report(x.id)).ok && alive.delete(x.title)) flagged.add(x.id); } }
    else if (what === 21 && projects.length > 2) { if ((await p.ledger.hideProject(pick(projects).id)).ok) put = true; }
    else if (what === 22) { p.cache.setMeta('guard', 0); p.cache.setMeta('keptDay', ''); await p.ledger.sync(); }
    else if (what === 23) { const seen = people[0].cache.records({ limit: 1000 }).items.filter((x) => x.author !== 'ua'); if (seen.length && people[0].ledger.status().manager) { const x = pick(seen); if ((await people[0].ledger.eraseRecord(x.id)).ok) for (const [word, v] of alive) if (v.id === x.id) { alive.delete(word); dead.add(word); } } }
    else if (what === 14 && roll(3) === 0) { const f = team.files(); if (f.length > 1) fs.rmSync(pick(f)); }
    else await p.ledger.sync({ full: roll(4) === 0 });
  }
  for (const p of people) { p.box.offline = false; cut.set(p.id, 0); }
  for (let i = 0; i < 4; i += 1) for (const p of people) await p.ledger.sync({ full: true });

  const raw = team.raw();
  for (const p of people) { assert.equal(p.ledger.status().waiting + p.cache.wipes().length, 0, '못 보낸 것 없음'); }
  for (const word of dead) assert.ok(!raw.includes(word), `지운 글이 남음: ${word}`);
  for (const word of alive.keys()) assert.equal(raw.split(word).length - 1, 1, `한 번만 있어야 할 글: ${word}`);
  for (const f of team.files()) {
    const r = readLines(fs.readFileSync(f), { name: `${path.basename(path.dirname(f))}/${path.basename(f)}` });
    assert.equal(new Set(r.events.map((e) => e.id)).size, r.events.length, '두 번 적힌 줄 없음');
    assert.equal(r.cut, 0, '사슬이 이어짐');
  }
  const shape = (p) => ({ projects: p.ledger.projects({ all: true }).map(({ follow, fresh, ...v }) => v).sort((x, y) => (x.id < y.id ? -1 : 1)), records: p.cache.records({ hidden: true, limit: 100000 }).items.sort((x, y) => (x.id < y.id ? -1 : 1)) });
  const first = shape(people[0]);
  for (const p of people.slice(1)) assert.deepEqual(shape(p), first, '모두 같은 모습');
  assert.equal(first.records.filter((x) => !flagged.has(x.id)).length, alive.size);
  if (!put) assert.equal(first.projects.reduce((n, v) => n + v.count, 0), alive.size, '갈 곳 없는 기록 없음');
}

test('무작위로 흔들어도 잃지 않고, 두 번 적지 않고, 되살리지 않고, 모두 같은 모습이 된다', async (t) => {
  const [from, count, steps] = (process.env.CEMONG_STORM || '1,6,120').split(',').map(Number);
  for (let seed = from; seed < from + count; seed += 1) await t.test(`씨앗 ${seed}`, (t2) => storm(t2, seed, steps));
});
