'use strict';

const { buildEnv, AGENT, TEXT_AGENT } = require('../app/main/opencode/settings');
const { secureUrl } = require('../app/main/integrations/oauthConfig');
const { source, captures, anchors, sorted, find, files } = require('./specs-source');

const prefix = 'app/main/opencode/';
const server = prefix + 'server.js';
const mcp = prefix + 'mcpServer.js';
const engine = prefix + 'engine.js';
const models = prefix + 'models.js';
const cli = prefix + 'cli.js';
const locate = prefix + 'locate.js';
const settings = prefix + 'settings.js';
const quoted = (text) => captures(text, /'([^']+)'/g);
const listen = (file) => find(file, /\.listen\([^,]+,\s*'([^']+)'/);
const serve = () => quoted(find(server, /spawn\(exe, \[([^\]]+)\]/));

const checkedVersions = [
  ['1.19.6', locate, ['cli']],
  ['2.2.7', locate, ['server', 'cli']],
  ['2.3.2', 'tests/specs.test.js', ['server', 'cli']]
];

function opencodeSpec() {
  const template = source(cli).match(/const args = \['run', \.\.\.\(v2 \? \[([^\]]+)\] : \[([^\]]+)\]\), (.+?), \.\.\.\(sessionId \? \[([^\]]+)\] : \[([^\]]+)\]\)\]/);
  if (!template) throw new Error(cli + '의 run 인자에서 버전별 옵션을 찾지 못했어.');
  const [options2, options1, common, resume, start] = template.slice(1).map(quoted);
  // 배열 바깥에 끼우는 인자는 이름만 적어 실행할 때 무엇이 들어가는지 보인다.
  const commonArgs = common.flatMap((arg) => arg === '--agent' ? [arg, '<agent>'] : arg === '--model' ? [arg, '<model>'] : [arg]);
  const remove = source(cli).match(/await exec\(exe, \[('session', 'delete'), \.\.\.\(v2 \? \[([^\]]+)\] : \[\]\), sessionId\]/);
  if (!remove) throw new Error(cli + '의 세션 삭제 인자를 확인해 줘.');
  anchors(cli, ['child.stdin.end(text']);
  anchors(engine, ["cfg.transport === 'auto' && found.major >= 2", "cfg.transport === 'server' && found.major < 2"]);
  const command = (word) => quoted(find(models, new RegExp("run\\([^,]+, \\[('" + word + "'[^\\n]*?)(?:\\],|\\], \\{)")));
  const launch = serve();
  const env = buildEnv({}, {}, {});
  env.OPENCODE_CONFIG_CONTENT = '<CE몽 설정 JSON>';
  const passwordVars = sorted(captures(source(server), /\b(OPENCODE_[A-Z_]+): password/g));
  return {
    description: 'CE몽이 지원하는 OpenCode 실행 파일, 명령, 통신 형식과 실행 환경을 정리합니다.',
    executables: sorted(captures(source(locate), /'((?:opencode)[-\w]*\.exe)'/g)),
    agents: [AGENT, TEXT_AGENT],
    versions: checkedVersions.map(([version, file, transports]) => {
      anchors(file, [version]);
      return { version, transports, evidence: file, verification: '버전 분기 모의 시험' };
    }),
    commands: {
      inspect: quoted(find(locate, /run\(exe, \[('--version')\]/)),
      models: { v1: ['models'], v2: command('models') },
      run: {
        v1: ['run', ...options1, ...commonArgs], v2: ['run', ...options2, ...commonArgs],
        resume: [...resume, '<sessionId>'], newSession: start, promptInput: 'stdin UTF-8'
      },
      remove: { v1: [...quoted(remove[1]), '<sessionId>'], v2: [...quoted(remove[1]), ...quoted(remove[2]), '<sessionId>'] },
      serve: launch
    },
    transport: { auto: '1.x는 명령줄, 2.x는 전용 서버를 먼저 시도하고 실패하면 명령줄을 씁니다.', server: '2.x 이상에서만 선택할 수 있습니다.' },
    server: {
      address: 'http://' + launch[2] + ':<자동 포트>',
      routes: sorted(captures(source(server), /['\x60](\/api\/[\w/]+(?:\$\{\w+\}(?:\/\w+)?)?)(?=['\x60])/g)
        .concat(captures(source(server), /\$\{(?:url|saved\.url)\}(\/api\/[^\x60]+)\x60/g))),
      events: sorted(captures(source(server), /(?:e\.)?type === '([^']+)'/g))
    },
    cli: { format: 'JSONL', events: sorted(captures(source(cli), /j\.type === '([^']+)'/g)) },
    environment: {
      added: env,
      conditional: { OPENCODE_DISABLE_MODELS_FETCH: 'OPENCODE_MODELS_URL이 없을 때 추가합니다.' },
      serverOnly: Object.fromEntries(passwordVars.map((key) => [key, '<실행 때 만든 암호>'])),
      removed: quoted(find(settings, /for \(const k of \[([^\]]+)\]\) delete env\[k\]/))
    },
    toolServer: {
      host: listen(mcp), port: Number(find(mcp, /\.listen\((\d+),/)), path: find(mcp, /url = .+?(\/mcp)\x60/),
      methods: captures(source(mcp), /msg\.method === '([^']+)'/g), source: mcp
    },
    pictures: { sentAs: 'prompt의 files[].uri(data:image/jpeg;base64,…)', via: 'server' },
    sources: [locate, engine, models, settings, cli, server, mcp]
  };
}

