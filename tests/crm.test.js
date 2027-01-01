'use strict';
// 업무 시스템(과제관리, VOC)에 올리기: 맞춤표 검사, 묻고 올리는 차례, 겹침과 그사이 바뀜, 답을 못 들은 쓰기, 개인정보, 되돌리기, 사람이 옮기는 길
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readTable } = require('../app/main/crm/table');
const { toRemote, fromRemote, fill, same } = require('../app/main/crm/remote');
const { looksVoc } = require('../app/main/crm/source');
const { createCrm } = require('../app/main/crm/service');

const CALLS = { find: { tool: 'find', args: { q: '{name}', ext: '{key}' }, items: 'records', id: 'Id', name: 'Name' }, get: { tool: 'get', args: { id: '{id}' } }, create: { tool: 'create', put: 'fields', id: 'id' }, update: { tool: 'update', args: { id: '{id}' }, put: 'fields' } };
const TABLE = { name: '업무 시스템', connection: 'crm', site: 'https://crm.example.internal/', kinds: {
  project: { open: 'https://crm.example.internal/p/{id}', ...CALLS, note: { tool: 'note', args: { id: '{id}', text: '{text}' } }, fields: { name: { to: 'Name', need: true }, customer: 'Account', stage: { to: 'Status', values: { 준비: 'Planned', 진행: 'In Progress', 멈춤: 'Hold', 끝: 'Closed' } }, due: 'Due', line: { to: 'Line', label: '라인', choices: ['A', 'B'], same: true }, kind: { to: 'RecordType', label: '종류', value: 'CE' }, key: 'Ext' } },
  voc: { ...CALLS, fields: { title: { to: 'Name', need: true, max: 20 }, severity: { to: 'Priority', values: { 높음: 'High', 중간: 'Mid', 낮음: 'Low' } }, text: 'Body', key: 'Ext' } } } };
const read = (raw) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-')); const file = path.join(dir, 'crm.json'); fs.writeFileSync(file, typeof raw === 'string' ? raw : JSON.stringify(raw)); const t = readTable(file); fs.rmSync(dir, { recursive: true }); return t; };

// 가짜 업무 시스템
function world({ raw = TABLE, project = {} } = {}) {
  const table = read(raw);
  assert.deepEqual(table.problems, []);
  const db = new Map(); const calls = []; let fault = null; let n = 0;
  const work = { why: () => '', async call(id, tool, args, { write }) {
    calls.push([tool, args, write]);
    if (fault?.[tool]) { const f = fault[tool]; if (f.after) { db.set('x1', { Id: 'x1', ...args.fields }); } return { ok: false, error: '끊겼어', unsure: f.unsure === true }; }
    if (tool === 'find') return { ok: true, value: { records: [...db.values()].filter((r) => r.Ext === args.ext || (args.q && r.Name.includes(args.q))) } };
    if (tool === 'get') return db.has(args.id) ? { ok: true, value: { ...db.get(args.id) } } : { ok: false, error: '없어' };
    if (tool === 'create') { const row = { Id: `c${n += 1}`, ...args.fields }; db.set(row.Id, row); return { ok: true, value: { id: row.Id } }; }
    if (tool === 'update') { Object.assign(db.get(args.id), args.fields); return { ok: true, value: '' }; }
    if (tool === 'note') { const r = db.get(args.id); r.notes = [...(r.notes || []), args.text]; return { ok: true, value: {} }; }
    throw new Error(tool);
  } };
  const p = { id: 'p1', name: '과제 A', customer: '고객A', stage: 'doing', due: '2027-02-01', goal: '', next: null, ...project };
  const records = [];
  const ledger = { open: (id) => (id === 'p1' ? { project: p, records, due: [] } : null), record: (id) => records.find((r) => r.id === id) || null, project: (id) => (id === 'p1' ? p : null) };
  const store = new Map();
  const kv = { get: (k, d) => structuredClone(store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, structuredClone(v)) };
  const feeds = { f1: { id: 'f1', title: '고객 요청', text: '고객이 불량 원인 분석을 요청함. 확인 부탁' } };
  let issues = [];
  const done = []; let clock = +new Date('2027-01-05T10:00:00');
  const crm = createCrm({ table: () => table, work, kv, ledger: () => ledger, issues: async () => issues, draft: async () => ({ ok: true, issue: { title: '불량 원인 분석 요청', summary: '고객이 물었다', severity: 'high' } }), feedOf: (id) => feeds[id], getConfig: () => ({ user: { name: '' }, capabilities: {}, privacy: {} }), onDone: (r) => done.push(r), now: () => new Date(clock) });
  const values = (v) => Object.fromEntries(v.rows.map((r) => [r.key, r.value]));
  return { later: (min) => { clock += min * 60000; }, crm, db, calls, p, records, kv, done, values, setFault: (f) => { fault = f; }, setIssues: (v) => { issues = v; }, feeds, writes: () => calls.filter((c) => c[2]).map((c) => c[0]) };
}

