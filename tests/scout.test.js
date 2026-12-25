'use strict';
// 둘러보기가 주소의 정체와 로그인 방식을 맞히는지, 그리고 정해 둔 선(읽기만, 그 서버만, 비밀값 없이)을 넘지 않는지 본다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { main, parseArgs, cleanUrl } = require('../scripts/scout');
const { lookPc, readFacts, lookOpenCode } = require('../scripts/scout/pc');
const { pcLines } = require('../scripts/scout/report');
const { createGetter } = require('../scripts/scout/http');
const { readSheet, render, FILE } = require('../scripts/align/sheet');

const MARK = '사내본문표시글자';
const DOC = fs.readFileSync(path.join(__dirname, 'fixtures', 'align', 'swagger2-mail.json'), 'utf8');

// routes: 길 → [상태, 머리말, 본문]. 없는 길은 other(기본 404).
async function serve(t, routes, other = [404, {}, MARK]) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    const [status, headers, body] = routes[req.url] || routes[req.url.split('?')[0]] || other;
    res.writeHead(status, { ...(typeof body === 'object' ? { 'content-type': 'application/json' } : {}), ...headers });
    res.end(typeof body === 'object' ? JSON.stringify(body) : body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, origin: `http://127.0.0.1:${server.address().port}` };
}

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-scout-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const said = [];
  return { root, said, run: (...argv) => { said.length = 0; return main(argv, { root, say: (x) => said.push(x) }); }, text: () => said.join('\n'), saved: () => fs.readFileSync(path.join(root, 'align', '둘러본것.txt'), 'utf8') };
}
const html = (body) => [200, { 'content-type': 'text/html; charset=utf-8' }, `<html>${MARK}${body}</html>`];
const kindsOf = (r) => r.kinds.map((k) => `${k.kind}${k.sure ? '' : '?'}`);

