'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { root, source, json } = require('../scripts/specs-source');
const { catalogs } = require('../scripts/specs-runtime');

const lineLimits = {
  'app/main/diagnose.js': 502,
  'app/main/install.js': 557,
  'app/main/integrations/index.js': 486,
  'specs/connections.schema.json': 500, // 만든 파일이라 나눌 수 없다
  'app/main/team/knowledge.js': 440,
  'app/main/team/store.js': 428,
  'app/renderer/settings/settings-connections.js': 645,
  'app/renderer/team/team.js': 435,
  'scripts/fake-corp.js': 688,
  'scripts/soak.js': 460,
  'tests/integrations-oauth.test.js': 1080
};

const electronFiles = new Set([
  'app/main/main.js', 'app/main/windows.js', 'app/main/tray.js',
  'app/main/ipc.js', 'app/main/secrets.js', 'app/main/install.js',
  'app/preload/preload.js', 'scripts/eval.js', 'scripts/input-check.js',
  'scripts/app-drive.js', 'scripts/characters/cut.js', 'scripts/characters/film.js', 'scripts/characters/hats.js', 'scripts/characters/icon.js',
  'tests/helpers/windows-auth-probe.js', 'tests/helpers/web-login-probe.js'
]);

// 일부러 실패하는 주소와 이름 공간을 그 파일에서만 허용한다.
const urlExceptions = {
  'app/main/demo.js': ['example.com'],
  'app/main/ledger/xlsx.js': ['schemas.openxmlformats.org'],
  'app/main/papers/xml.js': ['schemas.openxmlformats.org', 'purl.org', 'www.w3.org'], // XML 규격의 이름 공간
  'app/renderer/chat/chat-today.js': ['www.w3.org'],
  'app/renderer/shared/ui.js': ['www.w3.org'],
  'scripts/specs.js': ['json-schema.org'],
  'tests/approval.test.js': ['example.com', 'portal.example.internal.example.com', 'example.internal'],
  'tests/diagnose.test.js': ['test.com'],
  'tests/llm.test.js': ['a.internal', 'a.internal.evil.com', 'a'],
  'tests/log-mask.test.js': ['app.example.com', 'a.example.com'],
  'tests/main-05.test.js': ['example.internal'],
  'tests/recovery.test.js': ['example.com', 'test.com'],
  'tests/web.test.js': ['site.example.org', 'evil.example.org', '10.1.2.3'],
  'tests/team-redact.test.js': ['host.example.local', 'host.example.corp', '192.0.2.1', '[2001:db8::1]'],
  'tests/opencode.test.js': ['10.0.0.1'],
  'specs/card.schema.json': ['json-schema.org'],
  'specs/connections.schema.json': ['json-schema.org'],
  'specs/eval-case.schema.json': ['json-schema.org'],
  'specs/ledger-event.schema.json': ['json-schema.org'],
  'specs/pack.schema.json': ['json-schema.org'],
  'specs/policy.schema.json': ['json-schema.org'],
  'specs/team-issue.schema.json': ['json-schema.org']
};

const credentialPatterns = [
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/,
  /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{18,}|xox[baprs]-[A-Za-z0-9-]{15,}|AIza[A-Za-z0-9_-]{35})\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /\b(?:basic|bearer) (?!resource_metadata=)[A-Za-z0-9+/_=-]{16,}(?![\w+/_=-])/i,
  /(?:["']?(?:api[-_]?key|client[-_]?secret|access[-_]?token|password)["']?\s*[:=]\s*["'])[A-Za-z0-9+/_=-]{16,}["']/i
];

const secretFixtures = {
  'tests/integrations-b.test.js': ['Bearer pasted-literal-1'],
  'tests/integrations.test.js': ['Bearer imported-literal'],
  'tests/memory.test.js': ['Bearer abcdef1234567890'],
  'tests/recovery.test.js': ['Bearer abcdefgh1234567890']
};

