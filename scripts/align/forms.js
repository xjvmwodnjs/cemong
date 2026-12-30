'use strict';
// 담당 부서에 낼 신청서의 초안(align.cmd forms). 맞춤표에 적은 값은 채우고, 모르는 값은 괄호로 남겨 무엇을 받아야 하는지 보이게 한다.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { SECTIONS } = require('./fields');
const { DIR, readSheet } = require('./sheet');
const { EVERY } = require('./links');
const { writeSafe } = require('./files');

const FORMS = path.join(DIR, '신청서');
const MARK = '.만든것.json'; // 사람이 고친 신청서를 알아보려고 만든 글의 지문을 둔다
const BACK = 'http://127.0.0.1:43210/callback';
const blank = (what) => `(적어요: ${what})`;

// 시스템마다 꼭 필요한 것과 필요 없는 것. 필요 없는 것을 함께 적어야 담당자가 권한을 좁게 줄 수 있다.
const NEEDS = {
  메일: { read: ['기간을 정해 받은 메일 목록 보기(쪽 나누기)', '메일 한 통의 제목, 보낸 부서, 받은 시각, 본문 보기', '첨부 파일의 이름 보기(파일은 받지 않습니다)'], no: '보내기, 지우기, 읽음 표시, 다른 사람의 메일함' },
  일정: { read: ['기간을 정해 내 일정 목록 보기', '일정 하나의 제목, 시각, 장소 보기'], no: '일정 만들기와 고치기, 다른 사람의 일정 내용' },
  위키: { read: ['낱말로 문서 찾기', '문서 한 장의 제목과 본문 보기'], no: '문서 만들기와 고치기, 본인이 볼 수 없는 문서' },
  이슈: { read: ['고객, 상태, 기간으로 이슈 찾기', '이슈 하나의 제목, 상태, 내용, 의견 보기'], no: '이슈 지우기', later: '이슈 등록과 의견 달기(쓰게 되더라도 한 건마다 사람이 내용을 보고 승인합니다)' },
  메신저: { read: ['정해 둔 업무 대화방의 글을 기간을 정해 보기'], no: '1:1 대화, 정해 두지 않은 방, 글 보내기' }
};
const OTHER = { read: ['필요한 자료 찾기', '자료 하나 보기'], no: '만들기, 고치기, 지우기' };
const COMPANY_LOGIN = ['회사 로그인', 'Microsoft 로그인'];
const lines = (list, mark = (i) => `${i + 1}. `) => list.map((x, i) => `${mark(i)}${x}`);
const bullets = (list) => lines(list, () => '- ');
const short = (name) => name.replace(/^연결 /, '');

// 한 사람이 하루에 질문 20개(질문 하나에 AI 호출 1.3번)와 비서 기능 30번(앱이 정한 하루 상한)을 쓴다고 본 넉넉한 어림.
function volume(people) {
  const perDay = people * (20 * 1.3 + 30);
  const average = perDay / (8 * 60);
  return { perDay: Math.round(perDay), average: Math.ceil(average), busy: Math.ceil(average * 5) };
}
function volumeLines(people, limit) {
  const v = people && volume(people);
  return [
    `쓸 사람: ${people ? `${people}명` : blank('사람 수. 맞춤표 [팀]의 "쓸 사람 수"에 적고 다시 만들면 아래도 계산해 줘요')}`,
    '한 사람의 하루 호출: 많아야 약 56번(질문 20개에 26번, 저절로 하는 요약 30번까지)',
    ...(v ? [`모두의 하루 호출: 약 ${v.perDay.toLocaleString('en-US')}번. 하루 8시간에 고르게 나누면 1분에 약 ${v.average}번, 몰릴 때를 5배로 보면 약 ${v.busy}번`] : []),
    `한 사람이 1분에 부르는 횟수는 프로그램이 막습니다${limit ? `(지금 ${limit}번)` : '(정해 주시는 숫자로 맞춥니다)'}. 넘으면 기다렸다가 부르고, 한도에 걸렸다는 답을 받으면 잠시 부르지 않습니다`
  ];
}

