# 사내 착륙 안내서

받은 키트를 회사 PC에서 처음 켜고, 사내 AI와 시스템에 연결하고, 팀에 나눠주기 전까지의 순서입니다. 각 단계는 `landing.cmd`가 확인해 줍니다.

## 1. 미리 모을 값

처음 연결할 때 코드를 고칠 필요는 없습니다. 아래 값만 채우면 됩니다. 모르는 값은 비워 두고 시작해도 됩니다.

| 값 | 누구에게 묻나 | 어디에 넣나 | 확인하는 관문 |
|---|---|---|---|
| 다른 프로그램이 사내 OpenCode를 불러 써도 되는지 | AI 운영 담당 | (승인 기록) | 사람이 확인 |
| 쓸 모델(`제공자/모델`) | AI 운영 담당 | 앱 설정에서 고르기 → `defaults.opencode.model` | `ai` |
| 허용할 제공자 ID | AI 운영 담당 | `locked.opencode.allowedProviders` | `files` |
| 한 사람의 분당 호출 한도 | AI 운영 담당 | `defaults.opencode.maxCallsPerMinute` | 사람이 확인 |
| 팀 공유 폴더(`\\서버\폴더`)와 쓰기 권한 | 팀장, 파일 서버 담당 | `defaults.team.dir` | `team` |
| 고객·분류 목록 | 팀장 | 팀 폴더의 `team.json` | `team` |
| 저장한 메일 파일의 확장자 | 쓰는 사람 | `defaults.mail.extensions` | 사람이 확인 |
| 사내 API·MCP 주소, 도구 이름, 로그인 방식 | 시스템 담당 | `connections.json` | `files`, `links` |
| 연결해도 되는 주소 목록 | 보안 담당 | `locked.connections.allowedHosts` | `files` |
| 가려야 할 코드 모양(과제 번호 등) | 보안 담당 | `redactPatterns` | `files` |
| 실행 파일 서명 방법 | 보안 담당 | 환경 변수 `CEMONG_SIGN_CMD` (`docs/DEPLOY.md` 2절) | 사람이 확인 |

`defaults`, `locked`, `redactPatterns`는 모두 `policy.json`의 칸입니다. 키, 비밀번호, 토큰은 어떤 파일에도 적지 않습니다. 연결에 필요한 비밀값은 각자 설정 화면의 비밀 칸에 넣습니다. 파일 형식은 `specs/policy.schema.json`과 `specs/connections.schema.json`에 있습니다.

## 2. 첫날 순서

| 순서 | 할 일 | 끝났다는 신호 |
|---|---|---|
| 1 | 반입 승인을 받은 뒤, ZIP 파일의 속성에서 "차단 해제"를 누르고 새 폴더에 풉니다(예: `C:\tools\CEmong`) | `run.cmd`, `landing.cmd`가 보임 |
| 2 | `demo.cmd`: 가짜 데이터로 화면을 봅니다 | 캐릭터와 대화창이 뜸 |
| 3 | `landing.cmd`: AI를 부르지 않고 전부 점검합니다 | "막힌 곳 없음"이거나, 다음 할 일이 한 줄로 나옴 |
| 4 | OpenCode에 로그인하고 `run.cmd` → 친구 고르기 → 모델 고르기 → **연결 확인** (`docs/OPENCODE_SETUP.md`) | "연결 잘 됐어!" |
| 5 | `landing.cmd --ai`: 사내 AI로 대화, 도구, 이어 묻기, 멈추기를 확인합니다. AI를 5~8번 부릅니다 | "사내 AI" 항목이 모두 정상 |
| 6 | 앱의 설정에서 팀 공유 폴더를 고릅니다 | `landing.cmd --only=team` 정상 |
| 7 | 연결할 시스템이 있으면 `connections.example.json`을 보고 `connections.json`에 하나만 적습니다 (`docs/INTEGRATIONS.md`) | `landing.cmd --only=files,links` 정상, 설정 → 사내 연결 → **연결 확인**에 도구 개수가 나옴 |
| 8 | `landing.cmd --export-policy`: 지금 이 PC의 설정으로 팀용 `policy.json`을 만듭니다. 내 이름과 캐릭터 같은 개인 설정은 빠집니다 | `landing.cmd --only=files` 정상 |
| 9 | `eval.cmd`: 질문 30개로 사내 기준 점수를 잡습니다. AI를 40번쯤 부르니 한가한 때 합니다 | 30개 중 24개 이상 |
| 10 | `landing.cmd --ai`를 한 번 더 돌리고, `landing-report.md` 아래쪽 "사람이 확인할 일"에 이름과 날짜를 적습니다 | 빈칸이 없음 |

여기까지 되면 `build.cmd`로 배포본을 만들어 2~3명에게 먼저 나눠줍니다. 그다음은 `docs/DEPLOY.md`를 따라갑니다.

이미 예전 키트를 쓰고 있었다면 새 폴더에 풀고 `policy.json`과 `connections.json`만 옮깁니다. 대화, 할 일, 기억, 설정은 `%APPDATA%\CEmong`에 있어 그대로 이어집니다. 예전 키트에서 코드를 고쳤다면 새 폴더에 바로 덮지 말고 고친 부분을 비교해 옮깁니다.

## 3. 관문 읽는 법

`landing.cmd`는 위에서부터 봅니다. 앞 관문이 막히면 뒤도 대개 막히므로 맨 위의 **막힘**부터 풉니다.