const coverage = {
  ui_find: ['tests/screen-tools.test.js', 'ui_find는 승인한 창만 읽고'],
  clipboard_read: ['tests/desktop-tools.test.js', '복사한 글 읽기는'],
  draft_copy: ['tests/desktop-tools.test.js', '초안 복사는'],
  window_read: ['tests/desktop-tools.test.js', '지금 창 읽기는'],
  screen_read: ['tests/ocr.test.js', 'screen_read는 승인한 창만 찍고'],
  files_read: ['tests/desktop-tools.test.js', '파일 읽기는'],
  files_save: ['tests/approval.test.js', '파일 저장: 카드에 실제 위치를 보여주고'],
  settings_change: ['tests/settings-talk.test.js', 'settings_change는 알아서 하기에서도 넓히기 카드를 띄운다'],
  doc_save: ['tests/papers-desk.test.js', '새 문서는 저장할 때에만 묻고'],
  folder_edit: ['tests/folder-tools.test.js', '고치기(folder_edit)는 바뀔 줄을 카드에 보이고'],
  folder_write: ['tests/folder-tools.test.js', '만들기(folder_write)는'],
  folder_move: ['tests/folder-tools.test.js', '옮기기와 버리기(folder_move)는'],
  folder_run: ['tests/folder-tools.test.js', '명령(folder_run)은 묻지 않고 고치기로 해도'],
  project_new: ['tests/project-tools.test.js', '과제 만들기와 기록 남기기'],
  project_log: ['tests/project-tools.test.js', '과제 만들기와 기록 남기기'],
  project_update: ['tests/project-tools.test.js', '과제 고치기(project_update)'],
  team_knowledge_share: ['tests/knowledge.test.js', '팀 지식 도구: 미연결 처리'],
  computer_action: ['tests/approval.test.js', 'PC 조작'],
  screen_start: ['tests/screen-task.test.js', 'screen_start는 카드 한 장으로 창을 맡고'],
  screen_do: ['tests/screen-task.test.js', '맡은 동안에만 카드 없이 한다'],
  team_share_issue: ['tests/approval.test.js', '팀 공유: 승인한 그대로만 올리고'],
  crm_save: ['tests/crm.test.js', 'crm_save는 바뀌는 칸을 카드로'],
  web_open: ['tests/web.test.js', 'web_open은 사용자가 말한 주소만'],
  web_do: ['tests/web.test.js', 'web_do는 저장과 신청만'],
  peer_ask: ['tests/peers-tool.test.js', 'peer_ask는 받는 사람과 실제로 나갈 글을 보여 주고'],
  peer_allow: ['tests/peers-allow-talk.test.js', 'peer_allow는 무엇이 누구에게 열리는지 카드로 보여 주고']
};

// 팀 저장소 시험은 실제 소스와 같은 폴더에 잠깐 가짜 공유 폴더를 만든다.
// 전달받은 키트에는 git이 없을 수 있다. 그때는 만들어진 것과 각자 채우는 파일을 뺀 폴더를 훑는다.
const generated = /^(?:node_modules|runtime|dist|tmp|tmp-shots|\.git|\.team|eval\/results|eval\/cases\/local|work\/\.(?:snapshot|undo|core)|고장신고|work\/answers|align|server\/data)\/|^(?:policy|connections|policy\.new|server\/config)\.json$|^landing-report\.|^tests\/\.team-/;
function repoList() {
  const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (git.status === 0 && git.stdout && fs.existsSync(path.join(root, '.git'))) return git.stdout.split('\0').filter((file) => file && fs.existsSync(path.join(root, file)));
  const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = dir + entry.name + (entry.isDirectory() ? '/' : '');
    if (generated.test(file)) return [];
    return entry.isDirectory() ? walk(file) : [file];
  });
  return walk('');
}
const repoFiles = repoList().filter((file) => !generated.test(file));
const sourceFiles = [...new Set(repoFiles)].filter((file) => /\.(?:[cm]?[jt]sx?|css|html|ps1|psm1|cmd|bat|sh|json|svg)$/i.test(file));
const jsFiles = sourceFiles.filter((file) => /\.[cm]?[jt]sx?$/.test(file));
const codeOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*/gm, '');
const show = (errors, fix) => assert.deepEqual(errors, [], fix + '\n' + errors.join('\n'));