test('정체 표: 주소 하나로 무엇인지, 맞춤표에 무엇을 적는지 알아낸다', async (t) => {
  const oidc = { issuer: 'https://sso.example.internal/realms/a', token_endpoint: 'https://sso.example.internal/t', authorization_endpoint: 'https://sso.example.internal/a', grant_types_supported: ['authorization_code', 'client_credentials'], code_challenge_methods_supported: ['S256'] };
  const cases = [
    ['API 문서', '/', { '/': html(''), '/v2/api-docs': [200, {}, DOC] }, ['openapi'], { 방식: 'API' }],
    ['Swagger 화면이 가리키는 문서', '/swagger-ui/index.html', { '/swagger-ui/index.html': html('<script>window.ui = { configUrl: "/docs/swagger-config" }</script>'), '/docs/swagger-config': [200, {}, { urls: [{ url: '/docs/group/openapi-mail' }] }], '/docs/group/openapi-mail': [200, {}, DOC] }, ['openapi'], { 방식: 'API' }],
    ['회사 로그인 서버', '/realms/a/account', { '/realms/a/account': html(''), '/realms/a/.well-known/openid-configuration': [200, {}, oidc] }, ['oidc'], {}],
    ['LLM(목록이 보임)', '/v1', { '/v1/models': [200, {}, { data: [{ id: 'corp-chat' }] }] }, ['llm'], { 주소: '/v1', 모델: 'corp-chat' }],
    ['LLM(키가 있어야 함)', '/', { '/': html(''), '/v1/models': [401, { 'www-authenticate': 'Bearer' }, { error: 'key' }] }, ['llm?'], { 주소: '/v1', 로그인: '키' }],
    ['MCP(로그인 안내)', '/mcp', { '/mcp': [401, { 'www-authenticate': 'Bearer resource_metadata="x"' }, {}], '/.well-known/oauth-protected-resource': [200, {}, { resource: '', authorization_servers: ['https://sso.example.internal'] }] }, ['mcp'], { 방식: 'MCP', 주소: '/mcp', 로그인: '회사 로그인', '로그인 서버': 'https://sso.example.internal' }],
    ['MCP(길마다 따로 있는 로그인 안내)', '/tools/mcp', { '/tools/mcp': [401, { 'www-authenticate': 'Bearer resource_metadata="/.well-known/oauth-protected-resource/tools/mcp"' }, {}], '/.well-known/oauth-protected-resource/tools/mcp': [200, {}, { resource: '/tools/mcp', authorization_servers: ['https://sso.example.internal'] }] }, ['mcp'], { 주소: '/tools/mcp', '로그인 서버': 'https://sso.example.internal' }],
    ['MCP(POST만 받음)', '/mcp', { '/mcp': [405, { allow: 'POST' }, ''] }, ['mcp?'], { 방식: 'MCP', 주소: '/mcp' }],
    ['하위 경로의 위키', '/confluence/pages/viewpage.action', { '/confluence/pages/viewpage.action': [302, { location: '/confluence/login.action', 'x-confluence-request-time': '1' }, ''], '/confluence/rest/api/space': [401, {}, ''] }, ['confluence'], { 방식: 'Confluence', 주소: '/confluence' }],
    ['누구나 읽는 이슈', '/', { '/': html(''), '/rest/api/2/serverInfo': [200, {}, { version: '9', baseUrl: 'https://jira.example.internal' }] }, ['jira'], { 방식: 'Jira', 주소: '' }],
    ['메일 서버', '/owa/', { '/owa/': [302, { location: '/owa/auth/logon.aspx', 'x-feserver': 'A' }, ''] }, ['exchange'], {}],
    ['문서 서버', '/', { '/': [401, { microsoftsharepointteamservices: '16', 'www-authenticate': 'NTLM' }, ''] }, ['sharepoint'], {}],
    ['소스 저장소', '/', { '/': html('<meta content="GitLab" property="og:site_name">') }, ['gitlab'], {}],
    ['메신저', '/', { '/': html(''), '/api/v4/system/ping': [200, {}, { status: 'OK', ActiveSearchBackend: 'x' }] }, ['mattermost'], {}],
    ['그냥 화면', '/', { '/': html('') }, ['web'], {}]
  ];
  const { fieldsOf } = require('../scripts/scout/report');
  for (const [name, where, routes, kinds, wants] of cases) {
    const s = await serve(t, routes);
    const w = makeRoot(t);
    const { results: [r], code } = await w.run(s.origin + where);
    assert.deepEqual([code, kindsOf(r)], [0, kinds], name);
    const got = fieldsOf(r);
    for (const [k, v] of Object.entries(wants)) assert.equal(got[k], k === '주소' ? s.origin + v : v, `${name} ${k}`);
    if (!Object.keys(wants).length) assert.deepEqual(got, {}, name);
    // 어디서도 읽기만, 비밀값 없이, 정한 횟수 안에서
    assert.ok(s.seen.length <= 16 && s.seen.every((x) => x.method === 'GET' && !x.headers.authorization && !x.headers.cookie), name);
    assert.equal(new Set(s.seen.map((x) => x.url)).size, s.seen.length, `${name}: 같은 길을 두 번 묻지 않는다`);
    assert.doesNotMatch(w.text() + w.saved(), new RegExp(MARK), name);
  }
});

