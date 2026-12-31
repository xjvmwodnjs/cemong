# 사내 착륙 안내서

주소도 문서도 담당자도 아직 모르면 `docs/START.md`를 먼저 봅니다.

받은 키트를 회사 PC에서 처음 켜고, 사내 AI와 시스템에 연결하고, 팀에 나눠주기 전까지의 순서입니다. 각 단계는 `landing.cmd`가 확인해 줍니다. 순서를 외울 필요 없이 `setup.cmd`를 켜면 지금 할 것 하나만 보여 줍니다.

## 1. 미리 모을 값

처음 연결할 때 코드를 고칠 필요는 없습니다. `align.cmd`가 만드는 **맞춤표 한 장**에 아래 값을 적으면 `policy.json`과 `connections.json`이 만들어집니다(`docs/ALIGN.md`). 모르는 값은 비워 두고 시작해도 되고, `align.cmd ask`가 담당자별로 물어볼 글을, `align.cmd forms`가 신청서 초안을 써 줍니다. 주소만 알고 무엇인지 모르면 `scout.cmd (주소)`가 알아봅니다.

| 값 | 누구에게 묻나 | 만들어지는 곳 | 확인하는 관문 |
|---|---|---|---|
| 다른 프로그램이 사내 OpenCode를 불러 써도 되는지 | AI 운영 담당 | (승인 기록) | 사람이 확인 |
| 쓸 모델(`제공자/모델`) | AI 운영 담당 | 앱 설정에서 고르기 → `defaults.opencode.model` | `ai` |
| 허용할 제공자 ID | AI 운영 담당 | `locked.opencode.allowedProviders` | `files` |
| 한 사람의 분당 호출 한도 | AI 운영 담당 | `defaults.opencode.maxCallsPerMinute` | 사람이 확인 |
| 팀 공유 폴더(`\\서버\폴더`)와 쓰기 권한 | 팀장, 파일 서버 담당 | `defaults.team.dir` | `team` |
| 고객·분류 목록 | 팀장 | 팀 폴더의 `team.json` | `team` |
| 팀이 함께 보는 것을 사내 서버에 둘지(없어도 됨. 두면 공유 폴더는 비워도 됨) | 사내 서버 담당 | 키트에 든 과제 저장 서버를 올림(`docs/SERVER.md`, Flask면 `docs/FLASK.md`) | `ledger.cmd check` |
| 팀 보관함 관리자 두 명과 기록 보존 기간 | 팀장 | 설정 → 팀 보관함 → 팀 전체 설정, 또는 `ledger.cmd team` (`docs/LEDGER.md`) | `ledger.cmd status` |
| 쓰던 과제 목록(CSV, 없어도 됨) | 과제 담당 | `ledger.cmd import 파일.csv` | `ledger.cmd status` |
| 저장한 메일 파일의 확장자 | 쓰는 사람 | `defaults.mail.extensions` | 사람이 확인 |
| 사내 API·MCP 주소, 도구 이름, 로그인 방식 | 시스템 담당 | `connections.json` | `files`, `links` |
| 연결해도 되는 주소 목록 | 보안 담당 | `locked.connections.allowedHosts` | `files` |
| 가려야 할 코드 모양(과제 번호 등) | 보안 담당 | `redactPatterns` | `files` |
| 실행 파일 서명 방법 | 보안 담당 | 환경 변수 `CEMONG_SIGN_CMD` (`docs/DEPLOY.md` 2절) | 사람이 확인 |

`defaults`, `locked`, `redactPatterns`는 모두 `policy.json`의 칸이고 맞춤표가 채워 줍니다. 키, 비밀번호, 토큰은 맞춤표를 비롯해 어떤 파일에도 적지 않습니다. 연결에 필요한 비밀값은 각자 설정 화면의 비밀 칸에 넣습니다. 파일 형식은 `specs/policy.schema.json`과 `specs/connections.schema.json`에 있습니다.

## 2. 첫날 순서

