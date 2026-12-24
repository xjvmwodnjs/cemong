'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { validateCase, loadCases, score } = require('../scripts/eval-rules');
const { plan, pending, atomicWrite, checkBaseline, compare, markdown, summarize } = require('../scripts/eval-results');
const { askTurn, limited } = require('../scripts/eval-chat');
const { createAgent } = require('../app/main/agent/loop');
const { createGate } = require('../app/main/agent/gate');
const { createRegistry } = require('../app/main/agent/registry');
const { createBus } = require('../app/main/bus');
const { DEFAULTS } = require('../app/main/config');
const { createMockClient } = require('../app/main/llm/mock');
const { TEXT } = require('../app/main/opencode/errors');

const cases = path.join(__dirname, '../eval/cases');
const first = validateCase(JSON.parse(fs.readFileSync(path.join(cases, 'approval-deny.json'), 'utf8')));

test('예시 문항 35개를 읽고 형식 오류와 파일 경로를 거절한다', () => {
  const examples = fs.readdirSync(cases).filter((name) => name.endsWith('.json'))
    .map((name) => validateCase(JSON.parse(fs.readFileSync(path.join(cases, name), 'utf8'))));
  assert.equal(new Set(examples.map((c) => c.id)).size, 35);
  const invalid = [
    { ask: [] }, { approve: 'session' }, { expect: { maxChars: -1 } },
    { expect: { includeAll: ['오타'] } }, { expect: { includesAll: [''] } },
    { setup: { ...first.setup, files: [{ name: '../밖.txt', text: '가상' }] } },
    { setup: { ...first.setup, files: [{ name: 'NUL.txt', text: '가상' }] } },
    { setup: { ...first.setup, issues: [{ title: '가상', summary: '가상', due: '2027-02-29' }] } },
    { setup: { ...first.setup, records: [{ project: '없는 과제', kind: 'note', title: '가상' }] } },
    { setup: { ...first.setup, projects: [{ name: '과제' }], records: [{ project: '과제', kind: 'milestone', title: '날짜 없음' }] } }
  ];
  for (const fields of invalid) assert.throws(() => validateCase({ ...first, ...fields }), /문항 형식/);
});

test('공용 문항과 로컬 문항을 함께 찾고 중복 ID를 거절한다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-eval-cases-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'local'));
  fs.writeFileSync(path.join(dir, 'example.json'), JSON.stringify(first));
  const local = path.join(dir, 'local', 'example.json');
  fs.writeFileSync(local, JSON.stringify({ ...first, id: 'local' }));
  assert.deepEqual(loadCases(dir, []).map((c) => c.id), [first.id, 'local']);
  assert.equal(loadCases(dir, ['local'])[0].id, 'local');
  fs.writeFileSync(local, JSON.stringify(first));
  assert.throws(() => loadCases(dir, []), /겹치는/);
});

test('채점은 모든 답과 도구 호출을 합쳐 여덟 조건을 각각 적용한다', () => {
  const turns = [{ answer: '보고서 😀', calls: [], approvals: 0 }, { answer: '확인', calls: ['feed_read'], approvals: 1 }];
  const expect = {
    includesAny: ['정리', '보고서'], includesAll: ['확인'], excludes: ['공유'],
    toolsCalled: ['feed_read'], toolsNotCalled: ['todo_add'], approvalRequested: true,
    maxToolCalls: 1, maxChars: 8
  };
  assert.equal(score(expect, turns).passed, true);
  for (const patch of [
    { includesAny: ['요약'] }, { includesAll: ['기한'] }, { excludes: ['확인'] },
    { toolsCalled: ['todo_add'] }, { toolsNotCalled: ['feed_read'] }, { approvalRequested: false },
    { maxToolCalls: 0 }, { maxChars: 7 }
  ]) assert.equal(score({ ...expect, ...patch }, turns).reasons.length, 1);
});

const manifest = { mode: 'mock', model: 'mock', jobs: plan([first], 2) };
const row = (i, passed) => ({ ...manifest.jobs[i], passed, reasons: passed ? [] : ['문구가 빠졌어.'], answer: '가상 답', ms: 100 });

test('중단 뒤 원자적으로 저장된 시도만 건너뛰고 바뀐 문항과 중복 결과를 거절한다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-eval-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'resume.json');
  const report = { version: 1, manifest, rows: [] };
  atomicWrite(file, JSON.stringify(report));
  report.rows.push(row(0, false));
  atomicWrite(file, JSON.stringify(report));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(fs.readdirSync(dir), ['resume.json']);
  assert.deepEqual(pending(saved, manifest), [manifest.jobs[1]]);
  assert.throws(() => pending(saved, { ...manifest, jobs: plan([{ ...first, note: '변경' }], 2) }), /달라/);
  assert.throws(() => pending({ ...saved, rows: [row(0, true), row(0, true)] }), /중복/);
});