test('로그인 방식: Windows, 키, 아이디와 비밀번호, 웹 로그인(SAML 포함)을 가리고 http→https 이사는 로그인으로 보지 않는다', async (t) => {
  const other = await serve(t, {});
  const cases = [
    [[401, { 'www-authenticate': 'Negotiate, NTLM' }, ''], ['Windows'], []],
    [[401, { 'www-authenticate': 'Bearer realm="secret-zone"' }, ''], ['키'], []],
    [[401, { 'www-authenticate': 'Basic realm="secret-zone"' }, ''], ['아이디와 비밀번호'], []],
    [[302, { location: `${other.origin}/saml/login?SAMLRequest=abc` }, ''], ['웹 로그인'], [other.origin]],
    [[302, { location: 'https://sso.example.internal/authorize?state=hidden' }, ''], ['웹 로그인'], ['https://sso.example.internal']],
    [html('<form method="post" action="https://sso.example.internal/idp"><input name="SAMLRequest"></form>'), ['웹 로그인'], ['https://sso.example.internal']],
    [[302, { location: '/home' }, ''], [], []]
  ];
  for (const [first, ways, servers] of cases) {
    const s = await serve(t, { '/': first });
    const w = makeRoot(t);
    const { results: [r] } = await w.run(s.origin);
    assert.deepEqual([r.login.ways, r.login.servers], [ways, servers], JSON.stringify(first[1]));
    assert.doesNotMatch(w.text() + w.saved(), /secret-zone|hidden|SAMLRequest/);
  }
  assert.equal(other.seen.length, 0, '다른 서버로는 가지 않는다');
});

test('무엇을 물어도 로그인부터 시키는 서버의 401을 LLM이나 메일 서버로 착각하지 않는다', async (t) => {
  const s = await serve(t, {}, [401, { 'www-authenticate': 'Negotiate' }, { error: 'login' }]);
  const { results: [r] } = await makeRoot(t).run(`${s.origin}/portal`);
  assert.deepEqual([kindsOf(r), r.login.ways], [[], ['Windows']]);
  // 사람이 무엇인지 말해 주면 그 말을 믿고, 아는 것(주소와 로그인)을 적는다.
  const gate = await serve(t, {}, [401, { 'www-authenticate': 'Bearer' }, { error: 'login' }]);
  const w = makeRoot(t);
  const { results: [llm] } = await w.run(`${gate.origin}/v1`, '--as=사내 LLM API');
  assert.deepEqual(kindsOf(llm), ['llm?']);
  assert.deepEqual([readSheet(w.root).values['연결 사내 LLM API'].주소, readSheet(w.root).values['연결 사내 LLM API'].로그인], [`${gate.origin}/v1`, '키']);
  const portal = await serve(t, {}, [302, { location: `${s.origin}/start` }, '']);
  await w.run(portal.origin, '--as=포털');
  const p = readSheet(w.root).values['연결 포털'];
  assert.deepEqual([p.방식, p.주소, p.로그인, p['로그인 서버']], ['API', portal.origin, '웹 로그인', [s.origin]]);
});

test('서버가 바쁘다고 하면 바로 멈추고, 물어보는 횟수와 답의 크기에 끝이 있고, 다른 서버는 부르지 못한다', async (t) => {
  const busy = await serve(t, { '/': html('') }, [429, {}, '']);
  const w = makeRoot(t);
  const { results: [r] } = await w.run(busy.origin);
  assert.equal(busy.seen.length, 2);
  assert.match(r.note, /바쁘다고/);
  const big = await serve(t, { '/': [200, {}, 'x'.repeat(5 * 1024 * 1024)] });
  const g = createGetter({ origin: big.origin, limit: 2 });
  assert.ok((await g.get('/')).text.length <= 2 * 1024 * 1024);
  await g.get('/a');
  assert.equal((await g.get('/b')).code, 'LIMIT');
  await assert.rejects(g.get('https://other.example.internal/'), /다른 서버/);
  assert.equal(big.seen.length, 2);
  const sly = await serve(t, { '/': html('<script>url: "//who:pass@127.0.0.1/openapi.json"</script>') });
  await createGetter({ origin: sly.origin }).get(`//who:pass@${new URL(sly.origin).host}/openapi.json`);
  await w.run(sly.origin);
  assert.ok(sly.seen.length > 1 && sly.seen.every((r) => !(r.headers || {}).authorization), '문서에 적힌 주소에 섞인 로그인 정보도 보내지 않는다');
  const slow = http.createServer(() => {});
  await new Promise((done) => slow.listen(0, '127.0.0.1', done));
  t.after(() => { slow.closeAllConnections(); slow.close(); });
  const late = await createGetter({ origin: `http://127.0.0.1:${slow.address().port}`, timeoutMs: 100 }).get('/');
  assert.deepEqual([late.ok, late.code], [false, 'ETIMEDOUT']);
});