const ABOUT = ['CE몽은 각자 PC에서 도는 업무 도우미입니다. 받은 자료를 요약하고, 할 일을 챙기고, 사내 시스템에서 업무 자료를 찾아 줍니다.', '쓰는 사람 본인의 권한으로만 읽습니다. 사내 시스템에 보내거나 바꾸는 일은 한 건마다 사람이 승인합니다.', '사람 이름, 연락처, 각종 번호 같은 개인정보는 저장하기 전에 지웁니다. 원본 파일은 저장하지 않습니다.'];
const HEAD = [`신청하는 곳: ${blank('팀 이름과 담당자')}`, '쓰는 목적: 팀의 업무 도우미(CE몽)를 사내 환경에 맞추기'];

function carryIn({ root, version }) {
  const manifest = readJson(path.join(root, 'kit-manifest.json'));
  const exe = manifest?.files?.['runtime/electron.exe'];
  return { file: '반입과 실행', to: '보안 담당', when: '가장 먼저', keep: ['[확인받은 것] 실행 파일과 데이터 흐름'], body: {
    '무엇을 들여오나요': [`CE몽 개발 키트 ${version}: 소스 코드, 문서, 실행기(Electron ${sbomVersion(root)}, MIT 라이선스). 약 320MB`, '설치 프로그램이 아니라 폴더입니다. 관리자 권한이 필요 없고 시스템 폴더와 서비스를 건드리지 않습니다', '따로 받아야 하는 패키지가 없습니다(npm 의존성 0개)', ...(exe ? [`실행기의 SHA-256: ${exe.sha256}`, '나머지 파일의 SHA-256은 kit-manifest.json에 모두 있습니다'] : [])],
    '알고 계셔야 할 것': ['실행 파일에 회사 서명이 없습니다. 서명이 필요하면 방법을 알려 주시면 넣겠습니다(docs/DEPLOY.md 2절)', '앱에서 창 읽기나 화면 대신 하기를 켠 사람에게만 PowerShell 도우미가 돕니다. 처음에는 둘 다 꺼져 있습니다', '실행기 반입이 어려우면 소스와 문서만 먼저 들여올 수 있습니다(실행기를 뺀 가벼운 키트, 약 10MB)'],
    '어디와 통신하나요': ['인터넷은 쓰지 않습니다. 사내 OpenCode(또는 사내 AI API), 사람이 켠 사내 시스템, 회사 로그인 서버와만 통신합니다', '로컬 포트는 127.0.0.1에만 엽니다', '전체 목록은 specs/network.json, 구성품은 specs/sbom.cdx.json에 있습니다'],
    '여쭙는 것': lines(['반입 절차와 걸리는 시간', '서명 없는 실행 파일을 시험 PC 2~3대에서 돌려도 되는지', '데이터 흐름(docs/SECURITY.md 2절)에 더 막아야 할 것이 있는지']),
    '함께 드리는 것': bullets(['docs/SECURITY.md', 'docs/PRIVACY.md', 'specs/sbom.cdx.json', 'specs/network.json'])
  } };
}

const opencode = ({ people, limit }) => ({ file: 'OpenCode 불러 쓰기', to: 'AI 운영 담당', when: '가장 먼저', keep: ['[확인받은 것] OpenCode 불러 쓰기, 분당 한도', '[사내 AI] 모델, 1분 횟수'], body: {
  '어떻게 쓰나요': ['각자 PC에 이미 깔고 로그인한 사내 OpenCode를 CE몽이 따로 하나 띄워 질문을 넘깁니다. 그 사람의 로그인과 한도를 그대로 씁니다', 'OpenCode의 로그인 정보나 설정 파일은 읽거나 고치지 않습니다', 'OpenCode의 명령 실행과 파일 고치기 기능은 모두 끈 채로 씁니다', '다 쓴 CE몽 대화는 OpenCode 기록에서 지웁니다'],
  '얼마나 부르나요': volumeLines(people, limit),
  '여쭙는 것': lines(['다른 프로그램이 사내 OpenCode를 불러 써도 되는지', '써도 되는 모델의 이름(제공자/모델)', '호출 한도가 사람마다인지, 모두 합친 것인지, 1분에 몇 번인지', '설치 파일을 받는 곳과 새 버전 소식을 받는 곳'])
} });