| 순서 | 할 일 | 끝났다는 신호 |
|---|---|---|
| 1 | 반입 승인을 받은 뒤, ZIP 파일의 속성에서 "차단 해제"를 누르고 새 폴더에 풉니다(예: `C:\tools\CEmong`) | `run.cmd`, `landing.cmd`가 보임 |
| 2 | `demo.cmd`: 가짜 데이터로 화면을 봅니다. 이어서 `practice.cmd`: 이 PC 안의 가짜 회사로 연결부터 물어보기까지 저절로 해 봅니다 | 캐릭터와 대화창이 뜨고, 연습이 "모두 됐어요"로 끝남 |
| 3 | `landing.cmd`: AI를 부르지 않고 전부 점검합니다 | "막힌 곳 없음"이거나, 다음 할 일이 한 줄로 나옴 |
| 4 | OpenCode에 로그인하고 `run.cmd` → 친구 고르기 → CE몽이 찾은 AI를 보고 **응, 연결해 줘** (`docs/OPENCODE_SETUP.md`). 이어서 1~2분 동안 모델에 맞춥니다 | "연결돼 있어" |
| 5 | `landing.cmd --ai`: 사내 AI로 대화, 도구, 이어 묻기, 멈추기를 확인합니다. AI를 5~8번 부릅니다 | "사내 AI" 항목이 모두 정상 |
| 6 | `align.cmd`로 맞춤표를 만들어 아는 칸을 채우고 `align.cmd apply` (`docs/ALIGN.md`). 모르는 칸은 `align.cmd ask`로 물어봅니다 | `landing.cmd --only=files` 정상 |
| 7 | 앱을 다시 켜고 팀 보관함에 과제를 하나 만들어 기록을 남겨 봅니다 (`docs/LEDGER.md` 4절) | `landing.cmd --only=team`과 `ledger.cmd check` 정상 |
| 8 | 연결할 시스템이 있으면 맞춤표에 **하나만** 적고 다시 `align.cmd apply`. 문서 파일이 있으면 도구도 저절로 만들어집니다 | `landing.cmd --only=files,links` 정상, 설정 → 사내 연결 → **연결 확인**에 도구 개수가 나옴 |
| 9 | `eval.cmd`: 질문 35개로 사내 기준 점수를 잡습니다. AI를 45번쯤 부르니 한가한 때 합니다 | 35개 중 28개 이상 |
| 10 | `landing.cmd --ai`를 한 번 더 돌리고, `landing-report.md` 아래쪽 "사람이 확인할 일"에 이름과 날짜를 적습니다 | 빈칸이 없음 |

여기까지 되면 `build.cmd`로 배포본을 만들어 2~3명에게 먼저 나눠줍니다. 새 버전을 저절로 나눠 주려면 **이때 배포 열쇠부터** 만들고 `release.cmd go`로 만듭니다(`docs/UPDATE.md`). 나중에 만들면 모두 한 번 더 손으로 설치해야 합니다. 그다음은 `docs/DEPLOY.md`를 따라갑니다.

문서 보안(DRM)이 걸린 문서를 쓰는 회사라면 `landing.cmd --sealed="(문서의 전체 위치)"`를 한 번 해 봅니다. 그 문서가 사내 OpenCode로 열리는지만 말하고, 내용은 보여 주지 않습니다.

| 나온 말 | 할 일 |
|---|---|
| CE몽이 바로 읽기: 읽힘 | 없음 |
| 사내 OpenCode로 읽기: 열림 | 없음. 그 문서를 CE몽에 떨어뜨리면 됨 |
| OpenCode도 보안이 걸린 그대로 받음 | 보안 담당에게 `opencode.exe`가 문서 보안을 여는 프로그램으로 등록돼 있는지 물음. OpenCode가 파이썬 같은 다른 프로그램을 켜서 열고 있었다면 이 길로는 안 되니 `core.cmd report`로 밖에 알림 |

맞춤표 대신 앱에서 고른 설정을 그대로 팀에 나눠주고 싶으면 `landing.cmd --export-policy`로 `policy.json`을 만들 수도 있습니다. 내 이름과 캐릭터 같은 개인 설정은 빠집니다.

0.13.0부터는 새 틀 꾸러미를 받아 `core.cmd update (꾸러미.zip) (지문)` 하나로 바꿉니다(`docs/SITE.md`). 그보다 예전 키트를 쓰고 있었다면 새 폴더에 풀고 `align` 폴더(있으면), `policy.json`, `connections.json`, `work/answers/`를 옮긴 뒤 `align.cmd sheet`로 새로 생긴 칸을 더합니다. 대화, 할 일, 기억, 설정은 `%APPDATA%\CEmong`에 있어 그대로 이어집니다. 예전 키트에서 새로 만든 기능은 `site/features/`로 옮깁니다. 틀의 코드를 고쳤다면 그 부분은 옮기지 말고 `docs/SITE.md`의 "틀이 이상할 때"를 따릅니다.

## 3. 관문 읽는 법

`landing.cmd`는 위에서부터 봅니다. 앞 관문이 막히면 뒤도 대개 막히므로 맨 위의 **막힘**부터 풉니다.

