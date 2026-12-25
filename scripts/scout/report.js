'use strict';
// 알아낸 것을 사람이 읽을 글과 맞춤표에 적을 값으로 바꾼다.
const { WAYS } = require('../align/fields');

const SECTION = { confluence: '위키', jira: '이슈', exchange: '메일', llm: '사내 LLM API', mattermost: '메신저' };
const WAY = { confluence: 'Confluence', jira: 'Jira' };
const SEES = /(?:^|[-_./:])(?:vlm?|vision|visual|omni|multi-?modal|internvl|pixtral|llava)(?=$|[-_./:\d])|qwen[\d.]*-?vl|glm-?[\d.]+v(?=$|[-_./:])|-vl-/i;
const NOT_CHAT = /embed|rerank|diffusion|flux|sdxl|image-?gen|whisper|\btts\b|\bstt\b|asr|guard|moderation/i;
const kindOf = (section) => Object.keys(SECTION).find((k) => SECTION[k] === section) || '';
const has = (r, kind) => r.kinds.find((k) => k.kind === kind);
const sectionOf = (r) => SECTION[r.kinds.find((k) => SECTION[k.kind])?.kind] || '';

// 맞춤표 [연결 …]에 적을 칸. 확실한 것만 넣는다. as는 사람이 말해 준 구역이고, 그때는 정체를 몰라도 주소와 로그인은 적는다.
function fieldsOf(r, { docFile = '', as = '' } = {}) {
  const product = ['confluence', 'jira'].find((k) => has(r, k));
  const mcp = has(r, 'mcp');
  const llm = has(r, 'llm');
  const wants = r.doc?.login || {};
  const { ways, servers } = r.login;
  const out = {};
  if (llm) {
    out.주소 = r.origin + llm.path.replace(/\/models$/, '');
    // 이름으로 짐작한다. 글 모델이나 그림 모델이 하나로 좁혀질 때만 적고, 나머지는 사람이 고른다.
    const chat = (llm.models || []).filter((m) => !NOT_CHAT.test(m));
    const eyes = chat.filter((m) => SEES.test(m));
    const texts = chat.filter((m) => !SEES.test(m));
    if (texts.length === 1) [out.모델] = texts; else if (chat.length === 1) [out.모델] = chat;
    if (eyes.length === 1) [out['이미지 모델']] = eyes;
  } else if (product) {
    out.방식 = WAYS.find((w) => w === WAY[product]);
    out.주소 = r.origin + (has(r, product).base || '');
  } else if (mcp) {
    out.방식 = 'MCP';
    out.주소 = r.origin + mcp.path;
  } else if (r.doc) {
    out.방식 = 'API';
    out.주소 = r.doc.base || r.origin;
    if (docFile) out['API 문서'] = docFile;
  } else if (as || (has(r, 'web') && ways.length)) {
    out.방식 = 'API';
    out.주소 = as === '사내 LLM API' ? r.address : r.origin;
  } else return {};
  const login = wants.login || (ways.includes('Windows') ? 'Windows' : ways.length === 1 ? ways[0] : '');
  // 화면이 웹 로그인이어도 이런 제품의 API는 개인 키로 되는 일이 많아 사람이 고르게 둔다.
  if (!login || (login === '웹 로그인' && (product || llm || mcp))) return out;
  out.로그인 = login;
  if (wants.header) out['키 헤더'] = wants.header;
  if (login === '토큰 발급' && /^https?:/.test(wants.token || '')) out['토큰 주소'] = wants.token;
  if (wants.scopes?.length) out.권한 = wants.scopes.join(', ');
  if (login === '웹 로그인' && servers.length) out['로그인 서버'] = servers.join(', ');
  const issuer = login === '회사 로그인' ? wants.issuer || mcp?.servers?.[0] : '';
  if (issuer) out['로그인 서버'] = issuer;
  return out;
}

const more = (list, n) => `${list.slice(0, n).join(', ')}${list.length > n ? ` 외 ${list.length - n}개` : ''}`;

