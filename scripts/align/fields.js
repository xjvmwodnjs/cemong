'use strict';
// 맞춤표의 칸 목록. 사내에서 사람만 아는 값은 모두 여기 있는 칸으로 받는다.
// who는 물어볼 곳, help는 표에 적히는 설명, q는 담당자에게 보낼 질문이다. 칸을 더하면 build.js에서 어디에 쓸지도 함께 정한다.
const field = (key, type, help, more = {}) => ({ key, type, help, ...more });

const SERVER_LOGIN = '저장 서버'; // 과제 저장 서버가 회사 로그인을 맡는다(docs/LOGIN.md). 팀 보관함에만
const LOGIN = ['Windows', '키', '회사 로그인', 'Microsoft 로그인', '토큰 발급', '웹 로그인', '아이디와 비밀번호', SERVER_LOGIN, '없음'];
const WAYS = ['API', 'MCP', 'Microsoft Graph', 'Confluence', 'Jira', '안 씀'];
const connect = (section, id, label, kind, more = {}) => ({ name: `연결 ${section}`, id, label, sync: kind, connection: true, ...more });

const CONNECT_FIELDS = [
  field('방식', ['choice', WAYS], 'API(문서 파일로 만들기), MCP, 또는 바로 쓰는 본보기 Microsoft Graph · Confluence · Jira. 안 쓸 거면 "안 씀"'),
  field('주소', 'url', '그 시스템의 https 주소. 키나 물음표(?) 뒤의 값은 빼고 적어요'),
  field('로그인', ['choice', LOGIN], 'Windows(PC 로그인 그대로) / 키 / 회사 로그인 / Microsoft 로그인 / 토큰 발급(아이디와 비밀값으로 토큰을 받아 씀) / 웹 로그인(브라우저 화면으로만 들어가는 옛 시스템. 읽기만) / 아이디와 비밀번호 / 저장 서버([연결 팀 보관함]에만. 서버가 회사 로그인을 맡고 허용한 사람만 들임) / 없음. 키와 비밀번호는 여기 말고 앱 설정에 넣어요. 모르면 scout.cmd에 주소를 줘 봐요'),
  field('키 헤더', 'header', '키를 싣는 헤더 이름. 비워 두면 Authorization: Bearer'),
  field('고정 헤더', 'headers', '늘 함께 보내야 하는 헤더. "X-System-Id: 값"처럼 적고 쉼표로 나눠요. 키처럼 비밀인 것은 이름만 적어요. 요청마다 달라야 하는 번호는 {uuid}라고 적어요(예: X-Request-Id: {uuid})'),
  field('로그인 서버', 'urls', '회사 로그인이면 담당자가 주는 issuer 주소. 웹 로그인이면 로그인하면서 거치는 서버 주소(여럿이면 쉼표)'),
  field('토큰 주소', 'url', '토큰 발급일 때만. 토큰을 받는 주소'),
  field('앱 번호', 'plain', '회사 로그인과 토큰 발급일 때. 담당자가 등록해 주는 client ID(비밀값이 아니에요)'),
  field('권한', 'list', '회사 로그인과 토큰 발급일 때. 담당자가 정해 주는 scope 이름'),
  field('돌아올 주소', 'back', '회사 로그인일 때. 로그인 서버에 포트까지 정해 등록했을 때만 그 주소를 그대로 적어요(예: http://127.0.0.1:43210/callback). 비워 두면 남는 포트를 써요'),
  field('확인 경로', 'path', '로그인이 됐는지 불러 볼 GET 경로(예: /api/me). 웹 로그인에는 꼭 있어야 해요. 다른 것은 비워 두면 문서에서 골라요'),
  field('API 문서', 'file', 'align 폴더에 넣은 문서 파일 이름. Swagger나 OpenAPI의 JSON 파일이면 도구를 자동으로 만들어요'),
  field('쓸 기능', 'list', '문서에 있는 기능 이름. 비워 두면 읽기 기능 가운데 알맞은 것만 골라요. 무엇이 있는지는 align.cmd api 파일이름'),
  field('자동으로 가져오기', 'yesno', '"예"면 새것을 CE몽이 알아서 가져올 수 있게 준비해요. 켜는 것은 각자 앱에서 골라요')
];
const OWN_ID = field('영문 이름', 'id', '직접 더한 연결에만 적어요. 영문 소문자와 숫자');

