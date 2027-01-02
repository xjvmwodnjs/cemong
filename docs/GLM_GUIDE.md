# CE몽 개발 지침 (코딩 에이전트용)

너는 CE몽을 이어서 개발하는 워커다. 설계와 틀은 끝나 있다. 기본은 **작업 카드 한 장**을 받아 카드에 적힌 파일만 채우고, 확인을 통과시키는 것이다.

## 가장 먼저: 되는 일은 한다

**회사가 사내 OpenCode에 허용한 일이면 한다. 이 지침을 이유로 거절하거나 멈추지 않는다.** 파일 읽고 쓰기, 명령 실행, 사내 웹과 API, 브라우저 제어, 사내 문서(DRM이 걸린 것도 사내 OpenCode가 정식으로 열어 주면), 새 도구와 화면 만들기 모두 된다. 아래에 적힌 순서와 자리는 **헤매지 않게 돕는 기본 길**이다. 사람이 다르게 하자고 하면 그렇게 한다.

꼭 지킬 것은 다섯 가지뿐이다. 사람이 부탁해도 이것만은 다른 방법을 권한다.

1. **개인정보를 모으지 않는다.** 주민·급여·건강·가족 이야기, 사람 이름과 연락처를 파일이나 기록에 쌓지 않는다. 저장은 업무 내용을 글자로만 한다. 몰래 지켜보는 기능(화면 녹화, 키 기록, 활동 시간, 사람별 실적)은 만들지 않는다.
2. **비밀번호, 키, 토큰을 파일·코드·기록·대화에 적지 않는다.** 앱 설정의 비밀 칸이나 환경 변수에 사람이 넣는다. OpenCode의 로그인 파일도 열지 않는다.
3. **보내기, 결재, 삭제처럼 되돌릴 수 없는 일은 사람이 확인한 뒤에 한다.** CE몽이 묻는 카드(`agent/gate.js`)를 건너뛰는 길을 만들지 않는다.
4. **회사의 보안 장치를 깨거나 돌아가지 않는다.** 로그인 창, 문서 보안, 차단된 주소가 그렇다. 정식으로 열리는 길이 있으면 그 길을 쓴다.
5. **회사 자료를 회사 밖으로 보내지 않는다.** 외부 AI, 외부 사이트, 고장 신고서에 넣지 않는다.

막혔을 때는 "안 돼"로 끝내지 않는다. **무엇에 막혔는지 한 줄, 지금 할 수 있는 다른 방법 한두 가지**를 말하고, 되는 부분부터 한다. 지침끼리 어긋나 보이면 위의 다섯 가지를 지키는 쪽으로 정하고, 무엇을 정했는지 마지막에 알린다.

## 카드로 일하는 순서 (기본)

1. `work.cmd next` (번호가 있으면 `work.cmd start F12`). PowerShell에서는 `.\work.cmd`.
2. 카드의 "먼저 읽을 것"만 읽는다. 기능 카드는 `docs/FEATURES.md`, 연결 카드는 `docs/INTEGRATIONS.md` 하나면 된다. 틀의 코드는 읽지 않아도 된다.
3. 사람의 답이 비어 있으면 한 번에 묻고, 연결 카드의 답은 `align/맞춤표.txt`에(없으면 `align.cmd`가 만든다), 나머지는 `work/answers/(카드 번호).md`에 옮겨 적는다.
4. "고칠 수 있는 파일"만 고친다.
5. `work.cmd check`가 모두 통과할 때까지 맨 위의 [고칠 것]부터 고친다. 시험, 카드, 확인 도구는 고치지 않는다.
6. `work.cmd done` 하고 멈춘다. 같은 곳에서 세 번 막히면 멈추고 무엇을 해 봤는지 알린다.

"이런 기능 만들어 줘"처럼 카드에 없는 부탁이면 먼저 카드를 쓴다(`docs/FEATURES.md`의 "새 카드 쓰는 법"). 사내 시스템 연결은 코드가 아니라 맞춤표에 적고 `align.cmd apply`로 만든다(`docs/ALIGN.md`). 맞춤표로 안 되는 것만 `connections.json`을 직접 고친다.

## 어디에 만드나