function oidcLines(o) {
  const program = o.grants?.includes('client_credentials');
  return [
    `사람이 로그인하는 길(authorization code): ${!o.grants || o.grants.includes('authorization_code') ? '있음' : '없음'} · 비밀값 없이 안전하게 쓰는 방법(PKCE S256): ${o.pkce.includes('S256') ? '있음' : '적혀 있지 않음'}`,
    `프로그램이 토큰을 받는 길(client credentials): ${program ? `있음 · 토큰 주소 ${o.token}` : '적혀 있지 않음'}`,
    `맞춤표의 "로그인 서버"에 적을 값: ${o.issuer}`, ...(o.scopes.length ? [`정해 둔 권한(scope): ${o.scopes.join(', ')}`] : [])
  ];
}

function loginLine({ login, doc }) {
  const all = [...new Set([doc?.login?.login, ...login.ways].filter(Boolean))];
  if (!all.length) return '로그인: 아직 모르겠어요';
  return `로그인: ${all.join(' 또는 ')}${login.saml ? '(SAML)' : ''}${login.servers.length ? ` · 로그인 화면은 ${login.servers.join(', ')}` : ''}`;
}

function nextSteps(r, docFile) {
  const ways = [r.doc?.login?.login, ...r.login.ways];
  const product = has(r, 'confluence') || has(r, 'jira');
  const out = [];
  if (r.note) out.push(r.note);
  if (docFile) out.push(`API 문서를 align\\${docFile}에 넣어 뒀어요. 무엇이 있는지는 align.cmd api ${docFile}`);
  if (has(r, 'oidc')) out.push('이 서버로 로그인하려면 앱 등록이 필요해요. align.cmd forms가 만드는 "회사 로그인 앱 등록" 신청서를 써요.');
  if (has(r, 'exchange')) out.push('메일 서버예요. 이 서버의 옛 방식(EWS)은 바로 쓸 수 없으니 메일을 읽는 API나 MCP가 있는지 물어봐요. 그전에는 메일 파일을 끌어다 놓으면 돼요.');
  if (product && !ways.includes('Windows')) out.push('화면 오른쪽 위 프로필에 "개인용 액세스 토큰"이 있으면 그것을 만들어 로그인을 "키"로 적어요. 없으면 담당자에게 API 로그인 방식을 물어봐요.');
  else if (ways.includes('키') || ways.includes('토큰 발급')) out.push('키나 앱 번호가 있어야 해요. align.cmd forms가 만드는 "API 사용" 신청서를 써요.');
  if (!product && ways.includes('웹 로그인') && !has(r, 'oidc')) out.push('공식 API가 있는지 담당자에게 먼저 물어봐요. 없을 때만 "웹 로그인"을 써요(읽기만 되고 보안 담당의 허락이 필요해요).');
  if (r.kinds.some((k) => !k.sure)) out.push('"아마도"라고 적힌 것은 키가 있어야 확실해져요.');
  if (!r.kinds.some((k) => k.kind !== 'web')) out.push('담당자에게 "API 문서(Swagger) 주소"를 물어 그 주소로 다시 해 봐요. 문서 파일이 없으면 길만 받아 align\\이름.txt에 한 줄에 하나씩 적어요(docs/ALIGN.md의 "문서가 없을 때").');
  return out;
}

