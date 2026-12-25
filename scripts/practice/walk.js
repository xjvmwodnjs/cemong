'use strict';
// 연습 회사로 맞추는 길을 그대로 걷는다: 둘러보기 → 담당자에게 받은 답 적기 → 적용. 진짜 회사에서 할 일과 순서가 같다.
const fs = require('node:fs');
const path = require('node:path');
const scout = require('../scout');
const align = require('../align');
const { DIR, FILE, readSheet, render } = require('../align/sheet');
const { writeSafe } = require('../align/files');

// 둘러볼 주소. 사내에서는 브라우저 주소창에서 복사한 것이다.
const PLACES = [['sso', '', ''], ['llm', '/v1', '사내 LLM API'], ['mail', '/swagger-ui/index.html', '메일'], ['wiki', '/confluence/pages/viewpage.action', '위키'], ['issues', '/mcp', '이슈'], ['portal', '/', '포털']];
const NOTICES = `# 포털 담당자에게 물어 적은 길. API 문서 파일이 없는 시스템은 이렇게 한 줄에 하나씩 적어요.
GET /api/notices (word) 공지 목록
GET /api/notices/{id} 공지 하나 읽기
POST /api/notices/read (id*) 공지를 읽었다고 표시
`;
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);

// 둘러보기로 알 수 없어 담당자에게 물어야 하는 것
function answersOf(company) {
  return [
    ['AI 운영 담당', '사내 LLM API', { 모델: company.model, '이미지 모델': company.imageModel, '1분 횟수': '60', '이 AI로 대화하기': '예', 로그인: '토큰 발급', '토큰 주소': `${company.urls.sso}/token`, 권한: 'llm', '고정 헤더': 'X-System-Id: cemong, X-Request-Id: {uuid}' }],
    ['위키의 내 프로필', '위키', { 로그인: '키' }],
    ['이슈 시스템 담당', '이슈', { '앱 번호': company.app, 권한: 'issues', '쓸 기능': 'find_issues, get_issue' }],
    ['포털 담당', '포털', { '영문 이름': 'portal', 'API 문서': '포털.txt', '확인 경로': '/api/me' }],
    ['보안 담당', '확인받은 것', { '웹 로그인': `연습 ${today()}`, '메일 읽기': `연습 ${today()}` }]
  ];
}

async function look(root, company, step) {
  const quiet = () => {};
  for (const [name, where, as] of PLACES) {
    const { results: [r] } = await scout.main([company.urls[name] + where, ...(as ? [`--as=${as}`] : [])], { root, say: quiet });
    const kinds = r.kinds.map((k) => k.name).join(', ');
    step(`둘러보기: ${r.address}`, !r.error && r.kinds.length > 0, r.error || `${kinds} · 로그인: ${[r.doc?.login?.login, ...r.login.ways].filter(Boolean).filter((x, i, all) => all.indexOf(x) === i).join(', ') || '없음'}`);
  }
}

function fillAnswers(root, company, step) {
  fs.writeFileSync(path.join(root, DIR, '포털.txt'), NOTICES, 'utf8');
  const { raw } = readSheet(root);
  for (const [who, name, cells] of answersOf(company)) {
    const section = name === '확인받은 것' ? name : `연결 ${name}`;
    raw[section] = { ...raw[section], ...cells };
    step(`${who}에게서 받은 값을 [${section}]에 적기`, true, Object.keys(cells).join(', '));
  }
  writeSafe(path.join(root, FILE), render(raw));
}

async function apply(root, step) {
  const said = [];
  const code = await align.main(['apply'], { root, say: (x) => said.push(x) });
  const made = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'connections.json'), 'utf8')); } catch { return null; } })();
  const count = made ? [...made.api, ...made.mcp].length : 0;
  step('맞춤표 적용(align.cmd apply)', code === 0 && count === 5, made ? `연결 ${count}개와 policy.json을 만들었어요` : '파일이 만들어지지 않았어요');
  if (code !== 0 || count !== 5) throw new Error(`맞춤표를 적용하지 못했어요.\n${said.join('\n')}`);
}
module.exports = { look, fillAnswers, apply };
