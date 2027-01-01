'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readTable } = require('../app/main/crm/table');
const { createCrm } = require('../app/main/crm/service');
const { createIntegrations } = require('../app/main/integrations');
const { createConfig } = require('../app/main/config');
const { startFakeCorp } = require('../scripts/fake-corp');
const { main } = require('../scripts/crm');

const ROOT = path.resolve(__dirname, '..');
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-practice-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const site = path.join(root, 'site');
  fs.mkdirSync(site);
  const tableFile = path.join(site, 'crm.json');
  const connections = path.join(root, 'connections.json');
  return { root, tableFile, connections };
}

test('안내서의 JSON 본보기 세 가지와 연습 맞춤표를 읽고 점검한다', (t) => {
  const { root, tableFile, connections } = setup(t);
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'CRM.md'), 'utf8');
  const examples = [...docs.matchAll(/```json\r?\n([\s\S]+?)\r?\n```/g)].map((m) => JSON.parse(m[1]));
  assert.equal(examples.length, 5);
  const [name, rest, restConnection, mcp, mcpConnection] = examples;
  for (const [table, entry] of [[name], [rest, restConnection], [mcp, mcpConnection]]) {
    fs.writeFileSync(tableFile, JSON.stringify(table));
    if (entry) fs.writeFileSync(connections, JSON.stringify(entry));
    const read = readTable(tableFile);
    assert.deepEqual(read.problems, []);
    assert.equal(read.on, true);
    assert.ok(Object.values(read.kinds).every((kind) => kind.direct === Boolean(entry)));
    const lines = [];
    assert.equal(main([], { root, say: (line) => lines.push(line) }), 0, lines.join('\n'));
  }
  assert.deepEqual(readTable(path.join(ROOT, 'crm.fake.json')).problems, []);
});

test('점검 명령은 기본으로 파일을 읽고 start는 있는 파일을 그대로 둔다', (t) => {
  const { root, tableFile, connections } = setup(t);
  const lines = [];
  const run = (...args) => { lines.length = 0; return main(args, { root, say: (line) => lines.push(line) }); };
  assert.equal(run(), 1);
  assert.match(lines.join('\n'), /crm.cmd start/);
  assert.equal(run('start'), 0);
  assert.equal(run('check'), 0);
  fs.writeFileSync(tableFile, '{ 틀린 글');
  assert.equal(run('start'), 0);
  assert.equal(fs.readFileSync(tableFile, 'utf8'), '{ 틀린 글');
  assert.equal(run('check'), 1);
  assert.match(lines.join('\n'), /쉼표와 따옴표/);

  fs.copyFileSync(path.join(ROOT, 'crm.fake.json'), tableFile);
  assert.equal(run(), 1);
  assert.match(lines.join('\n'), /id가 'fake_crm'/);
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'connections.fake.json'), 'utf8'));
  const entry = config.api.find((item) => item.id === 'fake_crm');
  entry.tools = entry.tools.filter((tool) => tool.name !== 'get');
  entry.tools.find((tool) => tool.name === 'find').risk = 'off';
  fs.writeFileSync(connections, JSON.stringify(config));
  assert.equal(run(), 1);
  assert.match(lines.join('\n'), /project.find.*read/);
  assert.match(lines.join('\n'), /voc.get.*tools/);
});

test('가짜 CRM과 실제 연결로 등록 → 고치기와 기록 덧붙이기 → 되돌리기', async (t) => {
  const { root, connections } = setup(t);
  const server = await startFakeCorp({ port: 0 });
  t.after(() => server.close());
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'connections.fake.json'), 'utf8'));
  const entry = raw.api.find((item) => item.id === 'fake_crm');
  entry.baseUrl = server.apiBaseUrl + '/crm';
  fs.writeFileSync(connections, JSON.stringify({ schema: 1, api: [entry] }));
  const config = createConfig({ file: path.join(root, 'settings.json') });
  const values = new Map();
  const secrets = {
    getNamed: (name, binding) => values.get(binding)?.[name] || '',
    setNamed(name, binding, value) {
      values.set(binding, { ...values.get(binding), [name]: value });
      return { ok: true, saved: Boolean(value) };
    }
  };
  const requests = [];
  const manager = createIntegrations({ file: connections, config, secrets, fetch(url, options) {
    requests.push([options.method, new URL(url).pathname]);
    return fetch(url, options);
  } });
  t.after(() => manager.close());
  manager.list();
  assert.equal((await manager.setEnabled('fake_crm', true)).ok, true);
  assert.equal((await manager.setSecret('fake_crm', server.token, 'Authorization')).ok, true);
  assert.equal((await manager.test('fake_crm')).ok, true);

  const table = readTable(path.join(ROOT, 'crm.fake.json'));
  const project = { id: 'p1', name: '연습 과제', stage: 'doing', due: '2027-02-01' };
  const records = [];
  const ledger = {
    open: () => ({ project, records, due: [] }),
    project: () => project,
    record: (id) => records.find((record) => record.id === id)
  };
  const store = new Map();
  const kv = { get: (key, fallback) => structuredClone(store.get(key) ?? fallback), set: (key, value) => store.set(key, structuredClone(value)) };
  const crm = createCrm({ table: () => table, work: manager.work, kv, ledger: () => ledger, getConfig: config.get });
  const submit = (key, view, changes = {}) => crm.send(key, {
    base: view.base, values: { ...Object.fromEntries(view.rows.map((row) => [row.key, row.value])), ...changes }
  });

  await crm.made(['p1']);
  const key = 'project:p1';
  let view = await crm.view(key);
  assert.equal(server.state.crm.Project.size, 0);
  requests.length = 0;
  const created = await submit(key, view);
  assert.deepEqual([created.op, created.verified], ['create', true], JSON.stringify(created));
  assert.deepEqual(requests.map(([method]) => method), ['GET', 'POST', 'GET']);
  assert.equal(server.state.crm.Project.get(created.id).ExternalKey, 'cemong-p1');
  assert.deepEqual((await crm.find('project', project.name)).items.map((item) => item.id), [created.id]);

  project.due = '2027-03-01';
  records.push({ id: 'r1', kind: 'result', title: '연습 시험 통과', day: '2027-01-01' });
  await crm.made(['p1']);
  view = await crm.view(key);
  requests.length = 0;
  const updated = await submit(key, view);
  assert.deepEqual([updated.op, updated.verified], ['update', true], JSON.stringify(updated));
  assert.deepEqual(requests.map(([method]) => method), ['GET', 'PATCH', 'POST', 'GET']);
  const row = server.state.crm.Project.get(created.id);
  assert.equal(row.Due, '2027-03-01');
  assert.deepEqual(row.Notes, ['1/1 결과: 연습 시험 통과']);

  const undo = await crm.back(crm.list().done[0].n);
  assert.equal(undo.ok, true);
  assert.equal(row.Due, '2027-03-01');
  const undone = await submit(undo.key, await crm.view(undo.key));
  assert.equal(undone.verified, true, JSON.stringify(undone));
  assert.equal(row.Due, '2027-02-01');
  assert.equal(row.Notes.length, 1);

  const voc = await crm.add({ kind: 'voc', blank: true });
  const made = await submit(voc.key, await crm.view(voc.key), { title: '연습 문의', text: '답변 요청' });
  assert.deepEqual([made.op, made.verified], ['create', true], JSON.stringify(made));
  assert.equal(server.state.crm.Voc.get(made.id).Body, '답변 요청');
  assert.deepEqual((await crm.find('voc', '연습 문의')).items.map((item) => item.id), [made.id]);
});