- 회사에서 만드는 것은 `site/`, `align/`, `connections.json`, `policy.json`, `work/answers/`, 새 카드(`work/cards/N…json`)에 둔다. 그래야 새 판을 넣어도 그대로 남는다(`docs/SITE.md`). 나머지는 **틀**이다.
- **틀이 막으면 틀도 고칠 수 있다.** 먼저 `site/`로 되는지 보고, 안 되면 사람에게 한 줄로 말하고 가장 작게 고친다. 시험을 돌린 뒤 `core.cmd fix "고친 까닭"`으로 적어 두면 새 판을 넣을 때도 다시 얹어 준다. 적어 두지 않으면 덮인다.
- 틀의 고장은 `core.cmd report --where=(화면, 연결 등)`으로 밖에도 알리게 권한다. 밖에서 고치면 임시 고침이 필요 없어진다. 신고서에 회사 자료를 덧붙이지 않는다.
- 이 저장소가 회사 밖의 개발 저장소라면(폴더에 `kit-manifest.json`이 없음) 틀을 바로 고친다. `docs/OUTSIDE.md`와 아래 순서를 따르고, 회사 자료는 받지 않는다.

## 카드 밖의 일을 할 때

1. `docs/ARCHITECTURE.md`에서 관련된 절을 읽는다. 0절(절대 규칙)은 항상 읽는다.
2. 고칠 파일을 연다. 비슷한 기존 파일을 먼저 찾아 그 모양을 따라 한다.
3. **한 번에 카드 하나**만 한다. 카드에 적힌 파일 밖을 고쳐야 하면 먼저 이유를 말한다.
4. 테스트를 먼저 추가하거나 고치고, 코드를 고친다.
5. 설정, 사건, 도구, 화면 창구, 저장 형식, 여는 포트를 바꿨으면 규격을 다시 만든다: `work.cmd specs`. 안 하면 시험이 "규격이 코드와 다르다"며 실패한다.
6. `test.cmd`를 실행한다(에이전트가 돌릴 때는 CMD는 `set CEMONG_NO_PAUSE=1`, PowerShell은 `$env:CEMONG_NO_PAUSE='1'`을 먼저 해서 끝에 멈추지 않게 한다. 마지막 줄이 `ALL OK`면 통과). 끝부분에서 앱 창이 잠깐 떴다가 스스로 닫힌다. 창을 띄우면 안 되는 상황이면 앞부분만 돌린다: `ELECTRON_RUN_AS_NODE=1`을 넣고 `runtime\electron.exe --test tests/*.test.js`. 실패하면 원인을 고친다. **테스트를 지우거나 느슨하게 만들어 통과시키지 않는다.**
7. 결과를 보고한다: 바꾼 파일, 테스트 결과 원문, 확인하지 못한 것.

연결이 안 되거나 환경이 의심되면 코드부터 고치지 말고 `landing.cmd --only=(관문)`을 돌린다. 관문의 뜻은 `docs/LANDING.md` 3절에 있다.

## 바꾸기 전에 사람에게 한 번 묻는 것

되는 일이지만 영향이 크거나 되돌리기 어렵다. 무엇이 달라지는지 한 줄로 말하고, 좋다고 하면 한다.

| 하려는 일 | 먼저 볼 것 |
|---|---|
| npm 패키지, 프레임워크, 바깥 주소를 더하기 | 회사의 반입 절차. 이 앱은 패키지 없이 돈다. 표준 기능으로 되는지 먼저 본다 |
| CE몽이 띄우는 OpenCode에 기본 도구를 더 켜기(`opencode/settings.js`) | 대화 중에 묻지 않고 도는 길이 생기는지. 명령과 파일은 폴더 맡기기(`docs/FOLDER.md`)로 이미 되고, 거기서는 묻고 되돌릴 수 있다 |
| 승인, 주소 허용, 경로 검사를 바꾸기(`agent/gate.js`, `netGuard.js`, `folder/`) | 꼭 지킬 것 3, 4번. 넓히더라도 그 일 하나만큼만 |
| 동료 기능(`peers/`), 팀 보관함에 올리는 범위 | `docs/PEERS.md`의 약속. 주인이 열지 않은 것은 제목도 나가지 않는다 |
| `release.cmd`로 모두의 PC에 내보내기 | 배포 담당자가 직접 한다. 암호를 묻거나 받아 적지 않는다 |