| 관문 | 보는 것 | 자주 막히는 이유 |
|---|---|---|
| `kit` 받은 파일 | 빠지거나 바뀐 파일, 차단 표시, 폴더 위치 | 압축을 푸는 중 보안 프로그램이 일부를 지움 |
| `pc` 이 PC | 사양, 데이터 폴더, 내 PC 안 통신, PowerShell, 프록시, 인증서 | PowerShell이 막힘(이때는 "지금 창 읽기"와 "PC 도와주기"만 못 씀) |
| `files` 팀 설정 파일 | `policy.json`과 `connections.json`의 오타, 안 바꾼 예시 값, 잠금 | `example.internal`을 그대로 둠 |
| `opencode` 사내 OpenCode | 버전과 옵션, 승인·거절, 기본 도구가 막히는지, 로그인·한도 안내, 끝난 뒤 남는 프로그램 | 설치 위치가 특이함, 사내 배포판이 옵션을 바꿈 |
| `ai` 사내 AI | 실제 대화, 도구, 이어 묻기, 멈추기 | 로그인이 풀림, 호출 한도, 제공자 이름이 다름 |
| `team` 팀 공유 폴더 | 읽기, 쓰기, 속도, 여러 명이 동시에 올리기 | 권한, VPN |
| `links` 사내 연결 | 적은 주소가 열리는지, 인증서와 프록시 | 사내망 밖, 허용 주소 누락 |
| `tests` 앱 자체 시험 | 자동 시험 전부, 화면 점검 | 고친 코드, 투명 창을 막는 원격 PC |
| `quality` 답 품질 | 최근 `eval.cmd` 결과 | 아직 안 잼 |

`opencode` 관문은 이 PC의 OpenCode를 내 PC 안의 가짜 AI에 붙여 봅니다. 그래서 여기는 되고 `ai`에서 안 되면 원인은 로그인, 한도, 모델 이름 쪽입니다. 사내 연결도 `fake-corp.cmd`와 `connections.fake.json`으로 같은 방법을 쓸 수 있습니다.

보고서에는 대화와 비밀값이 들어가지 않고 사용자 폴더 이름과 연락처 모양은 가려집니다. 그래도 밖으로 보내기 전에 한 번 읽어 봅니다.

## 4. 막혔을 때

1. 보고서의 "다음 할 일" 한 줄을 먼저 합니다.
2. `docs/CHECKLIST.md`의 "안 뜰 때" 표를 봅니다.
3. 그래도 안 되면 `landing-report.md`를 코딩 에이전트에게 주고 아래 "막힌 곳 풀기" 지시문을 붙여 넣습니다.

OpenCode 서버가 안 뜨면 앱 설정의 연결 방식을 "명령줄"로 바꿔 봅니다. 급하면 예비 방식인 사내 API 직접 연결로 바꿀 수 있지만, 그때는 공용 API의 분당 한도를 팀 전체가 나눠 쓰게 됩니다.

## 5. 코딩 에이전트에게 넘기기

이 폴더를 사내 OpenCode로 열고 하나씩 그대로 붙여 넣습니다. 에이전트는 이 폴더의 `AGENTS.md`를 자동으로 읽습니다.

**1. 상태 파악**

> AGENTS.md와 landing-report.md를 읽고, 지금 되는 것과 막힌 것을 다섯 줄로 정리해 줘. 아직 고치지는 마.

**2. 막힌 곳 풀기**

> landing-report.md의 첫 번째 "막힘"만 해결해 줘. 원인을 먼저 설명하고, 설정으로 풀리는지부터 봐. 코드를 고쳐야 하면 시험을 먼저 만들어. 끝나면 landing.cmd --only=(관문 이름)과 test.cmd 결과를 그대로 보여줘.

**3. 사내 시스템 연결**

> docs/INTEGRATIONS.md와 specs/connections.schema.json을 읽고, 아래 API 문서를 connections.json 항목 하나로 바꿔 줘. 문서에 없는 값은 지어내지 말고 나한테 물어봐. 조회만 넣고 쓰기는 넣지 마.

**4. 메일 형식 맞추기**

> docs/BACKLOG.md의 2번 카드를 진행해 줘. 예시 메일 파일이 안 읽히면 그 모양을 시험으로 먼저 만들어 줘.

**5. 우리 팀 업무 묶음**

> docs/PACKS.md를 읽고 "(업무 이름)" 묶음을 새로 만들어 줘. app/packs/ 아래에만 추가하고 공통 코드는 고치지 마. test.cmd --packs=(묶음 이름) 결과를 보여줘.

**6. 검토 (반드시 새 대화에서)**

> 방금 바뀐 내용을 처음 보는 검토자로서 봐 줘. 승인 없이 실행되는 경로, 비밀값 노출, 자료 손실, 느슨해진 시험만 찾아 줘. 고치지는 마.

사내 저장소에 올릴 때는 이 폴더에서 `git init`부터 합니다. 실행기, 점검 보고서, 채점 결과, 각자 만든 문항은 `.gitignore`로 빠집니다.

## 6. 더 볼 문서

- 보안 담당: `docs/SECURITY.md`
- 팀원: `docs/PRIVACY.md`, `docs/OPENCODE_SETUP.md`
- 팀장: `docs/DEPLOY.md`, `docs/CHECKLIST.md`
- 이어서 개발할 사람: `docs/BACKLOG.md`의 로드맵, `docs/ARCHITECTURE.md`, `specs/README.md`, 캐릭터는 `docs/CHARACTER.md`