test('맞춤표: 없으면 꺼져 있고, 틀린 곳을 사람 말로 알려 준다', () => {
  assert.equal(readTable(path.join(os.tmpdir(), 'no-such-crm.json')).on, false);
  assert.match(read('{ bad').problems[0], /쉼표와 따옴표/);
  const t = read({ name: '업무 시스템', connection: 'crm', kinds: { project: { create: { tool: 'c', id: 'id' }, fields: { name: 'N', made_up: 'X', stage: { to: 'S', values: { 이상한값: '1' } } } }, other: {} } });
  const all = t.problems.join('\n');
  for (const re of [/find\(찾기\)와 get/, /made_up.*label/, /이상한값/, /other은\(는\) 몰라/]) assert.match(all, re);
  assert.equal(t.kinds.project.direct, false);
});
test('맞춤표: 이름만 적어도 켜지고, 아는 칸을 모두 보여 준다(사람이 옮기는 길)', () => {
  const t = read({ name: '업무 시스템', site: 'https://crm.example.internal/' });
  assert.equal(t.on, true); assert.deepEqual(t.problems, []);
  assert.equal(t.kinds.project.direct, false); assert.ok(t.kinds.voc.fields.some((f) => f.key === 'title'));
});
test('값 바꾸기: 상태 이름, 날짜, 길이, 늘 같은 값', () => {
  const f = Object.fromEntries(read(TABLE).kinds.project.fields.map((x) => [x.key, x]));
  assert.equal(toRemote(f.stage, 'doing'), 'In Progress'); assert.equal(fromRemote(f.stage, 'In Progress'), 'doing');
  assert.equal(toRemote(f.kind, ''), 'CE'); assert.equal(fromRemote(f.due, '2027-02-01T00:00:00Z'), '2027-02-01');
  const title = read(TABLE).kinds.voc.fields.find((x) => x.key === 'title');
  assert.ok(same(title, '가'.repeat(30), '가'.repeat(20)), '잘라 적은 것을 바뀐 것으로 보지 않는다');
  assert.deepEqual(fill({ q: "Name = '{name}'", id: '{id}' }, { name: "a' OR '1", id: 'x' }), { q: "Name = 'a  OR  1'", id: 'x' });
});
test('새로 등록: 물어보고, 확인한 값만 올리고, 다시 읽어 확인한다', async () => {
  const w = world();
  await w.crm.made(['p1']);
  assert.equal(w.writes().length, 0, '묻기만 하고 올리지 않는다');
  const [item] = w.crm.list().items;
  assert.equal(item.op, 'create');
  const v = await w.crm.view(item.key);
  assert.deepEqual(v.missing, []); assert.equal(v.ready, true);
  const r = await w.crm.send(item.key, { values: { ...w.values(v), line: 'A' }, base: v.base });
  assert.deepEqual([r.ok, r.verified, r.op, r.open], [true, true, 'create', 'https://crm.example.internal/p/c1']);
  assert.deepEqual(w.db.get('c1'), { Id: 'c1', Name: '과제 A', Account: '고객A', Status: 'In Progress', Due: '2027-02-01', Line: 'A', RecordType: 'CE', Ext: 'cemong-p1' });
  assert.equal(w.crm.list().items.length, 0); assert.equal(w.done[0].verified, true);
  await w.crm.made(['p1']);
  assert.equal(w.crm.list().items.length, 0, '같은 내용이면 다시 묻지 않는다');
});
test('고치기: 내가 바꾼 칸만 보내고, 남이 고친 칸은 덮지 않는다', async () => {
  const w = world();
  await w.crm.made(['p1']); let v = await w.crm.view('project:p1'); await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  w.db.get('c1').Account = '고객B'; // 그쪽에서 누가 고쳤다
  w.p.due = '2027-03-01'; await w.crm.made(['p1']);
  v = await w.crm.view('project:p1');
  assert.deepEqual(v.rows.filter((r) => r.changed).map((r) => [r.key, r.before, r.value]), [['due', '2027-02-01', '2027-03-01']]);
  const r = await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  assert.equal(r.op, 'update'); assert.equal(w.db.get('c1').Account, '고객B');
  assert.deepEqual(w.calls.filter((c) => c[0] === 'update').at(-1)[1], { id: 'c1', fields: { Due: '2027-03-01' } });
  const back = await w.crm.back(w.crm.list().done[0].n); // 되돌리기도 카드로 묻는다
  const b = await w.crm.view(back.key);
  assert.equal(b.rows.find((x) => x.key === 'due').value, '2027-02-01');
});
test('본 뒤에 그쪽이 바뀌면 올리지 않고 다시 보여 준다', async () => {
  const w = world();
  await w.crm.made(['p1']); let v = await w.crm.view('project:p1'); await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  w.p.stage = 'done'; await w.crm.made(['p1']); v = await w.crm.view('project:p1');
  w.db.get('c1').Due = '2027-09-09';
  const n = w.writes().length;
  const r = await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  assert.equal(r.again, true); assert.equal(w.writes().length, n);
});
test('이미 같은 이름이 있으면 새로 만들지 않고, 이으면 무엇이 바뀌는지 먼저 보여 준다', async () => {
  const w = world();
  w.db.set('old', { Id: 'old', Name: '과제 A', Account: '고객A', Status: 'Hold', Due: '' });
  await w.crm.made(['p1']); const v = await w.crm.view('project:p1');
  assert.deepEqual(v.found.map((x) => x.id), ['old']);
  const r = await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  assert.equal(r.ok, false); assert.equal(r.found[0].id, 'old');
  const s = await w.crm.send('project:p1', { values: w.values(v), as: 'old' });
  assert.equal(s.linked, true); assert.equal(w.writes().length, 0);
  const v2 = await w.crm.view('project:p1');
  assert.equal(v2.item.op, 'update');
  assert.equal((await w.crm.send('project:p1', { values: w.values(v2), base: v2.base })).ok, true);
  assert.equal(w.db.size, 1);
});
test('답을 못 들은 등록이 아직 안 보이면 바로 또 만들지 않고, 중간에 찾기가 막혀도 그 표시를 잊지 않는다', async () => {
  const w = world();
  await w.crm.made(['p1']); const v = await w.crm.view('project:p1'); const again = () => w.crm.send('project:p1', { values: w.values(v), base: v.base, fresh: true });
  w.setFault({ create: { unsure: true } }); await again();
  w.setFault({ find: {} }); assert.equal((await again()).unsure, true);
  w.setFault(null); const n = w.writes().length;
  const r = await again(); assert.equal(r.ok, false); assert.match(r.error, /들어가는 중/); assert.equal(w.writes().length, n);
  w.later(4); assert.equal((await again()).ok, true); assert.equal(w.db.size, 1);
});
test('그쪽에서 남이 고친 칸은, 막혔다가 다시 눌러도 카드에 보이던 옛 값으로 덮지 않는다', async () => {
  const w = world();
  await w.crm.made(['p1']); const v = await w.crm.view('project:p1'); await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  const id = [...w.db.keys()][0]; w.p.stage = 'done'; await w.crm.made(['p1']);
  const card = await w.crm.view('project:p1');
  w.db.get(id).Account = '고객B';
  const r = await w.crm.send('project:p1', { values: w.values(card), base: card.base }); assert.equal(r.again, true);
  w.crm.edit('project:p1', w.values(card), { seen: true }); // 화면은 보이던 칸을 모두 돌려준다
  const next = await w.crm.view('project:p1');
  assert.deepEqual(next.rows.filter((x) => x.changed).map((x) => x.key), ['stage']);
  assert.equal((await w.crm.send('project:p1', { values: w.values(next), base: next.base })).ok, true);
  assert.equal(w.db.get(id).Account, '고객B');
});
test('비운 칸이 그쪽에 남아 있거나 돌려주지 않는 칸이 있으면 맞다고 하지 않는다', async () => {
  const w = world();
  await w.crm.made(['p1']); const v = await w.crm.view('project:p1'); await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  const id = [...w.db.keys()][0]; const row = w.db.get(id);
  w.db.set(id, new Proxy(row, { set: (o, k, x) => { if (k !== 'Account') o[k] = x; return true; } })); // 비워도 안 비워지는 곳
  await w.crm.add({ kind: 'project', id: 'p1' }); w.crm.edit('project:p1', { customer: '' });
  const card = await w.crm.view('project:p1'); const r = await w.crm.send('project:p1', { values: w.values(card), base: card.base });
  assert.deepEqual([r.ok, r.verified], [true, false]); assert.match(r.warn, /고객/);
});
test('고를 것이 있는 칸은 화면이 그대로 그릴 수 있는 모양으로 준다', async () => {
  const w = world(); await w.crm.made(['p1']); const v = await w.crm.view('project:p1');
  const stage = v.rows.find((r) => r.key === 'stage');
  assert.ok(Array.isArray(stage.options) && stage.options.some((o) => o.value === stage.value && o.label));
});
test('보냈는데 답을 못 들으면, 다시 누를 때 이미 만들어졌는지 먼저 찾는다', async () => {
  const w = world();
  await w.crm.made(['p1']); const v = await w.crm.view('project:p1');
  w.setFault({ create: { after: true, unsure: true } });
  const r = await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  assert.equal(r.unsure, true); w.setFault(null);
  const again = await w.crm.send('project:p1', { values: w.values(v), base: v.base, fresh: true });
  assert.equal(again.ok, false); assert.equal(again.found.length, 1);
  assert.equal(w.db.size, 1, '둘이 되지 않는다');
});
test('꼭 필요한 칸이 비면 올리지 않고, 연락처는 가린 뒤 다시 보여 준다', async () => {
  const w = world();
  const { key } = await w.crm.add({ kind: 'voc', blank: true });
  assert.deepEqual((await w.crm.send(key, { values: { title: '' } })).missing, ['title']);
  const r = await w.crm.send(key, { values: { title: '문의', text: '담당 연락처 010-1234-5678' } });
  assert.equal(r.ok, false); assert.equal(w.writes().length, 0);
});
test('자료를 먹였을 때: VOC 같은 것만 묻고, 볼 때 나눈다', async () => {
  const w = world();
  assert.equal(looksVoc({ title: '점심 메뉴', text: '오늘은 국밥' }), false); assert.equal(looksVoc(w.feeds.f1), true);
  w.crm.feed(w.feeds.f1);
  const [item] = w.crm.list().items;
  const v = await w.crm.view(item.key);
  assert.equal(v.rows.find((r) => r.key === 'title').value, '불량 원인 분석 요청'); assert.equal(v.rows.find((r) => r.key === 'severity').text, '높음');
});
test('내 이슈: 처음에 있던 것은 묻지 않고, 바뀐 것만 묻는다. 저장소가 끊기면 넘어간다', async () => {
  const w = world();
  const one = { id: 'i1', title: '이슈', updatedAt: '2027-01-01', severity: 'mid', status: 'open' };
  w.setIssues([one]); assert.equal((await w.crm.scan()).length, 0);
  w.setIssues(null); await w.crm.scan();
  w.setIssues([{ ...one, updatedAt: '2027-01-02' }]); assert.equal((await w.crm.scan()).length, 1);
});
test('기록은 덧붙이기만 하고, "안 올릴래"는 바뀌기 전까지 다시 묻지 않는다', async () => {
  const w = world();
  w.records.push({ id: 'r1', project: 'p1', kind: 'decision', title: '일정 확정', day: '2027-01-02' });
  await w.crm.made(['r1']); const v = await w.crm.view('project:p1'); await w.crm.send('project:p1', { values: w.values(v), base: v.base });
  w.records.unshift({ id: 'r2', project: 'p1', kind: 'result', title: '시험 통과', day: '2027-01-04' });
  await w.crm.made(['r2']); let v2 = await w.crm.view('project:p1');
  assert.deepEqual(v2.note, ['1/4 결과: 시험 통과']);
  w.crm.skip('project:p1'); await w.crm.made(['r2']); assert.equal(w.crm.list().items.length, 0);
  w.p.stage = 'hold'; await w.crm.made(['p1']); v2 = await w.crm.view('project:p1');
  await w.crm.send('project:p1', { values: w.values(v2), base: v2.base });
  assert.deepEqual(w.db.get('c1').notes, ['1/4 결과: 시험 통과']);
});
test('사람이 옮기는 길: 적을 글과 주소를 주고, 했다고 하면 기억한다', async () => {
  const w = world({ raw: { name: '업무 시스템', site: 'https://crm.example.internal/', kinds: { project: { new: 'https://crm.example.internal/new' } } } });
  await w.crm.made(['p1']); const v = await w.crm.view('project:p1');
  assert.equal(v.direct, false);
  const r = await w.crm.send('project:p1', { values: w.values(v) });
  assert.match(r.copy, /과제 이름: 과제 A/); assert.equal(r.open, 'https://crm.example.internal/new'); assert.equal(w.calls.length, 0);
  w.crm.byHand('project:p1', { values: w.values(v) });
  await w.crm.made(['p1']); assert.equal(w.crm.list().items.length, 0);
  w.p.due = '2027-05-05'; await w.crm.made(['p1']); assert.equal(w.crm.list().items[0].op, 'update');
});
test('crm_save는 바뀌는 칸을 카드로 보여 주고, 카드에서 본 값만 올린다', async () => {
  const w = world(); const save = require('../app/main/agent/tools/crm').find((t) => t.name === 'crm_save');
  const ctx = { crm: w.crm, ledger: { get: () => ({ projects: () => [{ id: 'p1', name: '과제 A' }] }) } };
  const card = await save.preview({ kind: 'project', target: '과제 A' }, ctx);
  assert.match(card.title, /등록할까/); assert.match(card.body, /과제 A/); assert.match(card.body, /고객A/); assert.deepEqual(w.writes(), []);
  const r = await save.run({}, { ...ctx, approved: card.bind });
  assert.equal(r.ok, true, r.summary); assert.equal(r.verified, true); assert.equal(w.db.get('c1').Name, '과제 A');
  w.p.due = '2027-03-01'; const next = await save.preview({ kind: 'project', target: '과제 A' }, ctx);
  assert.match(next.title, /고칠까/); assert.match(next.body, /→/);
  await assert.rejects(save.preview({ kind: 'project', target: '없는 과제' }, { ...ctx, ledger: { get: () => ({ projects: () => [] }) } }), /찾지 못했다/);
});