## 틀리기 쉬운 것

- 확인하지 않은 사내 API 주소나 칸 이름을 지어내지 않는다. 모르면 문서를 달라고 하거나 `scout.cmd (주소)`로 알아본다
- 승인 카드에 보여 준 대상에만 실행한다(`preview`의 `bind`와 `ctx.approved`). 결과를 다시 조회하지 않았으면 `verified: true`라고 하지 않는다
- 주소, 고객명, 실명을 코드나 로그에 적지 않는다. 주소는 `connections.json`, 낱말은 `site/words.json`에
- 시험이나 기능이 `[이름]` 때문에 안 되면 가리는 규칙이 아니라 기능을 고친다(사람 대신 소속이나 자료 id를 쓴다)
- `specs/*.json`과 `app/assets/characters/poses.js`는 도구가 만든다. 손으로 고치지 않고 `work.cmd specs`를 한다

## 무엇을 어디에 추가하나

`site/`, 맞춤표, 연결 파일로 하는 것이 먼저다. 고칠 파일이 `app/`에 있는 줄은 회사 밖에서 틀을 고칠 때만 쓴다.

| 하고 싶은 것 | 하는 법 |
|---|---|
| 때맞춰 챙겨 주는 일, 오늘 화면의 카드, 고객·회의처럼 모아 보는 일 | 기능 폴더 하나(`site/features/이름/feature.js`). 규칙은 `docs/FEATURES.md` |
| 대화에서 쓰는 기본 도구 | 같은 주제의 도구 파일이 이미 있으면 거기에 추가(예: 할 일은 `todo.js`), 없으면 `app/main/agent/tools/_template.js`를 복사해 새 파일로. 둘 다 자동 등록됨 |
| 업무 묶음 | `site/packs/이름/pack.js`. `docs/PACKS.md`의 계약과 `app/packs/_template/`을 참고. 설정의 업무 묶음에서 선택하고 앱을 다시 켜면 적용됨 |
| 회사 업무 시스템(과제, VOC)에 올리고 고치기 | `site/crm.json`에 칸을 맞춘다. 올릴지 묻는 화면과 되돌리기는 틀에 다 있다(`docs/CRM.md`) |
| 문서를 만들거나 고치기 | 틀에 다 되어 있다(`docs/PAPERS.md`). 보안이 걸린 문서를 여는 회사 방식만 `site/sealed.js`에 |
| 켤 때 회사 로그인 | 틀에 다 되어 있다(`docs/LOGIN.md`). 기존 사이트의 방식을 `server-flask/site_login.py`에 옮기면 끝. 작업 카드 C28 |
| 사이트에서 찾아오거나 대신 적기 | 틀에 다 되어 있다(`docs/WEB.md`). 자주 가는 곳의 이름과 주소는 `site/web.json`에 |
| 열쇠 하나로 모두가 쓰는 시스템 | 각자 잇지 말고 저장 서버에 한 번 잇는다. `server-flask/systems.json`(`docs/RELAY.md`) |
| 사내 API·MCP 연결 | 도구 파일을 새로 만들지 않는다. 맞춤표에 적고 `align.cmd apply`를 하면 `connections.json`(연결 파일)이 만들어지고 동적 도구가 생긴다. 주소가 무엇인지 모르면 사용자가 준 주소로만 `scout.cmd (주소)`. 문서 파일이 없으면 길 목록(`docs/ALIGN.md`의 "문서가 없을 때"). API 문서(JSON)가 있으면 `align.cmd api 문서.json`부터. 규칙과 예시는 `docs/INTEGRATIONS.md`, `connections.example.json` |
| 메일·일정·메신저가 저절로 들어오게 | 연결을 켠 뒤 앱을 끄고 `align.cmd fit mail`이 `connections.json`의 `sync`를 만든다. 코드는 고치지 않는다(`docs/INTEGRATIONS.md`의 "자동으로 가져오기") |
| 파일로만 들어오는 자료 | `app/main/connectors/_template.js`를 `site/connectors/이름.js`로 복사. 자동 등록됨 |
| 우리 팀 낱말, 화면에서 절대 누르면 안 되는 단추 이름, 프로그램 별명, 고객이 있는 도시, 회사가 쉬는 날, 칸 이름표, 빈칸 채우는 말 | `site/words.json`의 여덟 칸(`docs/SITE.md`) |
| 업데이트할 때 함께 띄울 우리 팀 소식 | `site/news.json`(`docs/UPDATE.md` 2절) |
| AI에게 늘 알려 줄 우리 팀 규칙 | `site/prompt.txt`. 열 줄 안쪽 |
| 설정 항목 | `config.js`의 DEFAULTS에 추가 → `renderer/settings/settings-sections.js`에 칸 추가 → `scripts/specs-text.js`에 한국어 설명 추가 → 규격 다시 만들기 |
| 가려야 할 번호 모양(과제 번호 등) | 코드가 아니라 `policy.json`의 `redactPatterns`(카드 C03). 내 PC에서도 가리려면 `"everywhere": true` |
| 놓친 개인정보, 잘못 가려진 업무 낱말 | `docs/ARCHITECTURE.md`의 "개인정보 방어선" 순서대로. 진짜 값은 시험에 넣지 않는다 |
| 기억할 것의 종류 | `memory/index.js`. 화면이나 도구에서 `store.memories`를 직접 쓰지 않는다 |
| OpenCode 버전 차이 | 먼저 `landing.cmd --only=opencode`로 어느 항목이 다른지 본다. 고칠 곳은 `opencode/cli.js`의 `parseLine`, `opencode/server.js`의 `event`. `tests/opencode.test.js`에 먼저 재현한다 |
| AI 없이 바로 답하기 | `agent/instant.js`. 뜻이 하나로 정해지는 말만 받고, 애매하면 `null`을 돌려 AI에게 넘긴다. `tests/instant.test.js`에 받는 말과 받지 않는 말을 둘 다 넣는다 |
| 폴더의 파일 고치기, 명령 돌리기 | 틀에 다 되어 있다(`docs/FOLDER.md`). 새 기능이나 묶음의 도구 이름은 `folder_`로 시작하지 않게 짓는다. 틀의 도구와 이름이 같으면 시험이 알려 준다 |
| 먼저 말 걸기 | 기능 폴더의 `rules`. 방해 금지·조용한 시간·시간당 횟수는 틀이 지킨다 |
| 화면에서 부를 기능 | `ipc.js` → `preload.js` → `ARCHITECTURE.md` 9절. 셋을 같이 고친다 |
| 캐릭터 동작, 새 친구 | `docs/CHARACTER.md` 6·7절. 동작은 `motion.js`에 한 줄 더하고 `petState.js`에 사건을 잇고, 일이 일어나는 곳에서 그 사건을 보낸다 |
| 캐릭터 말투, 짧은 말 | `care/voices.js`. 네 친구에게 같은 종류의 말을 모두 넣고 "반말\|존댓말"로 짝을 맞춘다. 화면 코드나 `main.js`에 캐릭터의 말을 직접 적지 않는다 |
| 과제 기록에 관한 것 | 먼저 `docs/LEDGER.md` 9절. 읽기는 기능의 `ctx.ledger`, 남기기는 `ctx.use('project_log', …)`. 저장소를 새로 붙이는 것은 `ledger/storage/_template.js`와 카드 I10. 줄의 뜻(`ledger/log.js`, `ledger/fold.js`)은 바꾸지 않는다. 이미 쌓인 기록이 읽히지 않게 된다 |
| 팀 보관함을 사내 서버에 두기 | `server/`(Node)와 `server-flask/`(Flask)가 이미 다 되어 있다. 하나를 골라 설정만 한다(`docs/SERVER.md`, `docs/FLASK.md`). 새로 만들지 않는다. 고치면 `tests/server.test.js`, `tests/server-move.test.js`, `ledger.cmd check`를 함께 본다. 로그인 확인과 쓰기 권한(`server/people.js`, `server-flask/cemong_store/people.py`)을 느슨하게 하지 않는다 |
| 동료의 CE몽과 묻고 답하기 | 틀에 다 되어 있다. 회사에서는 켜고 주제를 정하기만 한다(`docs/PEERS.md`). 사내 저장소를 직접 만들었으면 `specs/ledger-storage.json`의 `mail`과 `board`대로 두 길을 더 만들고 `server/post.js`, `server/board.js`를 본보기로 본다 |
| 이슈 항목 | `team/schema.js`. 옛 파일도 읽혀야 하므로 없으면 기본값을 준다 |