const networkRows = [
  ['renderer', '화면 세션은 로컬 리소스만 읽습니다.', {
    'app/main/main.js': ['const localOnly', 'session.defaultSession.webRequest.onBeforeRequest']
  }],
  ['llm', '설정한 사내 AI API 출처나, 대화용과 그림용으로 적은 사내 연결(for: "llm", "vision")의 주소로 요청합니다.', {
    'app/main/main.js': ['llmSession.webRequest.onBeforeRequest'],
    'app/main/netGuard.js': ['function isAllowed', "redirect: 'error'"],
    'app/main/llm/client.js': ['fetch(endpoint', 'link.send('],
    'app/main/llm/vision.js': ['e.send('],
    'app/main/integrations/llmCall.js': ['fetchFor(e)(url', "redirect: 'error'"]
  }],
  ['rest', '켜진 사내 REST 연결로 요청하며 연결의 출처와 경로를 확인합니다.', {
    'app/main/main.js': ['connectionSession.webRequest.onBeforeRequest'],
    'app/main/integrations/index.js': ['allowed(url)'],
    'app/main/integrations/format.js': ['allowedHosts'],
    'app/main/integrations/httpApi.js': ["redirect: 'error'"]
  }],
  ['mcp', '켜진 사내 원격 MCP로 요청하거나 로컬 stdio 실행 프로그램과 통신합니다.', {
    'app/main/integrations/index.js': ['allowed(url)'],
    'app/main/integrations/mcpClient.js': ['createMcpClient'],
    'app/main/integrations/transport.js': ['spawn('],
    'app/main/integrations/httpApi.js': ["redirect: 'error'"]
  }],
  ['login', '팀 허용 호스트와 동의를 확인해 로그인 서버를 브라우저로 열고 인증 요청을 보냅니다.', {
    'app/main/integrations/login.js': ['await openExternal(url)'],
    'app/main/integrations/oauth.js': ["redirect: 'error'"],
    'app/main/main.js': ['secureUrl(new URL(url))']
  }],
  ['windows-auth', '켜진 Windows 자동 로그인 연결의 허용 호스트에만 비저장 세션으로 Kerberos/NTLM 요청을 보냅니다.', {
    'app/main/main.js': ['createWindowsSessions({ session'],
    'app/main/integrations/windowsSessions.js': ['session.fromPartition(`cemong-windows-', 'webRequest.onBeforeRequest', 'allowNTLMCredentialsForDomains'],
    'app/main/integrations/windowsAuth.js': ['formatNtlmDomains'],
    'app/main/integrations/index.js': ['allowedWindows(url)'],
    'app/main/integrations/httpApi.js': ["redirect: 'error'"]
  }],
  ['token-login', '토큰 발급형 연결이 적어 둔 토큰 서버에 아이디와 비밀값을 보내 잠깐 쓰는 토큰을 받습니다. 토큰은 메모리에만 둡니다.', {
    'app/main/integrations/tokenLogin.js': ['fetch(a.tokenUrl', "redirect: 'error'", 'hostAllowed(new URL(a.tokenUrl).origin)'],
    'app/main/integrations/index.js': ['login.origins']
  }],
  ['web-login', '웹 로그인 연결이 앱 안의 로그인 창으로 적어 둔 로그인 서버까지만 다니고, 비저장 세션의 쿠키로 읽기 요청을 보냅니다.', {
    'app/main/main.js': ['createWebSessions({ session, BrowserWindow'],
    'app/main/integrations/webSessions.js': ['session.fromPartition(`cemong-web-', 'webRequest.onBeforeRequest', "wc.on('will-redirect', guard)", 'setWindowOpenHandler', 'will-download'],
    'app/main/integrations/webLogin.js': ['wanted(e).every(hostAllowed)'],
    'app/main/integrations/webConfig.js': ['checkWebEntry'],
    'app/main/integrations/index.js': ['allowedWeb: (e, origin)']
  }],
  ['web-browser', '웹 대신 보기를 켠 PC에서, 사용자가 말했거나 허락했거나 전에 가 본 주소를 이 PC의 엣지나 크롬(CE몽 전용 프로필)으로 엽니다. 브라우저와는 프로세스끼리 이어진 관으로만 말하고 포트를 열지 않습니다.', {
    'app/main/web/browser.js': ['--remote-debugging-pipe', '--user-data-dir='],
    'app/main/web/rules.js': ['function mayOpen', 'canOpen(u.href, only)'],
    'app/main/web/index.js': ['rules.mayOpen(']
  }],
  ['opencode', '전용 로컬 서버와 통신합니다. AI 제공자와 선택적 모델 목록 주소로의 통신은 OpenCode가 맡습니다.', {
    [settings]: ['allowedProviders.includes', 'OPENCODE_MODELS_URL', 'enabled_providers'],
    [engine]: ['buildEnv({ ...buildInlineConfig'],
    [server]: ['--hostname', 'fetch('],
    'app/main/diagnose.js': ['http.request(']
  }],
  ['open-url', 'PC 도구는 설정에서 허용한 주소를 기본 브라우저로 엽니다.', {
    'app/main/computer/modes.js': ['function canOpen'],
    'app/main/computer/index.js': ['canOpen(action.target'],
    'app/main/computer/windowsAdapter.js': ['openExternal(target)']
  }]
];