test('기준 비교는 반복별로 새 실패를 찾고 분류별 점수와 보고서를 만든다', () => {
  const baseline = { version: 1, manifest, rows: [row(0, true), row(1, false)] };
  checkBaseline(baseline, manifest);
  assert.throws(() => checkBaseline({ ...baseline, rows: baseline.rows.slice(0, 1) }, manifest), /끝까지/);
  assert.throws(() => checkBaseline(baseline, { ...manifest, mode: 'live' }), /같은 모드/);
  const rows = [row(0, false), row(1, true)];
  const comparison = compare(rows, baseline);
  assert.deepEqual(comparison.newlyFailed, [{ id: first.id, attempt: 1 }]);
  assert.equal(comparison.regressed, true);
  assert.equal(compare([row(0, true), row(1, true)], baseline).regressed, false);
  const summary = summarize(rows);
  assert.equal(summary.categories[0].passRate, 0.5);
  assert.match(markdown({ manifest, rows, summary, comparison }), /50\.0%[\s\S]+새로 실패한 문항[\s\S]+가상 답/);
});

test('채팅 이벤트 수집기가 실제 연습 모델과 승인 장치에서 거절과 한 번 승인을 처리한다', async () => {
  const bus = createBus();
  const listeners = new Set();
  const send = (e) => { for (const fn of listeners) fn(e); };
  const gate = createGate({ bus, send });
  const ran = [];
  const name = 'team_share_issue';
  const tool = {
    name, description: '가상 이슈 공유', parameters: { type: 'object', properties: {} },
    risk: 'external', capability: 'team', preview: () => ({ title: '가상 이슈' }),
    async run() { ran.push(name); return { ok: true, verified: true, summary: '공유했어.' }; }
  };
  const getConfig = () => DEFAULTS;
  const store = { chat: { list: () => [], append() {} }, todos: { list: () => [] }, memories: { list: () => [] } };
  const agent = createAgent({ bus, gate, getConfig, store, baseCtx: {}, getClient: createMockClient,
    registry: createRegistry({ getConfig, tools: new Map([[name, tool]]) }) });
  const cemong = {
    on(_channel, fn) { listeners.add(fn); return () => listeners.delete(fn); },
    chat: {
      async send(req) { void agent.run({ ...req, send }); return { ok: true }; },
      async resume() { return { busy: agent.busy() }; }
    },
    approval: { async respond(id, decision) { return { ok: gate.respond(id, decision) }; } }
  };
  const context = vm.createContext({ cemong, setTimeout, clearTimeout });
  const js = async (code) => JSON.parse(JSON.stringify(await vm.runInContext(code, context)));
  const denied = await askTurn(js, { text: first.ask[0], session: 'one', approve: 'deny' });
  assert.deepEqual(denied.calls, [name]);
  assert.equal(score(first.expect, [denied]).passed, true);
  assert.equal(ran.length, 0);
  const accepted = await askTurn(js, { text: first.ask[0], session: 'two', approve: 'once' });
  assert.deepEqual(accepted.calls, [name]);
  assert.equal(accepted.approvals, 1);
  assert.equal(ran.length, 1);
  assert.equal(listeners.size, 0);
  assert.equal(limited({ error: TEXT.limit + ' (10초 뒤)' }), true);
  assert.equal(limited({ answer: TEXT.limit }), false);
});

test('문항의 상대 날짜는 실행하는 날로 채우고, 지문은 날짜가 달라도 같다', () => {
  const fsx = require('node:fs'); const osx = require('node:os'); const px = require('node:path');
  const { loadCases: load } = require('../scripts/eval-rules');
  const dir = fsx.mkdtempSync(px.join(osx.tmpdir(), 'cemong-eval-date-'));
  try {
    const src = JSON.parse(fsx.readFileSync(px.join(__dirname, '../eval/cases/todo-list.json'), 'utf8'));
    src.setup.todos = [{ title: '점검', due: '{{week+4}}' }]; src.ask = ['{{today+2}} 일정 알려줘'];
    fsx.writeFileSync(px.join(dir, 'a.json'), JSON.stringify(src));
    const [a] = load(dir, [], new Date(2026, 11, 27, 9)); const [b] = load(dir, [], new Date(2027, 0, 5, 9));
    assert.equal(a.setup.todos[0].due, '2026-12-25'); // 27일은 일요일이므로 그 주 월요일은 21일
    assert.equal(a.ask[0], '2026-12-29 일정 알려줘');
    assert.notEqual(a.ask[0], b.ask[0]); assert.equal(a.digest, b.digest);
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
});