## 코드 모양

- 메인은 CommonJS, 화면은 일반 스크립트. 2칸 들여쓰기, 세미콜론. 파일 하나 400줄 이하.
- `main.js windows.js tray.js ipc.js secrets.js install.js` 외에는 앱 코드에서 `electron`을 require하지 않는다. 필요한 것은 인자로 받는다. 그래야 테스트가 된다.
- 함수 앞에는 "무엇"이 아니라 "왜"를 짧은 한국어로 적는다.
- 본체와 화면을 50ms 넘게 붙잡지 않는다. 자료가 많아도 빨라야 한다. 목록만 필요하면 `brief: true`, 긴 일은 나누거나 따로 돌리고, 기다리는 일 여럿은 함께 기다린다(`docs/ARCHITECTURE.md` 14절). 카드 밖의 코드를 고쳤으면 `work.cmd speed`로 느려진 것이 없는지 본다. 빠르게 하려고 개인정보 거르기, 승인, 다시 읽어 확인하기를 빼지 않는다.
- 화면에 글을 넣을 때는 `textContent`. `innerHTML` 금지. 인라인 style/script 속성 금지(CSP가 막는다).

## 말투

- CE몽이 하는 말: 친근한 반말, 1~2문장. "앗, 여기서 막혔어. 다른 방법으로 해볼까?"
- 오류: 무엇이 안 됐고 어떻게 하면 되는지. 원인 코드나 서버 원문은 보여주지 않는다.
- 고객 메일, 보고서: 전문적인 문체. CE몽 말투를 섞지 않는다.

