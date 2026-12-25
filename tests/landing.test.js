'use strict';
// 사내 착륙 점검(landing.cmd)이 막힌 곳을 제대로 알아보고, 비밀이나 개인 설정을 내보내지 않는지 본다.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS } = require('../app/main/config');
const { readArgs, runLanding, verdict, report, latestQuality, GATES, MANUAL } = require('../scripts/landing');
const { runConformance } = require('../scripts/landing/conformance');
const { compareKit } = require('../scripts/landing/pc');
const { exportPolicy, writePolicy, leftovers } = require('../scripts/landing/files');
const { explain, knock } = require('../scripts/landing/network');
const { buildManifest, KIT_MANIFEST } = require('../scripts/package');
const { validate } = require('../scripts/specs-validate');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-landing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const gate = async (id, dir, extra = {}) => (await runLanding({ only: [id], dir, dataDir: path.join(dir, 'data'), ...extra })).items;
const byId = (items) => Object.fromEntries(items.map((i) => [i.id, i]));

describe('착륙 점검', () => {
  it('모르는 옵션과 관문 이름은 바로 알려준다', () => {
    assert.throws(() => readArgs(['--fast']), /모르는 옵션/);
    assert.throws(() => readArgs(['--only=pc,nope']), /관문 이름/);
    assert.equal(readArgs(['--only=ai']).ai, true, 'AI 관문을 직접 고르면 부르겠다는 뜻이다');
    assert.equal(readArgs([]).ai, false, '그냥 돌리면 사내 AI를 부르지 않는다');
  });

  it('받은 파일: 빠진 것과 달라진 실행기를 찾고, 사내에서 고친 앱 코드는 허용한다', async (t) => {
    const dir = temp(t);
    for (const [file, text] of [['app/main.js', 'a'], ['runtime/electron.exe', 'b'], ['docs/a.md', 'c']]) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); }
    assert.equal(await compareKit(dir), null, '목록이 없으면 개발 저장소로 본다');
    fs.writeFileSync(path.join(dir, KIT_MANIFEST), JSON.stringify(buildManifest(dir, { version: '9.9.9' })));
    assert.deepEqual((await compareKit(dir)).missing, []);
    fs.writeFileSync(path.join(dir, 'app/main.js'), 'z');
    fs.writeFileSync(path.join(dir, 'runtime/electron.exe'), 'z');
    fs.rmSync(path.join(dir, 'docs/a.md'));
    const kit = await compareKit(dir);
    assert.deepEqual([kit.missing, kit.changed.sort()], [['docs/a.md'], ['app/main.js', 'runtime/electron.exe']]);
  });

  it('팀 설정: 없음, 문법 오류, 규격 위반, 예시 값 그대로를 구분한다', async (t) => {
    const dir = temp(t);
    const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
    assert.equal(byId(await gate('files', dir)).policy_file.status, 'warn');
    put('policy.json', '{ "defaults": { }');
    assert.match(byId(await gate('files', dir)).policy_file.detail, /JSON 문법/);
    put('policy.json', JSON.stringify({ defaults: { opencode: { transport: 'fast' } } }));
    assert.equal(byId(await gate('files', dir)).policy_file.status, 'fail');
    fs.copyFileSync(path.join(ROOT, 'policy.example.json'), path.join(dir, 'policy.json'));
    fs.copyFileSync(path.join(ROOT, 'connections.example.json'), path.join(dir, 'connections.json'));
    const sample = byId(await gate('files', dir));
    assert.match(sample.policy_file.detail, /예시 값.*opencode\.allowedProviders|예시 값/);
    assert.equal(sample.connections_file.status, 'fail');
    assert.ok(leftovers(read('policy.example.json')).includes('locked.opencode.allowedProviders[1]'));
    put('policy.json', JSON.stringify({ defaults: { opencode: { model: 'company/glm' } }, locked: { opencode: { allowedProviders: ['company'] }, connections: { allowedHosts: ['other.test'] } } }));
    put('connections.json', JSON.stringify({ schema: 1, mcp: [{ id: 'wiki', label: '위키', url: 'https://wiki.test/mcp', auth: { type: 'none' } }] }));
    const real = byId(await gate('files', dir));
    assert.deepEqual([real.policy_file.status, real.policy_ai.status], ['ok', 'ok']);
    assert.match(real.connections_file.detail, /허용 주소에 없는 연결: wiki/);
  });

  it('지금 설정을 팀용으로 내보낼 때 개인 것은 빼고 규격에 맞게 만든다', (t) => {
    const dir = temp(t);
    const cfg = structuredClone(DEFAULTS);
    Object.assign(cfg.user, { id: 'me', name: '나만의이름' });
    Object.assign(cfg.pet, { character: 'cat', name: '냥이' });
    Object.assign(cfg.opencode, { path: 'C:\\Users\\me\\AppData\\Local\\corp\\opencode.exe', model: 'company/glm', allowedProviders: ['company'] });
    cfg.team.dir = 'Z:\\team';
    cfg.files.allowedDirs = ['C:\\Users\\me\\secret'];
    cfg.mail.folder = 'C:\\Users\\me\\mail';
    const { policy, notes } = exportPolicy(cfg, { localAppData: 'C:\\Users\\me\\AppData\\Local' });
    assert.deepEqual(validate(read('specs/policy.schema.json'), policy), []);
    assert.equal(policy.defaults.opencode.path, '%LOCALAPPDATA%\\corp\\opencode.exe');
    assert.deepEqual(policy.locked.opencode.allowedProviders, ['company']);
    assert.doesNotMatch(JSON.stringify(policy), /나만의이름|냥이|secret|Users/);
    assert.ok(notes.some((n) => n.includes('드라이브 문자')));
    cfg.opencode.path = 'C:\\Users\\me\\Desktop\\opencode.exe';
    assert.equal(exportPolicy(cfg, { localAppData: 'C:\\Users\\me\\AppData\\Local' }).policy.defaults.opencode.path, undefined);
    assert.equal(writePolicy({ dir, policy }), 'policy.json');
    assert.equal(writePolicy({ dir, policy }), 'policy.new.json', '이미 있는 파일은 덮어쓰지 않는다');
  });

  it('사내 연결: 길이 열렸는지, 못 쓰는 로그인 방식인지, 인증서·프록시 문제인지 구분한다', async (t) => {
    assert.equal(explain({ status: 401, auth: 'Bearer realm="x"', ms: 1 }).status, 'ok');
    assert.equal(explain({ status: 404, auth: '', ms: 1 }).status, 'ok');
    assert.match(explain({ status: 401, auth: 'Negotiate, NTLM', ms: 1 }).detail, /Kerberos/);
    assert.match(explain({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }).fix, /루트 인증서/);
    assert.equal(explain({ code: 'ENOTFOUND' }).status, 'fail');
    assert.equal(explain({ code: 'ENOTFOUND' }, { proxied: true }).status, 'warn');
    const seen = [];
    const server = http.createServer((req, res) => { seen.push(req); res.writeHead(401, { 'www-authenticate': 'Bearer' }); res.end('x'); });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
    t.after(() => server.close());
    const r = await knock(`http://127.0.0.1:${server.address().port}/mcp`);
    assert.equal(r.status, 401);
    assert.deepEqual([seen[0].method, seen[0].headers.authorization, seen[0].headers.cookie], ['GET', undefined, undefined]);
  });

  it('팀 폴더: 여러 프로그램이 동시에 올려도 온전한지 보고, 진짜 이슈는 건드리지 않고 흔적을 지운다', async (t) => {
    const dir = temp(t);
    const team = path.join(dir, 'team');
    fs.mkdirSync(path.join(team, 'issues'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ defaults: { team: { dir: team } } }));
    const items = byId(await gate('team', dir));
    assert.equal(items.team_together.status, 'ok', items.team_together.detail);
    assert.equal(items.team_clean.status, 'ok');
    assert.deepEqual(fs.readdirSync(team), ['issues']);
    assert.deepEqual(fs.readdirSync(path.join(team, 'issues')), []);
  });

  it('관문 하나가 뜻밖에 멈춰도 나머지를 마저 보고 막힘으로 남긴다', async (t) => {
    const dir = temp(t); const real = GATES.team;
    GATES.team = [real[0], async () => { throw new Error('임시 폴더를 못 씀'); }];
    t.after(() => { GATES.team = real; });
    const { items } = await runLanding({ only: ['team', 'links'], dir, dataDir: path.join(dir, 'data') });
    assert.deepEqual(items.map((i) => [i.id, i.status]), [['team_crash', 'fail'], ['links', 'skip']]);
  });

  it('사내 LLM API로 대화하는 팀이면 OpenCode 대신 그 API를 점검한다', async (t) => {
    const dir = temp(t);
    fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ defaults: { engine: { kind: 'api' } } }));
    const run = (ai) => runLanding({ only: ['opencode', 'ai'], ai, dir, dataDir: path.join(dir, 'data'), askLlm: async (_root, name) => (name === 'image' ? [{ id: 'image', label: '그림 보기', status: 'warn', detail: '없어요', fix: '적기' }] : [{ id: 'llm_hello', label: '짧은 답', status: 'fail', detail: '막힘', fix: '할 일' }]) });
    assert.deepEqual((await run(false)).items.map((i) => [i.id, i.status]), [['opencode', 'skip']]);
    assert.deepEqual((await run(true)).items.map((i) => [i.id, i.status, i.fix]), [['opencode', 'skip', ''], ['llm_hello', 'fail', '할 일'], ['image', 'skip', '적기']]);
  });

  it('OpenCode가 없으면 한 항목으로 멈추고 할 일을 알려준다', async () => {
    const r = await runConformance({ opencode: { ...DEFAULTS.opencode, path: 'C:\\없는 곳\\opencode.exe' } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.items.map((i) => [i.id, i.status]), [['installed', 'fail']]);
    assert.match(r.items[0].fix, /policy\.json/);
  });

  it('보고서는 다음 할 일 하나와 사람이 확인할 일을 담고, 폴더 이름과 연락처를 가린다', async (t) => {
    const dir = temp(t);
    const items = [{ stage: '이 PC', label: '가', status: 'warn', detail: '주의|내용', fix: '나중 일' }, { stage: '사내 AI', label: '나', status: 'fail', detail: '막힘', fix: '먼저 할 일' }];
    assert.match(verdict(items).next, /먼저 할 일/);
    assert.equal(verdict(items.slice(0, 1)).ready, true);
    const { md, json } = report({ items, facts: {}, gates: ['pc'] }, { version: '1.0.0', at: '2026-01-01 09:00' });
    assert.ok(md.includes('주의\\|내용') && md.includes('이번에 안 본 관문'));
    assert.equal(md.match(/^- \[ \]/gm).length, MANUAL.length);
    assert.equal(json.ready, false);
    fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ defaults: { 'hong@corp.test': 1 }, locked: {} }));
    assert.doesNotMatch(JSON.stringify(await gate('files', dir)), /hong@corp/);
    assert.ok(Object.keys(GATES).every((id) => GATES[id].length === 2));
  });

  it('답 품질은 끝까지 돈 진짜 결과만 본다', (t) => {
    const dir = temp(t);
    const save = (name, mode, total, rows = total) => fs.writeFileSync(path.join(dir, name), JSON.stringify({ manifest: { mode, model: 'm', jobs: Array(total).fill(0) }, rows: Array(rows).fill(0), summary: { total, passed: total, passRate: 1, averageMs: 1 } }));
    assert.equal(latestQuality(path.join(dir, 'none')), null);
    save('2026-01-01.json', 'real', 30);
    save('2026-01-02.json', 'mock', 30);
    save('2026-01-03.json', 'real', 30, 12);
    save('2026-01-04.json', 'real', 3);
    assert.equal(latestQuality(dir).at, '2026-01-01');
  });
});