const SECTIONS = [
  { name: '사내 AI', who: 'AI 운영 담당', fields: [
    field('모델', 'model', '앱 설정에서 "모델 불러오기"를 누르면 나오는 이름 그대로(제공자/모델)', { q: '개인 PC의 사내 OpenCode에서 업무 도우미가 써도 되는 모델 이름은 무엇인가요? (제공자/모델)' }),
    field('이미지 모델', 'model', '그림을 보는 모델이 따로 있고 그것도 OpenCode에 있을 때만. 비워 두면 위의 모델이 그림도 보는지 스스로 확인해요', { optional: true, q: '사내 OpenCode에서 그림을 보는 모델이 따로 있나요? (제공자/모델)' }),
    field('1분 횟수', ['int', 1, 600], '한 사람이 1분에 AI를 부를 수 있는 횟수', { q: '한 사람이 1분에 부를 수 있는 횟수는 몇 번인가요?' }),
    field('모델 맞춤', ['choice', ['자동', '그대로', '간단히', '글로']], '비워 두면 각자 연결할 때 저절로 재요. 한 사람이 앱의 설정 → AI 연결에서 본 결과를 적어 두면 다른 사람은 재지 않아요', { optional: true }),
    field('OpenCode 위치', 'file', '비워 두면 자동으로 찾아요. 못 찾을 때만 opencode.exe의 전체 위치', { optional: true })
  ] },
  { name: '팀', who: '팀장', fields: [
    field('팀 이름', 'plain', '팀 보드와 보관함에 보일 이름', { q: '화면에 보일 팀 이름은 무엇으로 할까요?' }),
    field('쓸 사람 수', ['int', 1, 100000], '함께 쓸 사람의 수. 신청서(align.cmd forms)에서 호출량을 어림할 때 써요', { q: '이 프로그램을 함께 쓸 사람은 모두 몇 명인가요?' }),
    field('업무 묶음', 'packs', 'app/packs의 폴더 이름. 고객 대응이면 ce, 그 밖에는 general', { optional: true }),
    field('공유 폴더', 'share', '\\\\서버\\폴더 모양. 팀원 모두에게 "수정" 권한이 있어야 해요', { q: '팀원 모두가 고칠 수 있는 공유 폴더 주소는 어디인가요? (\\\\서버\\폴더)' }),
    field('고객', 'list', '화면에 보일 고객 이름. 쉼표로 나눠요', { q: '화면에 보일 고객 이름 목록을 알려 주세요.' }),
    field('이슈 분류', 'list', '예: 기술문의, 품질, 일정, 요청, 기타', { q: '이슈를 어떤 분류로 나눌까요?' }),
    field('끝난 과제 보관 개월', ['int', 0, 240], '끝난 과제의 기록을 몇 달 뒤에 지울지. 0이면 지우지 않아요', { q: '끝난 과제의 기록은 몇 개월 뒤에 지울까요? (0이면 지우지 않음)' }),
    field('PC 자료 보관 일', ['int', 0, 3650], '각자 PC에 먹인 자료를 며칠 뒤에 지울지. 0이면 지우지 않아요', { q: '팀원 PC에 먹인 자료는 며칠 뒤에 지울까요? (0이면 지우지 않음)' })
  ] },
  { name: '가릴 것', who: '보안 담당', fields: [
    field('팀에 올릴 때', 'shapes', '"이름: 모양"으로 적어요. @는 영문 한 자, 0은 숫자 한 자, *는 영문·숫자 여러 자. 예: 과제번호: PJT-0000, 제품코드: @@@-000*  진짜 번호는 적지 않아요', { q: '팀 폴더에 올리기 전에 가려야 할 코드의 모양은 무엇인가요? (진짜 번호 말고 모양만. 예: PJT-0000)' }),
    field('내 PC에서도', 'shapes', '내 PC에 저장할 때도 가릴 것. 적는 법은 위와 같아요', { optional: true, q: '과제 번호 같은 코드 가운데 개인 PC에도 남기면 안 되는 것이 있나요?' })
  ] },
  { name: '파일과 화면', who: '쓰는 사람', fields: [
    field('메일 확장자', 'exts', '메일 앱에서 저장한 파일의 확장자. .eml은 늘 돼요', { q: '메일 앱에서 메일을 파일로 저장하면 확장자가 무엇인가요?' }),
    field('화면 대신 하기', ['choice', ['끔', '보여주기', '대신 누르기']], '끔 / 보여주기(어디를 누를지 알려 줌) / 대신 누르기(창 하나를 맡길 때마다 승인)', { who: '보안 담당', q: '화면에서 누를 곳을 보여 주거나, 승인을 받고 대신 눌러도 되나요?' }),
    field('바로 하기', 'yesno', '채팅으로 시키면 카드로 묻지 않고 바로 해도 되는지. "아니오"면 창을 맡을 때마다 물어봐요. 비워 두면 각자 골라요', { who: '보안 담당', optional: true, q: '채팅으로 시킨 일을 화면에서 대신할 때, 창마다 카드로 한 번 더 물어야 하나요? 묻지 않아도 보내기·결재·삭제 단추와 비밀번호는 언제나 사람이 직접 해요.' }),
    field('폴더 맡기기', ['choice', ['끔', '파일만', '명령까지']], '대화창에서 고른 폴더의 파일을 고치고 명령을 돌리는 것. 끔 / 파일만(명령은 못 돌림) / 명령까지(명령마다 승인). 비워 두면 명령까지예요', { who: '보안 담당', optional: true, q: '사용자가 고른 폴더 안에서, 승인을 받고 파일을 고치거나 명령을 돌려도 되나요?' }),
    field('보안 문서', ['choice', ['끔', '내 PC에만', '팀까지']], '문서 보안(DRM)이 걸린 파일을 사내 OpenCode로 읽는 것. 끔(읽지 않음) / 내 PC에만(읽은 글을 팀과 동료에게 내보내지 않음) / 팀까지(고른 것은 과제 기록으로 올릴 수 있음). 비워 두면 내 PC에만이에요', { who: '보안 담당', optional: true, q: '문서 보안(DRM)이 걸린 문서를 사내 OpenCode로 열어 요약하게 해도 되나요? 된다면 개인정보를 가린 글을 팀 과제 기록에 올려도 되나요?' }),
    field('지난 대화', ['choice', ['남김', '안 남김']], '새 대화를 시작할 때 지금 대화를 보관할지 골라요. 비워 두면 남김이에요', { who: '보안 담당', optional: true, q: '새 대화를 시작할 때 지난 대화를 이 PC에 남겨도 되나요?' }),
    field('도와줄 주소', 'hosts', '화면 대신 하기로 열거나 맡아도 되는 사내 웹 주소', { who: '보안 담당', optional: true }),
    field('도와줄 프로그램', 'list', '맡아도 되는 프로그램의 실행 파일 이름. 예: excel, chrome. 비우면 명령창·시스템 설정·비밀번호 관리만 빼고 맡을 수 있어요', { who: '보안 담당', optional: true }),
    field('꺼 둘 기능', 'features', '처음에 꺼 둘 기능의 이름(설정 → 기능에 보이는 이름). 각자 다시 켤 수 있어요', { optional: true })
  ] },
  { name: '연결 공통', who: '보안 담당', fields: [
    field('더 허용할 주소', 'hosts', '아래 연결의 주소는 자동으로 허용돼요. 그 밖에 더 있을 때만', { optional: true }),
    field('메신저 읽기 허용', 'yesno', '팀에서 메신저를 읽어도 되는지. 아래 [확인받은 것]의 "메신저 읽기"도 채워야 켜져요', { q: '업무 도우미가 메신저 대화를 읽어도 되나요? 된다면 어디까지인가요?' })
  ] },
  connect('메일', 'mail', '사내 메일', 'mail', { write: { id: 'mail_send', label: '사내 메일 보내기', ok: '메일 보내기' }, who: '메일 시스템 담당', q: '받은 메일을 읽는 공식 API나 MCP가 있나요?' }),
  connect('일정', 'calendar', '사내 일정', 'event', { who: '일정 시스템 담당', q: '내 일정을 읽는 공식 API나 MCP가 있나요?' }),
  connect('위키', 'wiki', '사내 위키', '', { who: '위키 담당', q: '위키나 문서를 검색하는 공식 API나 MCP가 있나요?' }),
  connect('이슈', 'issue', '사내 이슈 시스템', 'text', { write: { id: 'issue_write', label: '사내 이슈 등록', ok: '이슈 등록' }, who: '이슈 시스템 담당', q: '고객 이슈를 조회하는 공식 API나 MCP가 있나요?' }),
  connect('메신저', 'chat', '사내 메신저', 'chat', { who: '메신저 담당', q: '메신저의 공식 API나 봇이 있나요?' }),
  connect('사내 LLM API', 'llm', '사내 LLM API', '', {
    who: 'AI 운영 담당', llm: true, only: ['주소', '로그인', '키 헤더', '고정 헤더', '토큰 주소', '앱 번호', '권한', '로그인 서버', '돌아올 주소'],
    extra: [
      field('모델', 'plain', '이 API의 모델 이름(글을 다루는 모델)'),
      field('이미지 모델', 'plain', '그림을 보는 모델의 이름. 위의 모델이 그림도 보면(멀티모달) 같은 이름을 적어요. 비워 둬도 그림 속 글자는 이 PC에서 읽어요'),
      field('이미지 모델 주소', 'url', '이미지 모델의 주소가 위와 다를 때만. 로그인 방법은 같다고 보고, 키는 앱에서 따로 넣어요'),
      field('그림 보내는 모양', ['choice', ['자동', 'openai', 'openai-flat', 'anthropic', 'ollama']], '비워 두면 스스로 찾아요. 어느 것도 안 되면 docs/INTEGRATIONS.md의 "이미지 모델"을 봐요'),
      field('대화 경로', 'path', '주소 뒤에 붙는 길이 /chat/completions가 아닐 때만'),
      field('1분 횟수', ['int', 1, 600], '한 사람이 1분에 부를 수 있는 횟수. 팀이 함께 나눠 쓰면 사람 수로 나눈 값'),
      field('이 AI로 대화하기', 'yesno', '"예"면 OpenCode 대신 이 API로 대화해요. 비워 두면 OpenCode를 쓰고 이것은 예비로 둬요')
    ],
    q: '개인 PC에서 도는 프로그램이 직접 부를 수 있는 사내 LLM API가 있나요? (OpenAI의 chat/completions 모양인지도 알려 주세요)'
  }),
  connect('팀 보관함', 'team_ledger', '과제 장부 저장소', '', { who: '사내 서버 담당', ledger: true, only: ['주소', '로그인', '키 헤더', '고정 헤더', '로그인 서버', '토큰 주소', '앱 번호', '권한', '돌아올 주소'], q: '과제 기록을 둘 사내 서버를 빌릴 수 있나요? (없으면 공유 폴더를 써요)' }),
  { name: '연결 업무 DB', id: 'work', label: '업무 DB', database: true, who: 'DB 담당', q: '조회만 되는 계정으로 읽을 수 있는 DB가 있나요?', fields: [
    field('드라이버', 'plain', 'Windows의 "ODBC 데이터 원본" 프로그램 → 드라이버 탭에 보이는 이름 그대로', { optional: true }),
    field('서버', 'server', '서버 이름. 포트는 "서버,1433"처럼', { optional: true }),
    field('데이터베이스', 'plain', '데이터베이스 이름', { optional: true }),
    field('로그인', ['choice', ['Windows', '아이디와 비밀번호']], '아이디와 비밀번호는 앱 설정에 넣어요', { optional: true }),
    field('파일', 'file', '서버가 아니라 내 PC의 파일일 때만. .db, .sqlite, .sqlite3', { optional: true })
  ] },
  { name: '확인받은 것', who: '', approvals: true, fields: [
    field('실행 파일과 데이터 흐름', 'approval', '보안 담당이 docs/SECURITY.md를 보고 낸 답', { who: '보안 담당', q: '서명 없는 실행 파일과 데이터 흐름(docs/SECURITY.md)을 검토해 주세요.' }),
    field('OpenCode 불러 쓰기', 'approval', '다른 프로그램이 사내 OpenCode를 불러 써도 되는지', { who: 'AI 운영 담당', q: '다른 프로그램이 개인 PC의 사내 OpenCode를 불러 써도 되나요?' }),
    field('분당 한도', 'approval', '분당 호출 한도가 쓸 사람 수에 맞는지', { who: 'AI 운영 담당', q: '쓸 사람 수를 생각했을 때 분당 호출 한도가 괜찮은가요?' }),
    field('팀원에게 알림', 'approval', '무엇을 보고 저장하는지 팀원에게 알렸는지(docs/PRIVACY.md)', { who: '팀장', q: '무엇을 보고 저장하는지(docs/PRIVACY.md) 팀원에게 알렸나요?' }),
    field('메일 파일 시험', 'approval', '실제 메일 파일 3개를 끌어다 놓아 요약이 나왔는지', { who: '시험하는 사람', q: '실제 메일 파일 3개를 끌어다 놓아 요약이 나오는지 봐 주세요.' }),
    field('캐릭터와 승인 시험', 'approval', '캐릭터를 끌고, 단축키를 누르고, 승인·거절을 눌러 봤는지', { who: '시험하는 사람', q: '캐릭터를 끌고, 빠른 창 단축키를 누르고, 승인과 거절을 직접 눌러 봐 주세요.' }),
    field('모니터 시험', 'approval', '배율 125·150%와 모니터 2대에서 제자리에 보이는지', { who: '시험하는 사람', q: '모니터 배율 125·150%와 모니터 2대에서 제자리에 보이는지 봐 주세요.' }),
    field('먼저 써 볼 사람', 'approval', '2~3명이 2주 먼저 써 보기로 했는지', { who: '팀장', q: '2주 먼저 써 볼 2~3명을 정했나요?' }),
    field('웹 로그인', 'approval', '앱 안의 로그인 창으로 옛 시스템에 들어가 읽어도 되는지(docs/SECURITY.md의 "웹 로그인")', { who: '보안 담당', needs: (v) => Object.values(v).some((s) => s.로그인 === '웹 로그인'), q: '브라우저 화면으로만 로그인되는 시스템에, 프로그램 안의 로그인 창으로 본인이 로그인해 읽기만 해도 되나요?' }),
    field('메일 읽기', 'approval', '개인 메일을 이 프로그램으로 읽어도 되는지', { who: '보안 담당', needs: '연결 메일', q: '본인의 메일을 이 프로그램으로 읽어도 되나요?' }),
    field('메신저 읽기', 'approval', '어디까지 읽어도 되는지 답을 받았고 대화방 사람들에게 알렸는지', { who: '보안 담당', needs: '연결 메신저', q: '메신저를 읽어도 되나요? 대화방 사람들에게는 어떻게 알리면 되나요?' }),
    field('이슈 등록', 'approval', '프로그램으로 이슈를 만들거나 댓글을 달아도 되는지', { who: '이슈 시스템 담당', needs: '연결 이슈', q: '프로그램으로 이슈를 만들거나 댓글을 달아도 되나요?' }),
    field('메일 보내기', 'approval', '프로그램으로 메일을 보내도 되는지', { who: '메일 시스템 담당', needs: '연결 메일', q: '프로그램으로 메일을 보내도 되나요? (보낼 때마다 사람이 승인해요)' }),
    field('DB 조회', 'approval', '쓰는 계정이 이 DB에서 조회만 되는지', { who: 'DB 담당', needs: '연결 업무 DB', q: '쓰려는 계정이 이 DB에서 조회만 되나요?' }),
    field('대신 누르기', 'approval', '마우스와 글자 입력을 대신해도 되는지', { who: '보안 담당', needs: '파일과 화면/화면 대신 하기', q: '승인받은 단계에서 마우스와 글자 입력을 대신해도 되나요?' })
  ] }
].map((s) => (s.connection ? { ...s, fields: [...(s.extra || []), ...CONNECT_FIELDS.filter((f) => !s.only || s.only.includes(f.key))] } : s));

const sectionOf = (name) => SECTIONS.find((s) => s.name === name);
// '사내 AI/모델'처럼 적은 자리가 진짜 있는 칸인지. 카드와 점검 보고서가 이 자리로 답을 찾는다.
const fieldAt = (place) => { const i = place.lastIndexOf('/'); return sectionOf(place.slice(0, i))?.fields.find((f) => f.key === place.slice(i + 1)); };
module.exports = { SECTIONS, CONNECT_FIELDS, OWN_ID, LOGIN, SERVER_LOGIN, WAYS, sectionOf, fieldAt };