test('찾은 문서를 저장하고 맞춤표의 빈칸만 채운다. 사람이 적은 값과 고칠 것이 있는 표는 그대로 둔다', async (t) => {
  const s = await serve(t, { '/v2/api-docs': [200, {}, DOC] });
  const w = makeRoot(t);
  await w.run(s.origin, '--as=메일');
  const sheet = readSheet(w.root);
  assert.deepEqual([sheet.problems, sheet.values['연결 메일'].방식, sheet.values['연결 메일']['API 문서']], [[], 'API', `127-0-0-1-${new URL(s.origin).port}-api.json`]);
  assert.equal(fs.readFileSync(path.join(w.root, 'align', sheet.values['연결 메일']['API 문서']), 'utf8'), DOC);
  assert.match(w.text(), /\[연결 메일\]에 적었어요: .*주소/);

  fs.writeFileSync(path.join(w.root, FILE), render({ '연결 메일': { 주소: 'https://mail.example.internal' }, '사내 AI': { 모델: 'corp/glm' } }));
  await w.run(s.origin, '--as=연결 메일');
  const again = readSheet(w.root).values;
  assert.deepEqual([again['연결 메일'].주소, again['연결 메일'].방식, again['사내 AI'].모델], ['https://mail.example.internal', 'API', 'corp/glm']);
  assert.ok(fs.readdirSync(path.join(w.root, 'align', '사본')).length);
  await w.run(s.origin, '--as=메일');
  assert.match(w.text(), /이미 채워져/);

  await w.run(s.origin, '--as=회의실');
  assert.deepEqual([readSheet(w.root).problems, readSheet(w.root).values['연결 회의실']['영문 이름']], [[], `s-127-0-0-1-${new URL(s.origin).port}`]);

  const broken = '[연결 메일]\r\n주소 = 그냥 글\r\n';
  fs.writeFileSync(path.join(w.root, FILE), broken);
  await w.run(s.origin, '--as=메일');
  assert.match(w.text(), /고칠 것이 있어/);
  assert.equal(fs.readFileSync(path.join(w.root, FILE), 'utf8'), broken);
});

test('주소를 파일로 주면 차례로 보고, 결과 파일에는 주소마다 마지막 것만 남는다', async (t) => {
  const a = await serve(t, { '/': html('') });
  const w = makeRoot(t);
  fs.writeFileSync(path.join(w.root, '목록.txt'), `\uFEFF# 설명\r\n\r\n${a.origin}/?token=비밀값\r\nhttp://127.0.0.1:9/\r\n${a.origin}\r\n`);
  const { code, results } = await w.run('목록.txt');
  assert.deepEqual([code, results.length, Boolean(results[1].error)], [0, 2, true]);
  await w.run('목록.txt');
  const file = path.join(w.root, 'align', '둘러본것.txt');
  fs.appendFileSync(file, '\r\n내 메모: 담당자에게 물어봄\r\n');
  await w.run('목록.txt');
  const copies = fs.readdirSync(path.join(w.root, 'align', '사본'));
  assert.equal(copies.length, 1, '달라진 것이 있을 때만 사본을 남긴다');
  assert.match(fs.readFileSync(path.join(w.root, 'align', '사본', copies[0], '둘러본것.txt'), 'utf8'), /내 메모/);
  const saved = w.saved();
  assert.equal(saved.match(/^=== /gm).length, 2);
  assert.ok(saved.startsWith('\uFEFF') && !/[^\r]\n/.test(saved) && !saved.includes('비밀값'));
  assert.equal((await w.run('http://127.0.0.1:9/')).code, 1);
});