const llmApi = ({ people, limit, v }) => ({ file: '사내 LLM API', to: 'AI 운영 담당', when: 'OpenCode를 못 쓰거나 예비가 필요할 때', keep: ['[연결 사내 LLM API]의 칸들', '비밀값은 앱의 설정 → 사내 연결에'], body: {
  '무엇에 쓰나요': ['사내 OpenCode를 불러 쓸 수 없는 사람이 같은 도우미를 쓰기 위한 길입니다', '질문과 업무 자료의 글자를 보냅니다. 이름과 연락처는 보내기 전에 번호표로 바꿉니다', '이미지 모델이 있으면 사람이 먹인 그림도 보냅니다. 개인정보가 보이는 줄은 까맣게 칠하고, 급여·인사 같은 사적인 서류로 보이면 보내지 않습니다. 그림은 저장하지 않습니다'],
  '얼마나 부르나요': volumeLines(people, limit),
  '이미 아는 것': known(v['연결 사내 LLM API']),
  '여쭙는 것': lines(['주소와 모델 이름. OpenAI의 chat/completions 모양인지, 답을 조금씩 받을 수 있는지(stream), 도구 부르기(tools)가 되는지', '그림을 보는 모델의 이름. 글 모델과 따로인지 같은지, 그림을 보내는 요청 예시(JSON) 하나, 요청 크기 제한', '로그인 방식: 사람마다 키를 주는지, 앱 번호와 비밀값으로 토큰을 받는지(토큰 주소와 scope)', '늘 함께 보내야 하는 헤더가 있는지', '한도가 사람마다인지, 모두 합친 것인지', '보낸 글이 서버에 남는지, 남는다면 며칠인지'])
} });

function api(section, { people, v }) {
  const name = short(section.name);
  const own = v[section.name] || {};
  const need = NEEDS[name] || OTHER;
  const every = EVERY[section.sync];
  const calls = people && every ? `새것을 저절로 가져오는 사람은 ${every}분에 한 번 부릅니다. ${people}명이 모두 켜면 1분에 약 ${Math.ceil(people / every)}번입니다` : every ? `새것을 저절로 가져오는 사람은 ${every}분에 한 번 부릅니다` : '사람이 물어볼 때만 부릅니다';
  return { file: `API 사용 (${name})`, to: section.who, when: '붙이고 싶을 때 하나씩', keep: [`[${section.name}]의 칸들`, ...(name === '메일' || name === '메신저' ? [`[확인받은 것] ${name} 읽기(보안 담당의 답)`] : []), '키와 비밀값은 앱의 설정 → 사내 연결에'], body: {
    '필요한 기능': bullets(need.read),
    '필요 없는 기능': [`${need.no}. 권한에서 빼 주세요`, ...(need.later ? [`나중에 따로 여쭐 것: ${need.later}`] : [])],
    '누가 어디서 부르나요': ['각자 PC에서 본인 권한으로 부릅니다. 한곳에 모아 두고 대신 부르는 서버는 없습니다', calls],
    '이미 아는 것': known(own),
    '여쭙는 것': lines([
      ...(own.주소 ? [] : ['주소']), ...(own['API 문서'] || own.방식 === 'MCP' ? [] : ['API 문서(Swagger나 OpenAPI의 JSON 파일). 없으면 위 기능의 주소와 보낼 값의 이름. MCP가 있으면 그 주소']),
      own.로그인 ? `로그인(${own.로그인})에 필요한 것을 받는 방법` : '로그인 방식: PC의 Windows 로그인 / 발급받은 키 / 회사 로그인(앱 등록) / 앱 번호와 비밀값으로 토큰 받기',
      '늘 함께 보내야 하는 헤더가 있는지', '한 사람이 1분에 몇 번까지 불러도 되는지', '먼저 시험해 볼 환경이나 계정이 있는지'
    ])
  } };
}

