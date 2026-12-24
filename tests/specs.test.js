'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validate } = require('../scripts/specs-validate');
const { root, json, files } = require('../scripts/specs-source');
const { catalogs } = require('../scripts/specs-runtime');
const { createConfig, DEFAULTS } = require('../app/main/config');
const { loadConnections } = require('../app/main/integrations/schema');
const { normalizeIssue } = require('../app/main/team/schema');
const { loadCases } = require('../scripts/eval-rules');
const { parseVersion } = require('../app/main/opencode/locate');
const { createOpenCodeEngine } = require('../app/main/opencode/engine');

const schema = (name) => json('specs/' + name + '.schema.json');
function accepts(name, example, label) {
  assert.deepEqual(validate(schema(name), example), [], label);
}
function rejects(name, example, label) {
  assert.notEqual(validate(schema(name), example).length, 0, label);
}

test('생성한 규격이 코드와 같은지 확인한다', () => {
  const run = spawnSync(process.execPath, ['scripts/specs.js', '--check'], { cwd: root, encoding: 'utf8' });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('Electron 없이 규격을 검사하고 어긋난 파일, 채널, 설정 설명을 알려 준다', () => {
  const invoke = (setup) => spawnSync(process.execPath, ['-e', [
    "const fs = require('node:fs');",
    "const Module = require('node:module');",
    'const load = Module._load;',
    "Module._load = (name, ...args) => { if (name === 'electron') throw new Error('Electron'); return load(name, ...args); };",
    'const read = fs.readFileSync;',
    setup,
    "process.argv = [process.execPath, 'scripts/specs.js', '--check'];",
    "require('./scripts/specs.js');"
  ].join('\n')], { cwd: root, encoding: 'utf8' });
  const unchanged = invoke('');
  assert.equal(unchanged.status, 0, unchanged.stderr);
  for (const [setup, message] of [
    ["fs.readFileSync = (p, ...args) => String(p).endsWith('tools.json') ? '{}' : read(p, ...args);", /코드와 다른 규격 파일\nspecs\/tools\.json/],
    ["const list = fs.readdirSync; fs.readdirSync = (p, ...args) => (/specs.features$/.test(String(p)) ? [...list(p, ...args), 'gone.json'] : list(p, ...args));", /specs\/features\/gone\.json \(없어진 기능\)/],
    ["fs.readFileSync = (p, ...args) => String(p).endsWith('preload.js') ? read(p, ...args).replace('pet:ready', 'pet:missing') : read(p, ...args);",
      /pet:missing 본체 처리기가 필요/],
    ["require('./app/main/config').DEFAULTS.care.sample = true;", /care\.sample의 한국어 설명/]
  ]) {
    const result = invoke(setup);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
  }
});

test('정책 예시와 앱 기본값을 받고 잘못된 설정 항목은 거절한다', () => {
  const name = 'policy';
  accepts(name, json('policy.example.json'), 'policy.example.json');
  accepts(name, { defaults: DEFAULTS }, 'DEFAULTS');
  const settings = { locked: { llm: { timeoutSec: 9999 } }, other: true };
  accepts(name, settings, '범위를 넘은 수와 모르는 이름은 앱이 받아들인다.');
  const config = createConfig({
    file: 'settings.json', policyFiles: ['policy.json'], readOnly: true,
    readFile: (file) => JSON.stringify(path.basename(file) === 'policy.json' ? settings : {})
  });
  assert.equal(config.get().llm.timeoutSec, schema(name).$defs.settings.properties.llm.properties.timeoutSec['x-cemong-appliedRange'].maximum);
  assert.equal(config.policy().broken, false);
  for (const item of [
    { defaults: [] }, { defaults: { opencode: { transport: 'other' } } },
    { defaults: { pack: {}, packs: { enabled: ['../ce'] } } }, { locked: { pet: { visible: 'true' } } },
    { locked: { 'packs.enabled': ['ce'] } }, { locked: { 'llm.timeoutSec': '60' } },
    { locked: { proactive: { morning: '24:10' } } }, { redactPatterns: [{ type: '표식', pattern: '[' }] }
  ]) rejects(name, item, '앱 정책 검사에서 거절하는 값');
});

test('두 연결 예시와 가져오기 형식을 실제 파일 읽기 규칙과 함께 확인한다', () => {
  const name = 'connections';
  for (const file of ['connections.example.json', 'connections.fake.json']) {
    const value = json(file);
    accepts(name, value, file);
    const runtime = loadConnections([], path.join(root, file));
    assert.deepEqual(runtime.errors, [], file);
    assert.equal(runtime.entries.size, value.mcp.length + value.api.length, file);
  }
  accepts(name, {
    mcp: null,
    mcpServers: {
      local: { type: 'local', command: ['example.exe', '--stdio'], environment: { APP_MODE: 'local' } },
      remote: { type: 'remote', url: 'https://mcp.example.internal/mcp', headers: { Authorization: 'Bearer {env:DEMO_TOKEN}' } }
    }
  }, 'OpenCode 및 mcpServers 가져오기');
  accepts(name, { api: [{ id: 'api', baseUrl: 'https://api.example.internal', tools: [
    { name: 'search', description: '검색', method: 'pOsT', risk: 'read', path: '/search' }
  ] }] }, '앱은 HTTP 메서드의 대소문자를 구분하지 않는다.');
});

test('연결 방식 충돌, 인증 값, 이름 중복, 위험 분류와 경로를 검사한다', () => {
  const mcp = { id: 'wiki', url: 'https://mcp.example.internal/mcp' };
  const api = { id: 'api', baseUrl: 'https://api.example.internal', tools: [
    { name: 'save', description: '저장', method: 'POST', risk: 'write', path: '/docs/{id}' }
  ] };
  for (const item of [
    { mcp: [{ ...mcp, command: 'demo.exe' }] },
    { mcp: [{ ...mcp, auth: { type: 'oauth', clientSecret: '예시' } }] },
    { mcp: [{ id: 'local', command: 'demo.exe', env: { PATH: '예시' } }] },
    { mcp: [{ ...mcp, headers: { Host: '예시' } }] },
    { mcp: [{ ...mcp, auth: { type: 'bearer' }, secretHeaders: ['Authorization'] }] },
    { schema: 2 }, { mcp: [mcp, { ...mcp, id: 'WIKI' }] },
    { api: [{ ...api, test: '/docs/123' }] },
    { api: [{ ...api, tools: [{ ...api.tools[0], path: '/%2e%2e/save' }] }] },
    { api: [{ ...api, tools: [{ ...api.tools[0], method: 'DELETE', risk: 'read' }] }] },
    { api: [{ ...api, tools: [{ ...api.tools[0], method: 'GET', body: {} }] }] }
  ]) rejects('connections', item, '앱 연결 검사에서 거절하는 값');
});

test('팀 이슈 저장 형식은 필수 필드, 날짜와 글자 수를 확인한다', () => {
  const name = 'team-issue';
  const result = normalizeIssue({ title: '제목', summary: '요약' }, {
    author: { id: 'example', name: '예시 작성자' }, now: new Date('2024-02-29T00:00:00Z')
  });
  assert.equal(result.ok, true);
  accepts(name, result.issue, '정규화한 이슈');
  rejects(name, { ...result.issue, due: '2023-02-29' }, '없는 날짜');
  rejects(name, { ...result.issue, summary: '글'.repeat(601) }, '너무 긴 요약');
  rejects(name, { ...result.issue, feedId: 'example' }, '공유하지 않는 필드');
  rejects(name, { ...result.issue, status: 'closed' }, '닫은 시각 누락');
});

test('동봉된 업무 묶음 모두와 모든 기본 품질 문항을 확인한다', () => {
  const { packs } = catalogs();
  assert.ok(DEFAULTS.packs.enabled.every((id) => packs.some((pack) => pack.id === id)));
  for (const pack of packs) accepts('pack', JSON.parse(JSON.stringify(pack)), pack.id);
  rejects('pack', { id: '../ce' }, '잘못된 묶음 ID');
  const job = { id: 'hello', at: '12:00', text: '인사' };
  rejects('pack', { id: 'example', jobs: [job, job] }, '겹치는 묶음 작업');
  const caseFiles = files('eval/cases').filter((file) => /^eval\/cases\/[^/]+\.json$/.test(file));
  assert.ok(caseFiles.length > 0);
  for (const file of caseFiles) accepts('eval-case', json(file), file);
  assert.ok(loadCases(path.join(root, 'eval/cases'), []).length >= caseFiles.length);
  const example = json(caseFiles[0]);
  accepts('eval-case', { ...example, setup: { ...example.setup, files: [{ name: '업무.TXT', text: '내용' }] } }, '대문자 확장자');
  rejects('eval-case', { ...example, ask: [] }, '질문 누락');
  rejects('eval-case', { ...example, expect: { includesAll: [] } }, '판정 기준 누락');
  rejects('eval-case', { ...example, setup: { ...example.setup, files: [{ name: '../doc.txt', text: '내용' }] } }, '자료 파일 이름');
});

test('기록한 OpenCode 버전별로 자동 연결 방식과 모델 목록 옵션을 고른다', async (t) => {
  const spec = json('specs/opencode.json');
  for (const [version, major, kind] of [['1.19.6', 1, 'cli'], ['2.2.7', 2, 'server'], ['2.3.2', 2, 'server']]) {
    assert.deepEqual(parseVersion('opencode v' + version), { major, text: version });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-specs-'));
    const config = structuredClone(DEFAULTS);
    Object.assign(config.opencode, { model: 'example/model', allowedProviders: ['example'] });
    const factory = (kind) => () => ({ kind, start: async () => {}, close: async () => {}, alive: () => true });
    const commands = [];
    const engine = createOpenCodeEngine({
      getConfig: () => config, registry: { specs: () => [] }, dir, locate: () => 'opencode.exe',
      reap: async () => false, transports: { cli: factory('cli'), server: factory('server') },
      run: async (_exe, args) => {
        commands.push(args);
        return { out: args[0] === '--version' ? version : config.opencode.model };
      }
    });
    t.after(async () => { await engine.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    assert.deepEqual(await engine.prepare(), { ok: true }, version);
    assert.equal(engine.stats().via, kind, version);
    assert.ok(spec.versions.find((row) => row.version === version).transports.includes(kind));
    await engine.models();
    assert.deepEqual(commands.at(-1), spec.commands.models['v' + major], version);
  }
});