test('주소와 말을 바르게 읽는다', (t) => {
  const { root } = makeRoot(t);
  assert.equal(cleanUrl('https://user:pw@wiki.example.internal/a/b?key=1#c'), 'https://wiki.example.internal/a/b');
  assert.equal(cleanUrl('wiki.example.internal/a'), 'https://wiki.example.internal/a');
  assert.deepEqual(['file:///c:/a', 'javascript:alert(1)', '안녕', ''].map(cleanUrl), ['', '', '', '']);
  assert.throws(() => parseArgs(['--모름'], root), /모르는 말/);
  assert.throws(() => parseArgs(['없는파일.txt', '--as=메일', 'a.example.internal'], root), /주소 하나와/);
  assert.throws(() => parseArgs(['a.example.internal', '--as=업무 DB'], root), /업무 DB/);
  fs.writeFileSync(path.join(root, '많음.txt'), Array.from({ length: 31 }, (_, i) => `https://a.example.internal/${i}`).join('\n'));
  assert.throws(() => parseArgs(['많음.txt'], root), /30개까지/);
});

test('PC의 단서: 쓰고 있는 서버와 모델을 보여 주고, 사용자 이름과 프록시 비밀번호는 남기지 않는다', async () => {
  const raw = {
    domain: true, join: ['AzureAdJoined:NO', 'DomainJoined:YES'], klist: ['HTTP/wiki.example.internal', 'HTTP/WIKI.example.internal', 'cifs/files.example.internal', 'MSSQLSvc/db.example.internal'],
    proxyOn: 1, proxy: 'http=hong:pw1234@proxy.example.internal:8080;https=b', certs: 3, drivers: ['SQL Server', 'Microsoft Access Driver (*.mdb, *.accdb)', 'ODBC Driver 18 for SQL Server'], dsn: ['Excel Files', 'WORK'], drives: 'Z: \\\\files\\team', outlook: true, newOutlook: false, browser: 'ChromeHTML'
  };
  const home = 'C:\\Users\\hong';
  const exe = `${home}\\.local\\bin\\opencode.exe`;
  const calls = [];
  const run = async (file, args) => {
    calls.push([path.win32.basename(file), ...args.slice(0, 2)]);
    if (file === 'powershell.exe') return { out: `안내 글\r\n${JSON.stringify(raw)}` };
    return { out: args[0] === '--version' ? 'opencode v2.3.2' : 'corp/glm\n안내 글\ncorp/small\n' };
  };
  const p = await lookPc({ env: { USERPROFILE: home, APPDATA: `${home}\\AppData` }, exists: (f) => f === exe || f.endsWith('opencode.jsonc'), run });
  const text = pcLines(p).join('\n');
  assert.deepEqual(p.tickets.map((x) => x.host), ['wiki.example.internal', 'files.example.internal', 'db.example.internal']);
  assert.deepEqual([p.drivers, p.dsn, p.opencode.models], [['ODBC Driver 18 for SQL Server'], ['WORK'], ['corp/glm', 'corp/small']]);
  assert.ok(calls.some((c) => c[1] === 'models' && c[2] === '--standalone'), '2.x는 따로 뜨게 부른다');
  assert.match(text, /가입된 PC: 예[\s\S]*직접 지정\(proxy\.example\.internal:8080\)[\s\S]*2\.3\.2 · %USERPROFILE%[\s\S]*scout\.cmd wiki\.example\.internal/);
  assert.doesNotMatch(text, /hong|pw1234/);
  // 아무것도 알아내지 못한 PC에서도 할 일을 알려 준다.
  const none = pcLines({ ...readFacts(null), opencode: await lookOpenCode({ env: {}, exists: () => false }) }).join('\n');
  assert.match(none, /PowerShell이 막혀[\s\S]*못 찾았어요[\s\S]*주소를 복사해/);
});