// 화면에는 short, 파일에는 long
function lines(r, { docFile = '', as = '', filled = '' } = {}) {
  if (r.error) {
    const body = [r.error, '사내망(VPN)에 연결됐는지 봐요. 브라우저에서는 열리면 프록시를 거치는 주소예요.'];
    return { short: [`■ ${r.address}`, ...body.map((x) => `  ${x}`)], long: body };
  }
  const what = r.kinds.map((k) => `${k.sure ? '' : '아마도 '}${k.name}`).join(' / ');
  const models = has(r, 'llm')?.models;
  const fields = Object.entries(fieldsOf(r, { docFile, as }));
  const section = as || sectionOf(r);
  const body = [
    `무엇: ${what || '모르겠어요'}`, loginLine(r), ...(has(r, 'oidc') ? oidcLines(has(r, 'oidc').about) : []),
    ...(models ? [`모델: ${more(models, 10)}`] : []), ...(r.doc ? [`문서: ${r.doc.title || '제목 없음'} · 기능 ${r.doc.all}개 가운데 읽기 ${r.doc.reads}개`] : []),
    ...(fields.length ? [`맞춤표에는 이렇게 적어요${section ? ` ([연결 ${section}])` : ''}:`, ...fields.map(([k, v]) => `  ${k} = ${v}`)] : []),
    ...(filled ? [filled] : []), ...nextSteps(r, docFile).map((x) => `다음: ${x}`)
  ];
  return { short: [`■ ${r.address}`, ...body.map((x) => `  ${x}`)], long: [...body, `물어본 길: ${r.tried.map((t) => `${t.path} ${t.status}`).join(' · ')}`] };
}

function pcLines(p) {
  const yes = (v) => (v === true ? '예' : v === false ? '아니요' : '모르겠어요');
  const list = (title, items, none) => `${title}: ${items.length ? more(items, 20) : none}`;
  const hosts = (kind) => p.tickets.filter((t) => t.kind === kind).map((t) => t.host);
  const web = hosts('web');
  const ai = p.opencode;
  return [
    ...(p.known ? [] : ['Windows에 물어보지 못했어요(PowerShell이 막혀 있을 수 있어요). 아래는 아는 것만이에요.']),
    `회사 도메인(AD)에 가입된 PC: ${yes(p.domain)} · Microsoft Entra 가입: ${yes(p.entra)}`,
    list('Windows 로그인으로 이미 쓰고 있는 웹 서버', web, '아직 안 보여요. 브라우저로 메일, 위키, 포털을 한 번씩 연 다음 다시 해 봐요'),
    list('연결된 공유 폴더', [...new Set([...p.drives, ...hosts('share').map((h) => `\\\\${h}`)])], '없어요'),
    ...(hosts('db').length ? [list('Windows 로그인으로 쓰고 있는 DB', hosts('db'))] : []),
    `프록시: ${p.proxy || '없음'} · 회사가 넣어 둔 인증서: ${p.certs ? `${p.certs}개` : '안 보여요'}`,
    ai ? `OpenCode: ${ai.version || '버전 모름'} · ${ai.exe}` : 'OpenCode: 못 찾았어요. 설치한 위치를 맞춤표 [사내 AI]의 "OpenCode 위치"에 적어요',
    ...(ai ? [list('OpenCode가 쓸 수 있는 모델', ai.models, '안 보여요. OpenCode에 로그인했는지 봐요')] : []),
    ...(ai?.config.length ? [`OpenCode 설정 파일(열어 보지 않았어요): ${ai.config.join(', ')}`] : []),
    list('ODBC 드라이버', p.drivers, '따로 깐 것이 없어요'), ...(p.dsn.length ? [list('ODBC에 등록된 DB', p.dsn)] : []),
    `메일 프로그램: ${p.mail || '모르겠어요'} · 기본 브라우저: ${p.browser || '모르겠어요'}`,
    web.length ? `다음: scout.cmd ${web[0]} 처럼 하나씩 물어봐요. 로그인은 "Windows"일 가능성이 커요.` : '다음: 브라우저 주소창에서 사내 시스템의 주소를 복사해 scout.cmd 뒤에 붙여 물어봐요.',
    ...(ai?.models.length ? [`다음: 맞춤표 [사내 AI]의 "모델"에 위 이름 하나를 그대로 적어요.${ai.models.length > 1 ? ' 어느 것을 써도 되는지는 AI 운영 담당에게 물어봐요.' : ''}`] : [])
  ];
}
module.exports = { lines, pcLines, fieldsOf, sectionOf, kindOf };