function companyLogin({ v }) {
  const users = Object.entries(v).filter(([, s]) => COMPANY_LOGIN.includes(s.로그인));
  const scopes = [...new Set(users.flatMap(([, s]) => s.권한 || []))];
  const fixed = users.map(([, s]) => s['돌아올 주소']).find((x) => x?.port);
  const back = fixed?.url || BACK;
  return { file: '회사 로그인 앱 등록', to: '회사 로그인(SSO) 담당', when: '붙일 시스템이 회사 로그인을 쓸 때', keep: ['그 시스템의 구역: 로그인 서버, 앱 번호, 권한', `포트까지 정해 등록했으면 "돌아올 주소"에 ${back}`], body: {
    '등록할 앱': ['이름: CE몽(업무 도우미)', '종류: 각자 PC에 까는 앱(네이티브 앱, 공개 클라이언트). 비밀값(client secret)은 쓰지 않습니다', '방식: Authorization Code + PKCE(S256). 다시 로그인하는 횟수를 줄이려면 refresh token도 필요합니다', '로그인은 기본 브라우저에서 합니다. CE몽은 비밀번호를 받지 않습니다'],
    '돌아올 주소(Redirect URI)': ['http://127.0.0.1/callback 과 http://localhost/callback. 포트는 로그인할 때마다 달라집니다(RFC 8252의 방식)', `포트까지 같아야 하면 ${back} 하나로 등록해 주세요`],
    '필요한 권한(scope)': [users.length ? `로그인할 시스템: ${users.map(([name]) => short(name)).join(', ')}` : `로그인할 시스템: ${blank('시스템 이름')}`, scopes.length ? `scope: ${scopes.join(', ')}` : '읽기 권한만 필요합니다. 이름을 알려 주세요', '이름, 메일 주소 같은 프로필 권한은 필요 없습니다'],
    '받은 토큰은': ['그 PC의 Windows 계정 암호화로 보관하고, 등록한 시스템에만 보냅니다', '로그인 정보에 든 이름과 메일은 읽거나 저장하지 않습니다'],
    '여쭙는 것': lines(['로그인 서버 주소(issuer. 그 뒤에 /.well-known/openid-configuration을 붙이면 열리는 주소)', '앱 번호(client ID)와 권한(scope) 이름', '토큰이 살아 있는 시간과 refresh token을 주는지', 'OAuth가 아니라 SAML만 되면 알려 주세요. 다른 방법을 찾겠습니다'])
  } };
}

const place = ({ people }) => ({ file: '공유 폴더나 서버', to: '파일 서버 또는 사내 서버 담당', when: '두 사람 이상이 함께 쓸 때', keep: ['[팀] 공유 폴더 또는 [연결 팀 보관함] 주소와 로그인'], body: {
  '무엇을 두나요': ['팀이 함께 보는 과제 기록과 이슈 요약입니다. 글자만 두고 파일과 그림은 두지 않습니다', '올리기 전에 개인정보를 지웁니다. 쓴 사람은 실명 대신 앱에서 정한 별명으로 남습니다'],
  '하나를 고릅니다': ['가) 공유 폴더 하나. 쓰는 사람 모두에게 "수정" 권한이 있어야 합니다', '나) 사내 서버 한 대. 키트에 든 과제 저장 서버를 올립니다. Python(Flask) 서버가 있으면 거기에 끼우고(docs/FLASK.md), 없으면 Node 22 이상이나 Windows에서 켭니다(docs/SERVER.md). DB는 필요 없고, 저장 폴더는 공유 스토리지여도 됩니다'],
  '크기와 사람': [`쓸 사람: ${people ? `${people}명` : blank('사람 수')}`, `글자뿐이라 작습니다. 서버를 쓰면 한 사람의 한 달 치가 8MB를 넘지 못하게 막습니다${people ? `(모두 가득 채워도 한 해 약 ${Math.ceil((people * 8 * 12) / 1024)}GB)` : ''}`],
  '여쭙는 것': lines(['둘 가운데 빌릴 수 있는 것과 그 주소', '날마다 백업되는지, 이전 버전이 며칠 남는지', '팀을 떠난 사람의 권한을 빼는 방법', '서버라면: 인증서(https)와 회사 로그인을 앞에 붙여 줄 수 있는지'])
} });

// 맞춤표에 적은 값 가운데 담당자에게 되물어 확인할 만한 것
const ASK_BACK = ['주소', '로그인', '토큰 주소', '로그인 서버', '앱 번호', '권한', '모델'];
const known = (own = {}) => bullets(ASK_BACK.filter((k) => own[k]).map((k) => `${k}: ${[own[k]].flat().join(', ')}`));
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
const sbomVersion = (root) => readJson(path.join(root, 'specs', 'sbom.cdx.json'))?.components?.find((c) => c.name === 'electron')?.version || '';