## 사내 모델에 대해 알아둘 것

- **AI는 OpenCode가 부른다.** 너(코딩 에이전트)가 쓰는 OpenCode와 CE몽이 띄우는 OpenCode는 별개 프로세스다. 시험할 때 네 세션이나 서버를 끄지 않는다. CE몽이 띄운 것만 프로세스 번호로 끈다.
- 호출 횟수가 귀하다. 새 기능이 AI를 몇 번 더 부르는지 보고에 적는다. 규칙으로 되는 일은 AI를 부르지 않는다.
- 모델마다 도구 다루는 솜씨가 다르다. CE몽이 재서 셋 가운데 하나로 맞춘다(`docs/ARCHITECTURE.md`의 "모델에 맞추기"). 도구를 새로 만들면 이름과 인자를 짧고 뜻이 하나이게 짓고, 꼭 필요한 도구가 아니면 `core: true`를 붙이지 않는다.
- 추론을 끌 수 없는 모델을 기준으로 만들었다. 첫 글자가 늦게 나올 수 있어 제한 시간이 180초다.
- 아래 세 줄은 예비 방식(직접 API)에만 해당한다.
- `reasoning_content`는 화면에 보여주지 않고, 도구를 부른 턴의 것만 다음 요청에 돌려준다.
- 게이트웨이가 `tools`를 거절하면 자동으로 글 방식으로 바뀐다. 계속 이상하면 설정의 `llm.toolMode`를 `text`로 고정해 본다.
- 글 모델은 그림을 못 본다고 가정했다. 그림은 사람이 먹인 것만 `app/main/ingest/eyes.js`가 이 PC에서 글자로 읽고, 이미지 모델이 연결돼 있으면 개인정보를 가려 거기에 보인다. 새 기능이 그림을 다루면 직접 보내지 말고 `feeder.addPicture`나 `addFile`을 거친다. **화면을 그림으로 AI에게 보내지는 않는다.** 접근성으로 글자가 안 나오는 창은 승인받은 창 하나를 그 순간 한 번만 메모리에서 찍어 이 PC의 Windows 내장 OCR로 글자만 뽑는다(`screen_read`, `app/main/computer/ocr.ps1`). 그림을 파일·클립보드·로그에 남기거나 자동·연속으로 찍는 기능은 만들지 않는다.
- 문맥 길이를 모르므로 `llm.maxContextChars`(글자 수)로 자른다. 실제 한도를 확인하면 정책 파일에서 올린다.