test('한 소스 파일은 400줄까지 둔다', () => {
  const errors = [];
  for (const file of sourceFiles.filter((f) => f !== 'package-lock.json' && (!f.endsWith('.json') || f.startsWith('specs/')))) {
    const lines = source(file).replace(/\n$/, '').split('\n').length;
    const limit = lineLimits[file] ?? 400;
    if (lines > limit) errors.push(file + ' ' + lines + '줄 (상한 ' + limit + '줄)');
  }
  show(errors, '기능이 맞닿은 부분을 별도 파일로 옮겨 줄 수를 줄여 줘.');
});

test('허용한 진입점에서만 Electron을 직접 불러온다', () => {
  const pattern = /(?:\b(?:require(?:\.resolve)?|import)\s*\(\s*|\b(?:import|from)\s*)['"](?:node:)?electron(?:\/[^'"]*)?['"]/;
  const errors = jsFiles.filter((file) => !electronFiles.has(file) && pattern.test(codeOnly(source(file))));
  show(errors, 'Electron에 의존하는 호출은 허용한 진입점에서 가져와 필요한 기능만 인자로 넘겨 줘.');
});

// 자료를 넣는 문과 저장 파일을 여는 문이 하나씩이어야 개인정보 방어선(app/main/privacy)을 돌아가는 길이 생기지 않는다.
test('자료는 feeder로만 넣고, 저장 파일은 저장소만 열고, 방어선을 끄는 설정은 없다', () => {
  const app = jsFiles.filter((file) => /^(?:app|work\/lib)\//.test(file) && !file.startsWith('app/renderer/'));
  const only = (pattern, allowed) => app.filter((file) => !allowed.includes(file) && pattern.test(codeOnly(source(file))));
  show(only(/\bfeeds\.add\(/, ['app/main/ingest/feed.js', 'work/lib/scenario.js']), '자료는 feeder.addText나 feeder.addFile로 넣어 줘. 그래야 개인정보를 빼고 사적인 자료를 거른다.');
  // install은 버전만, dbWorker는 연결한 사내 자료만 읽기 전용으로 연다. ledger/cache는 팀 장부의 사본이라 팀용 문(ledger/service.js)이 이미 개인정보를 뺀 글만 들어간다.
  // ingest/sqlite는 사용자가 준 .db 파일을 읽기 전용으로 열어 글로 옮긴다. 그 글은 다른 자료와 똑같이 feeder를 지나며 개인정보가 빠진다.
  show(only(/node:sqlite/, ['app/main/store/db.js', 'app/main/store/backup.js', 'app/main/install.js', 'app/main/integrations/dbWorker.js', 'app/main/ledger/cache.js', 'app/main/ingest/sqlite.js']), '저장 파일은 store를 통해서만 써 줘. 직접 열면 개인정보가 그대로 남는다.');
  const { DEFAULTS } = require('../app/main/config');
  assert.doesNotMatch(JSON.stringify(Object.keys(DEFAULTS)), /privacy|redact/i, '개인정보 방어선을 끄거나 느슨하게 하는 설정은 만들지 않는다.');
});

test('화면 코드에는 HTML 삽입과 코드 실행, 인라인 스타일과 스크립트를 두지 않는다', () => {
  const screen = sourceFiles.filter((file) => /^app\/(?:renderer|preload|assets\/characters)\//.test(file));
  const errors = [];
  const banned = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|eval)\b|\bnew\s+Function\b|\.setAttribute\s*\(\s*['"]style['"]/i;
  for (const file of screen.filter((f) => jsFiles.includes(f))) {
    if (banned.test(codeOnly(source(file)))) errors.push(file + ' · HTML 삽입, 인라인 스타일 또는 코드 실행');
  }
  for (const file of screen.filter((f) => f.endsWith('.html'))) {
    const content = source(file).replace(/<!--[\s\S]*?-->/g, '');
    if (/<style\b|<[^>]+\s(?:style|on[a-z]+)\s*=|(?:href|src)\s*=\s*['"]?\s*javascript:/i.test(content)) {
      errors.push(file + ' · 인라인 스타일 또는 이벤트');
    }
    const scripts = [...content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
    if (scripts.length !== (content.match(/<script\b/gi) || []).length ||
        scripts.some(([, attrs, body]) => !/\bsrc\s*=\s*(['"])[\w./-]+\.js\1/i.test(attrs) || body.trim())) {
      errors.push(file + ' · 인라인 스크립트 또는 로컬 파일이 아닌 스크립트');
    }
  }
  show(errors, '텍스트와 DOM API를 쓰고 스타일과 스크립트는 로컬 파일로 옮겨 줘.');
});

test('모든 화면의 CSP가 로컬 리소스만 허용한다', () => {
  const errors = [];
  const html = sourceFiles.filter((file) => /^app\/renderer\/.+\.html$/.test(file));
  assert.ok(html.length, '화면 HTML을 찾지 못했어.');
  for (const file of html) {
    const content = source(file).replace(/<!--[\s\S]*?-->/g, '');
    const meta = [...content.matchAll(/<meta\b[^>]*http-equiv\s*=\s*(['"])Content-Security-Policy\1[^>]*>/gi)];
    const rule = meta[0]?.[0].match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2];
    const directives = (rule || '').split(';').map((value) => value.trim().split(/\s+/)).filter(([key]) => key);
    const actual = Object.fromEntries(directives.map(([key, ...values]) => [key, values.join(' ')]));
    const expected = file.endsWith('/overlay/index.html')
      ? { 'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'base-uri': "'none'", 'form-action': "'none'" }
      : { 'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'img-src': "'self' data:" };
    if (meta.length !== 1 || directives.length !== Object.keys(actual).length ||
        Object.entries(expected).some(([key, value]) => actual[key] !== value) ||
        Object.values(actual).some((value) => !/^'(?:none|self)'(?: data:)?$/.test(value))) errors.push(file);
  }
  show(errors, 'CSP meta를 한 개 두고 기본 접속을 막아 줘. 스크립트와 스타일은 같은 로컬 출처만 허용해 줘.');
});

test('package.json의 런타임 npm 의존성은 비어 있다', () => {
  const pkg = json('package.json');
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies']) {
    assert.deepEqual(Object.keys(pkg[key] || {}), [], key + ' 항목을 없애고 Node나 Electron 내장 기능을 써 줘.');
  }
});

function isAllowedHost(host, file) {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(host) ||
    /\.(?:test|invalid|example)$/.test(host) ||
    /^[\w-]+(?:\.[\w-]+)*\.example\.internal$/.test(host) ||
    (urlExceptions[file] || []).includes(host);
}

function violations(file, text) {
  const errors = [];
  for (const [i, line] of text.split('\n').entries()) {
    const hosts = /^package-lock\.json$|^site\//.test(file) ? [] : [ // 사내 것(site)에는 진짜 주소가 있을 수 있다. 회사 밖으로 나가지 않는 폴더다
      ...[...line.matchAll(/\b(?:https?|wss?|ftps?):\/\/([^/\s"'?#+\\)\x60<>;,]+)/gi)].map(([, authority]) =>
        authority.replace(/^.*@/, '').replace(/:\d*$/, '').replace(/:\$\{.*$/, '').replace(/\.$/, '').toLowerCase()),
      ...[...line.matchAll(/\b(?:[a-z0-9-]+\.)+(?:internal|corp|lan|local|intranet)\b(?![\w.-])/gi)].map(([host]) => host.toLowerCase())
    ];
    if (hosts.some((host) => !isAllowedHost(host, file))) errors.push(file + ':' + (i + 1) + ' · 허용 목록 밖 주소');
    const clean = (secretFixtures[file] || []).reduce((line, value) => line.split(value).join(''), line);
    if (credentialPatterns.some((pattern) => pattern.test(clean))) errors.push(file + ':' + (i + 1) + ' · 비밀값과 비슷한 문자열');
  }
  return errors;
}

test('소스의 인터넷 주소, 사내 도메인과 비밀값 모양을 확인한다', () => {
  const errors = sourceFiles.filter((file) => file !== 'tests/rules.test.js')
    .flatMap((file) => violations(file, source(file)));
  show(errors, '실제 주소와 비밀값을 지워 줘. 사내 예시는 *.example.internal을 쓰고 비밀값은 설정에서 따로 넣어 줘.');
  assert.equal(violations('sample.js', ['https://unlisted.example.org', 'intranet.sample.corp',
    'const example = "ghp_' + 'a'.repeat(36) + '";'].join('\n')).length, 3, '주소와 비밀 형태를 각각 잡아야 해.');
});

test('승인이 필요한 도구에는 미리보기와 실제 동작 시험을 둔다', () => {
  const { common, packs } = catalogs();
  const errors = [];
  const tools = [...common.values(), ...packs.flatMap((pack) => pack.tools || [])];
  for (const tool of tools.filter((item) => ['write', 'external', 'sensitive', 'control'].includes(item.risk))) {
    if (typeof tool.preview !== 'function') errors.push(tool.name + ' · 승인 전 preview 함수가 필요해.');
    const proof = coverage[tool.name];
    if (!proof || !source(proof[0]).includes(proof[1]) || !source(proof[0]).includes(tool.name)) {
      errors.push(tool.name + ' · 동작 시험을 만든 뒤 coverage 표에 시험 파일과 시험 제목을 적어 줘.');
    }
  }
  const dynamic = json('specs/tools.json').dynamic;
  if (!dynamic.preview || !source('tests/integrations.test.js').includes("test('connections use the approval gate")) {
    errors.push('사내 연결 도구 · 승인 미리보기와 연결 실행 시험을 확인해 줘.');
  }
  show(errors, '도구 승인 화면에서 실제 대상과 내용을 보여 주고 동작 시험을 넣어 줘.');
});

test('문서가 가리키는 코드·규격·문서 파일이 실제로 있다', () => {
  const docs = ['README.md', 'specs/README.md', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => 'docs/' + f)];
  const errors = docs.flatMap((file) => [...source(file).matchAll(/`((?:app|scripts|specs|tests|docs|eval|server)\/[\w./-]+\.(?:js|json|md|html|css|ps1))\b/g)]
    .filter(([, target]) => target !== 'server/config.json' && !fs.existsSync(path.join(root, target))).map(([, target]) => file + ' · ' + target));
  show(errors, '옮기거나 지운 파일의 이름을 문서에서도 고쳐 줘.');
});

test('실행 파일은 창을 띄우고 끝나거나, 멈춤 없이 돌릴 수 있고 결과 번호를 돌려준다', () => {
  // 에이전트가 돌리는 명령이 pause에서 끝없이 기다리면 개발이 멈춘다.
  const errors = [];
  for (const file of fs.readdirSync(root).filter((f) => f.endsWith('.cmd'))) {
    const lines = source(file).split(/\r?\n/).map((line) => line.trim());
    if (lines.some((line) => /^pause\b/i.test(line))) errors.push(file + ' · if "%CEMONG_NO_PAUSE%"=="" pause로 써 줘.');
    if (lines.some((line) => /\bpause$/i.test(line)) && file !== 'fake-corp.cmd' && !lines.includes('exit /b %RC%')) errors.push(file + ' · 끝에 exit /b %RC%가 필요해.');
  }
  show(errors, '다른 실행 파일(landing.cmd)의 끝부분을 그대로 따라 줘.');
});

test('화면이 부르는 캐릭터 몸짓은 모두 있는 것이다', () => {
  const { states } = require('../app/assets/characters/motion');
  const wrong = fs.readdirSync(path.join(root, 'app/renderer'), { recursive: true }).map((f) => `app/renderer/${String(f).replaceAll('\\', '/')}`).filter((f) => f.endsWith('.js')).flatMap((f) => [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/(?:\.empty|\bact|petAct|setState)\(\s*['"]([a-z]+)['"]|\bpet: ['"]([a-z]+)['"]/g)].map((m) => m[1] || m[2]).filter((n) => !states[n]).map((n) => `${f}: ${n}`));
  assert.deepEqual(wrong, [], '없는 몸짓을 부르면 그 화면이 그려지다 멈춘다. 있는 이름은 app/assets/characters/motion.js에 있다.');
});