function plan(sheet, base) {
  const v = sheet.values;
  const seen = (key) => v['확인받은 것']?.[key];
  const own = (s) => v[s.name] || {};
  const about = { root: base, v, version: readJson(path.join(base, 'package.json'))?.version || '', people: v.팀?.['쓸 사람 수'], limit: v['사내 AI']?.['1분 횟수'] };
  const systems = sheet.sections.filter((s) => s.connection && !s.llm && !s.ledger && own(s).방식 !== '안 씀');
  const started = systems.filter((s) => Object.keys(own(s)).length);
  // 아직 아무 시스템도 적지 않았으면 문서를 구하기 쉽고 쓸모가 큰 둘부터 권한다.
  const first = ['연결 메일', '연결 위키'].map((name) => systems.find((s) => s.name === name)).filter(Boolean);
  return [
    ...(seen('실행 파일과 데이터 흐름') ? [] : [carryIn(about)]), ...(seen('OpenCode 불러 쓰기') ? [] : [opencode(about)]),
    ...(v.팀?.['공유 폴더'] || v['연결 팀 보관함']?.주소 ? [] : [place(about)]),
    ...(started.length ? started : first).map((s) => api(s, about)), companyLogin(about), llmApi(about)
  ];
}

function write(form) {
  const out = [`[신청서 초안] ${form.file}`, `받는 곳: ${form.to}`, ...HEAD, '', '■ 어떤 프로그램인가요', ...bullets(ABOUT)];
  for (const [title, list] of Object.entries(form.body)) if (list.length) out.push('', `■ ${title}`, ...list.map((x) => (/^(?:- |\d+\. )/.test(x) ? x : `- ${x}`)));
  return [...out, '', '키나 비밀값은 메일이나 메신저로 보내지 말고, 받는 방법만 알려 주세요.', ''].join('\r\n');
}
const index = (all) => ['신청서를 내는 순서와 받은 답을 적는 곳(이 파일은 우리만 봐요)', '', '"(적어요: …)"를 채우고, 사내 신청 화면이나 메일에 옮겨 써요. 답이 오래 걸리니 "가장 먼저"라고 적힌 것은 첫날에 함께 내요.', '', ...all.flatMap((f, i) => [`${i + 1}. ${f.file}`, `   받는 곳: ${f.to}`, `   내는 때: ${f.when}`, `   답을 적는 곳: ${f.keep.join(' / ')}`]), '', '맞춤표에 붙일 시스템을 적고 align.cmd forms를 다시 하면 그 시스템의 신청서가 생기고, 아는 값이 채워져요.', '직접 고친 신청서는 덮지 않아요.', ''].join('\r\n');

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
// root는 맞춤표가 있는 곳, base는 이 키트가 있는 곳(버전과 구성품을 읽는다)
function forms(root, say, base = root) {
  const dir = path.join(root, FORMS);
  const all = plan(readSheet(root) || { values: {}, sections: SECTIONS }, base);
  const files = [['0 순서와 답 적는 곳.txt', index(all)], ...all.map((f) => [`${f.file}.txt`, write(f)])];
  const before = readJson(path.join(dir, MARK)) || {};
  const now = {};
  const kept = [];
  const read = (name) => { try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch { return null; } };
  const mine = (name) => { const text = read(name); return text !== null && before[name] !== hash(text); };
  // 답을 받아 이제 필요 없는 초안은 치운다. 사람이 고친 것은 그대로 둔다.
  for (const name of Object.keys(before)) if (!files.some(([n]) => n === name) && read(name) !== null && !mine(name)) fs.rmSync(path.join(dir, name));
  for (const [name, body] of files) {
    if (mine(name)) { kept.push(name); continue; }
    const text = `\uFEFF${body}`;
    writeSafe(path.join(dir, name), text);
    now[name] = hash(text);
  }
  writeSafe(path.join(dir, MARK), JSON.stringify(now, null, 1));
  say(`신청서 초안 ${all.length}개를 ${FORMS} 폴더에 만들었어요.`);
  all.forEach((f, i) => say(`  ${i + 1}. ${f.file}  → ${f.to} (${f.when})`));
  if (kept.length) say(`직접 고친 것은 그대로 뒀어요: ${kept.join(', ')}. 새로 만들려면 그 파일을 지우고 다시 해요.`);
  say('\n"0 순서와 답 적는 곳.txt"부터 봐요. 내기 전에 "(적어요: …)"를 채워요.');
  return 0;
}
module.exports = { forms, volume, FORMS };