function networkSpec() {
  const outbound = networkRows.map(([id, description, checks]) => {
    for (const [file, values] of Object.entries(checks)) anchors(file, values);
    return { id, description, sources: Object.keys(checks) };
  });
  const local = [
    { service: 'OpenCode 전용 서버', host: serve()[2], port: Number(serve()[4]), source: server },
    { service: 'CE몽 도구 MCP 서버', host: listen(mcp), port: Number(find(mcp, /\.listen\((\d+),/)), source: mcp },
    { service: 'OAuth 브라우저 콜백', host: listen('app/main/integrations/oauth.js'),
      port: Number(find('app/main/integrations/oauth.js', /redirectPort = (\d+)/)), source: 'app/main/integrations/oauth.js', note: '포트까지 정해 등록하는 로그인 서버면 연결의 auth.redirectPort로 정한 포트를 씁니다.' }
  ];
  const practicePort = Number(find('scripts/fake-corp.js', /const DEFAULT_PORT = (\d+)/));
  const dev = [
    { service: '가짜 사내 REST·MCP·로그인 서버', host: listen('scripts/fake-corp.js'), port: practicePort, source: 'scripts/fake-corp.js' },
    { service: '과제 장부 서버 흉내', host: listen('scripts/fake-storage.js'), port: 0, source: 'scripts/fake-storage.js' },
    { service: '착륙 점검용 가짜 AI 서버', host: listen('scripts/landing/fake-ai.js'), port: 0, source: 'scripts/landing/fake-ai.js' },
    { service: '장시간 시험용 AI 및 화면 점검 포트', host: listen('scripts/soak.js'), port: 0, source: 'scripts/soak.js' },
    { service: '시험할 앱을 조종하는 빈 포트 찾기', host: listen('scripts/app-drive.js'), port: 0, source: 'scripts/app-drive.js' },
    { service: '연습 회사(로그인, LLM, 메일, 위키, 이슈, 포털)', host: listen('scripts/practice/servers.js'), port: Number(find('scripts/practice/servers.js', /const FIRST_PORT = (\d+)/)), source: 'scripts/practice/servers.js' }
  ];
  anchors('scripts/app-drive.js', ['--remote-debugging-address=127.0.0.1']);
  // 팀 보관함을 사내 서버에 둘 때만 서버 담당자가 따로 켠다. 앱 배포본에는 들어가지 않는다.
  const { check, DEFAULTS } = require('../server/config');
  anchors('server/app.js', ['server.listen(config.port, config.host']);
  const refused = (raw) => { try { check(raw); return false; } catch { return true; } };
  if (!refused({ host: '0.0.0.0', auth: { type: 'token' } }) || !refused({ host: '0.0.0.0', plainHttp: true, auth: { type: 'none' } })) throw new Error('server/config.js가 암호화나 로그인 없이 밖으로 여는 설정을 막는지 확인해 줘.');
  const separate = [{ service: '과제 저장 서버(사내 서버에 따로 설치)', host: DEFAULTS.host, port: DEFAULTS.port, source: 'server/app.js', note: 'host를 바꿔 다른 PC에 열려면 인증서(tls)나 앞단 https 프록시(plainHttp)와 로그인 방식(token, proxy)을 함께 적어야 켜집니다.' }];
  for (const item of [...local, ...dev]) {
    if (item.host !== '127.0.0.1') throw new Error(item.source + '에서 여는 포트는 127.0.0.1로 묶어 줘.');
  }
  for (const file of [...files('app/main'), ...files('scripts'), ...files('server').filter((file) => file !== 'server/app.js' && file !== 'server/index.js')].filter((file) => file.endsWith('.js') && !file.includes('/specs'))) {
    const listeners = [...source(file).matchAll(/\.\s*listen\s*\(([^)\n]*)/g)];
    if (listeners.some((match) => !/^[^,]+,\s*(['"])127\.0\.0\.1\1/.test(match[1])) ||
        (listeners.length && ![...local, ...dev].some((item) => item.source === file))) {
      throw new Error(file + '에서 여는 포트의 바인딩과 specs/network.json 생성 표를 확인해 줘.');
    }
  }
  return {
    description: '앱의 네트워크 출구와 127.0.0.1에 여는 포트를 정리합니다.',
    outbound, local, developmentOnly: dev, separateServer: separate,
    loginHttpExceptions: ['localhost', '127.0.0.1', '[::1]'].filter((host) => secureUrl(new URL('http://' + host)))
  };
}

module.exports = { opencodeSpec, networkSpec };