| 관문 | 보는 것 | 자주 막히는 이유 |
|---|---|---|
| `kit` 받은 파일 | 빠지거나 바뀐 파일, 차단 표시, 폴더 위치 | 압축을 푸는 중 보안 프로그램이 일부를 지움 |
| `pc` 이 PC | 사양, 데이터 폴더, 내 PC 안 통신, PowerShell, 프록시, 인증서 | 회사 정책이 서명 없는 PowerShell 파일을 막음(이때는 "지금 창 읽기"와 "화면 대신 하기"만 못 씀). 도우미를 진짜로 켜 보고 까닭을 적어 줌 |
| `files` 팀 설정 파일 | `policy.json`과 `connections.json`의 오타, 안 바꾼 예시 값, 잠금 | `example.internal`을 그대로 둠 |
| `opencode` 사내 OpenCode | 버전과 옵션, 승인·거절, 기본 도구가 막히는지, 로그인·한도 안내, 끝난 뒤 남는 프로그램 | 설치 위치가 특이함, 사내 배포판이 옵션을 바꿈 |
| `ai` 사내 AI | 실제 대화, 도구, 이어 묻기, 멈추기, 그림 보기(이미지 모델이 있을 때) | 로그인이 풀림, 호출 한도, 제공자 이름이 다름, 이미지 모델의 이름이나 보내는 모양이 다름 |
| `team` 팀 공유 폴더 | 읽기, 쓰기, 속도, 여러 명이 동시에 올리기, 팀 보관함 저장소의 약속 | 권한, VPN |
| `links` 사내 연결 | 적은 주소가 열리는지, 인증서와 프록시 | 사내망 밖, 허용 주소 누락 |
| `tests` 앱 자체 시험 | 자동 시험 전부, 화면 점검 | 고친 코드, 투명 창을 막는 원격 PC |
| `quality` 답 품질 | 최근 `eval.cmd` 결과 | 아직 안 잼 |

`opencode` 관문은 이 PC의 OpenCode를 내 PC 안의 가짜 AI에 붙여 봅니다. 그래서 여기는 되고 `ai`에서 안 되면 원인은 로그인, 한도, 모델 이름 쪽입니다. 사내 연결도 `fake-corp.cmd`와 `connections.fake.json`으로 같은 방법을 쓸 수 있습니다.

보고서에는 대화와 비밀값이 들어가지 않고 사용자 폴더 이름과 연락처 모양은 가려집니다. 그래도 밖으로 보내기 전에 한 번 읽어 봅니다.

## 4. 막혔을 때

1. 보고서의 "다음 할 일" 한 줄을 먼저 합니다. 틀의 고장으로 보이면 `core.cmd report`로 회사 정보 없는 신고서를 만들어 밖에서 고칩니다(`docs/SITE.md`).
2. `docs/CHECKLIST.md`의 "안 뜰 때" 표를 봅니다.
3. 그래도 안 되면 `landing-report.md`를 코딩 에이전트에게 주고 아래 "막힌 곳 풀기" 지시문을 붙여 넣습니다.

OpenCode 서버가 안 뜨면 앱 설정의 연결 방식을 "명령줄"로 바꿔 봅니다. 급하면 사내 LLM API로 바꿀 수 있습니다(맞춤표 [연결 사내 LLM API]의 "이 AI로 대화하기 = 예"). 그때는 API의 분당 한도를 팀 전체가 나눠 쓰게 될 수 있으니 한도부터 물어봅니다.

## 5. 코딩 에이전트에게 넘기기

이 폴더를 사내 OpenCode로 열면 `AGENTS.md`와 `.opencode` 폴더를 자동으로 읽습니다. 아래 말로 시작합니다. 자세한 것은 `docs/WORKER.md`에 있습니다.

| 하고 싶은 것 | 입력 |
|---|---|
| 회사에 앉히는 일을 한 걸음씩 | `/setup` |
| 지금 상태 보기 | `/cards` |
| 나만 아는 값 알려주기(맞춤표에 적힘) | `/answers` |
| 다음 일 맡기기 | `/next` |
| 사내 시스템 연결 | `/connect C04` |
| 새로 만들고 싶은 것 | `/idea (하고 싶은 것)` |
| 바뀐 것 검토 (새 대화에서) | `/inspect` |

점검에서 막힌 것이 있으면 이렇게 말합니다.

> landing-report.md의 첫 번째 "막힘"만 해결해 줘. 원인을 먼저 설명하고, 설정으로 풀리는지부터 봐. 틀의 코드는 고치지 말고, 틀의 고장이면 core.cmd report를 권해 줘. 끝나면 landing.cmd --only=(관문 이름)과 test.cmd 결과를 그대로 보여줘.

사내 저장소에 올릴 때는 이 폴더에서 `git init`부터 합니다. 실행기, 점검 보고서, 채점 결과, 각자 만든 문항은 `.gitignore`로 빠집니다.

## 6. 더 볼 문서

- 아직 아무것도 모르는 사람: `docs/START.md`
- 맞추는 사람: `docs/ALIGN.md`, 연결을 더 깊이 보려면 `docs/INTEGRATIONS.md`
- 보안 담당: `docs/SECURITY.md`
- 서버 담당: `docs/SERVER.md`, 사내 Flask 서버면 `docs/FLASK.md`
- 팀원: `docs/PRIVACY.md`, `docs/OPENCODE_SETUP.md`
- 배포 담당: `docs/UPDATE.md`
- 팀장: `docs/DEPLOY.md`, `docs/CHECKLIST.md`, `docs/LEDGER.md`
- 이어서 개발할 사람: `docs/WORKER.md`, `docs/SITE.md`, `docs/ARCHITECTURE.md`, `specs/README.md`, 캐릭터는 `docs/CHARACTER.md`
