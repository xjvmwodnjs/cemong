# CE몽 보안 검토 설명서

회사 보안 담당자가 30분 안에 반입·사용 여부를 판단할 수 있게 정리했습니다. 모든 주장의 근거는 코드와 명세 파일이며 각 항목에 백틱으로 붙였습니다. 직원용 안내는 `docs/PRIVACY.md`, 배포·운영은 `docs/DEPLOY.md`, 실제 PC 점검은 `docs/CHECKLIST.md`를 봅니다.

## 1. 한 장 요약

CE몽은 Windows에서 도는 Electron 데스크톱 앱입니다(`specs/sbom.cdx.json`). 런타임 npm 의존성은 0개이고 Electron과 Node 기본 모듈만 씁니다(`specs/sbom.cdx.json`, `docs/ARCHITECTURE.md` 0절). 바탕화면 캐릭터·대화창으로 일을 돕고, AI 호출은 각자 PC에 설치된 사내 OpenCode가 맡습니다(`app/main/opencode/engine.js`, `docs/ARCHITECTURE.md` 6절). OpenCode를 쓸 수 없는 팀은 사내 LLM API 하나를 정해 그것으로 바꿀 수 있습니다(`app/main/integrations/llmCall.js`).

- **데이터 흐름**: 내 PC → 내 PC의 사내 OpenCode → 회사가 허용한 사내 AI 제공자. 사내 LLM API를 고른 팀은 OpenCode 자리에 그 API가 들어갑니다. 여기에 켠 사내 REST·MCP 연결, 로그인 서버, 토큰 서버, 팀 공유 폴더가 더해집니다(`specs/network.json`).
- **인터넷 접속**: 화면(렌더러)은 네트워크를 전혀 못 씁니다(`app/main/main.js`). 나가는 통신은 ① 사내 OpenCode가 부르는 AI 제공자(허용 목록은 정책 `opencode.allowedProviders`), ② OpenCode 대신 쓰기로 한 사내 LLM API 주소 하나와, 이미지 모델의 주소가 따로면 그것 하나, ③ 켠 사내 REST·MCP 연결, ④ 연결에 적힌 로그인 서버와 토큰 서버, ⑤ 웹 대신 보기(처음에 켜져 있음)가 CE몽 전용 브라우저로 여는 사이트뿐입니다. ⑤는 사용자가 말했거나 허락한 곳이고, 정책 `computer.urlHosts`로 회사 사이트만 열게 묶거나 `capabilities.web: false`로 끌 수 있습니다(2-3절). ②~④의 주소는 모두 정책 `connections.allowedHosts`로 묶을 수 있습니다(`specs/network.json`, `app/main/netGuard.js`). CDN·웹폰트·추적 없음(`docs/ARCHITECTURE.md` 0절). PC 도구로 여는 웹 주소는 설정 목록(`computer.urlHosts`)에 있는 주소를 기본 브라우저로 여는 것뿐입니다(`specs/network.json` open-url).
- **관리자 권한**: 필요 없습니다. `%LOCALAPPDATA%\Programs\CEmong` 사용자 폴더에 설치합니다. 시스템 폴더와 시스템 레지스트리는 건드리지 않고, 사용자가 자동 시작을 켠 때만 내 계정의 로그인 항목 1개를 씁니다(`app/main/install.js`, `docs/DEPLOY.md` 6절).
- **로컬 포트**: 웹 대신 보기는 포트를 열지 않습니다(프로세스끼리 이어진 관만 씀, `app/main/web/browser.js`). 내 PC(127.0.0.1)의 임의 포트 3종만 엽니다(OpenCode 전용 서버, CE몽 도구 MCP 서버, OAuth 콜백, `specs/network.json`). 로그인 서버가 포트까지 등록하라고 할 때만 OAuth 콜백이 연결에 적은 포트를 씁니다. 개발용 가짜 서버와 연습 회사, 둘러보기 도구는 `scripts/`의 시험 도구에만 있고 팀 배포본에는 들어가지 않습니다(`specs/network.json` developmentOnly, `scripts/package.js`).
- **과제 저장 서버(고른 팀만)**: 팀 보관함을 사내 서버에 둘 때만 서버 담당자가 따로 켭니다. 팀원에게 나눠주는 앱에는 들어가지 않습니다. 로그인 없이, 또는 암호화 없이 다른 PC에 여는 설정이면 켜지지 않고, 자기 파일에만 쓸 수 있으며, 요청 내용과 로그인 이름을 로그에 남기지 않습니다(`docs/SERVER.md`, `server/config.js`, `server/people.js`, `tests/server.test.js`, `tests/server-move.test.js`). 사내 Flask 서버에 끼우는 판도 같은 약속과 같은 시험을 지킵니다(`docs/FLASK.md`, `server-flask/cemong_store/web.py`, `tests/server-flask.test.js`). Flask판에는 회사 시스템을 한 번 이어 모두에게 주는 기능이 있으며, 담당자가 `systems.json`을 만들 때만 켜집니다(2-4절).
- **AI 도구 실행**: 파일 쓰기·팀 공유·PC 조작·명령 실행은 사람 승인 카드를 통과합니다. 예외는 사용자가 스스로 고른 둘(맡은 폴더의 "묻지 않고 고치기"와 화면의 "바로 하기", 4절)과, 사용자가 말한 사이트를 여는 웹 대신 보기(2-3절. 적은 것을 넘기는 단추는 카드로 묻고, 보내기·결재·삭제는 사람이 누름)입니다. 승인 판단은 코드가 하며 AI나 자료 속 문장으로 건너뛸 수 없습니다(`app/main/agent/gate.js`, `docs/ARCHITECTURE.md` 0절).
- **폴더 맡기기(명령 실행 포함)**: 사용자가 폴더 하나를 고르면 그 안의 파일을 고치고 명령을 돌립니다. 사내 OpenCode에서 하던 일을 CE몽의 승인 카드와 개인정보 가림을 거쳐 하는 것입니다. **명령은 예외 없이 매번 묻습니다.** 원하지 않으면 정책 한 줄로 전부 또는 명령만 끕니다(`docs/FOLDER.md`, 6절).
- **비밀값**: API 키·연결 비밀·로그인 토큰은 Windows 계정 암호화(DPAPI)로 저장합니다(`app/main/secrets.js`).

## 2. 데이터 흐름 표

| 데이터 | 언제 | 어디로 | 사용자 승인 | 근거 |
|---|---|---|---|---|
| 대화, 먹인 자료(메일·문서·붙여넣은 글). 개인정보는 뺀 글 | 사용자가 말하거나 자료를 줄 때 | 내 PC의 OpenCode → 허용된 사내 AI | 대화 자체는 별도 승인 없음(도구는 4절) | `specs/network.json`, `app/main/opencode/engine.js` |
| 지금 창 글자, 클립보드 | 기능을 켜고 요청할 때 | AI에게 | 매번 또는 "이번 대화 동안" | `specs/tools.json`, `app/preload/preload.js` |
| 다른 창에서 골라 둔 글 | 사용자가 빠른 창의 "고른 글"을 누르거나 "고른 글 …"이라고 말한 그때 | 개인정보를 뺀 뒤 AI에게. 단추로 읽으면 화면에 먼저 보여 주고, 말로 시키면 그 말에 바로 붙임 | 누르거나 말한 것이 곧 허락. 바로 뒤의 창 하나, 골라 둔 글만(20,000자까지). 암호칸·명령창·시스템 설정·비밀번호 관리 프로그램은 거절 | `app/main/computer/selection.js`, `app/preload/preload.js`, `tests/selection.test.js` |
| 접근성으로 안 읽히는 창의 글자(원격 화면·그림·스캔 문서) | 사용자가 요청할 때 | 이 PC의 Windows 내장 OCR로 글자만 뽑아 AI에게 | **항상 매번**(승인한 창 하나를 그 순간 한 번만 메모리에서 찍고 그림은 저장하지 않음) | `specs/tools.json`, `app/main/computer/ocr.ps1` |
| 사용자가 준 그림·캡처·스캔 문서 | 사용자가 파일을 먹이거나 붙여넣을 때 | 글자는 이 PC의 Windows 글자 인식으로 읽음(밖으로 안 나감). 이미지 모델이 연결돼 있으면 그림을 사내 이미지 모델에 한 번 보냄. 개인정보가 보이는 줄은 까맣게 칠하고, 여러 쪽이면 모든 쪽을 먼저 읽어 한 쪽이라도 사적인 서류면 보내지 않음. 글자 인식을 쓸 수 없는 PC에서도 보내지 않음. 글자가 하나도 안 보이는 사진은 가릴 것을 알 수 없어 그대로 보내고, 돌아온 설명에서 개인정보를 뺌. 처음 한 번은 숫자가 든 시험 그림으로 그 모델이 그림을 보는지 확인 | 먹인 것이 곧 허락. 설정에서 끌 수 있고 정책 `locked.pictures.show: false`로 막을 수 있음. 파일 하나에 8장까지. 그림은 디스크에 쓰지 않음 | `app/main/ingest/eyes.js`, `app/main/ingest/eyes.ps1`, `app/main/llm/vision.js`, `tests/eyes.test.js`, `tests/vision.test.js` |
| 암호가 걸린 파일, 복사를 막은 PDF | 사용자가 먹일 때 | 어디로도 보내지 않음 | 풀거나 돌아가지 않고, 못 읽는 까닭과 할 일만 알려 줌 | `app/main/ingest/text.js`, `app/main/ingest/pdfText.js`, `tests/formats.test.js` |
| 문서 보안(DRM)이 걸린 파일 | 사용자가 그 파일을 먹이거나, 맡은 폴더에서 읽게 했을 때 | CE몽은 보안을 풀지 않음. 회사가 `site/sealed.js`에 적어 둔 길이 있으면 그것으로, 없거나 안 되면 이 PC의 사내 OpenCode에게 그 파일을 읽어 달라고 하고(AI는 부르지 않음), 그래도 못 열면 거기서 끝남. 읽은 글은 개인정보를 가린 뒤 보통 자료처럼 이 PC에 저장하고 사내 AI에게 보냄. **원본에 걸려 있던 보안은 이 글에는 없음** | 먹인 것이 곧 허락. 표시를 남겨 동료·과제 기록·팀 이슈로는 나가지 않게 막음(맞춤표 "보안 문서"를 `팀까지`로 풀기 전까지). 맡은 폴더에서 읽은 뒤에는 처음 파일을 고칠 때 ⚠ 카드로 한 번 알리고, 허락하면 그 폴더에서는 다시 막지 않음. 그 내용을 새 문서로 저장할 때는 늘 물음(회사가 보안을 다시 거는 길 `protect`를 적어 두었으면 저장한 뒤 다시 검). 정책 `locked.documents.sealed: "off"`로 끌 수 있음 | `app/main/ingest/sealed.js`, `app/main/opencode/server.js`, `tests/sealed.test.js` |
| 허용 폴더의 파일 | 사용자가 요청할 때 | AI에게 | 매번 또는 "이번 대화 동안"(읽기) | `specs/tools.json` |
| 맡은 폴더의 파일(코드, 글, 문서) | 사용자가 대화창에서 폴더를 고르거나, 설정 "내 PC 폴더"에서 허락해 둔 폴더를 말하고 직접 일을 시켰을 때 | 개인정보와 비밀값을 가린 뒤 AI에게. 저장하지 않음 | 폴더를 고른 것이 허락. 그 폴더 안만. 설정에서 "정해 둔 폴더만"(폴더마다 아래 폴더까지인지, 읽기만인지)이나 "이 PC의 모든 폴더"를 고르면 그 범위는 묻지 않고 엶. Windows, 프로그램, 다른 프로그램의 로그인 정보가 있는 폴더는 어느 쪽이든 빠짐. 열쇠·비밀번호 파일은 열지 않음. 예약한 일과 남의 말로 시작한 일에서는 읽지 못함 | `app/main/folder/place.js`, `app/main/folder/seal.js`, `tests/folder.test.js` |
| 맡은 폴더에서 돌린 명령의 결과 | 사용자가 명령 카드를 승인했을 때 | 개인정보와 비밀값을 가린 뒤 AI에게. 저장하지 않음. 명령 자체가 밖으로 보내는 것은 그 명령에 달림(카드에 ⚠) | **항상 매번** | `app/main/folder/run.js`, `tests/folder-run.test.js` |
| 뒤에서 쓰고 고치는 문서 | 사용자가 문서를 만들거나 고쳐 달라고 했을 때. 있던 문서는 방금 놓은 파일이거나 허락된 폴더의 것만 | 개인정보와 비밀값을 가린 뒤 AI에게. 저장하기 전까지 메모리에만 있음 | 쓰는 동안은 묻지 않음. 저장은 "물어보는 정도"를 따르고, 있던 문서는 옆에 새로 저장함. 사용자가 직접 누른 "저장"은 그것이 허락 | `app/main/papers/desk.js`, `app/main/papers/setup.js`, `tests/papers-desk.test.js` |
| 사내 LLM API(OpenCode 대신) | `engine.kind`가 `api`일 때. 보내는 글은 OpenCode로 갈 때와 같은 문(2-1절 4단계)을 지남 | 연결 파일의 `for: "llm"` 주소 하나, 없으면 설정의 AI 주소 하나 | 주소 고정은 정책으로 | `app/main/integrations/llmCall.js`, `app/main/llm/client.js`, `tests/llm-link.test.js` |
| 사내 REST·MCP 연결 호출 | 켜고 키를 넣은 연결 | 연결에 적힌 사내 서버 | 매번. 조회 도구는 남이 쓴 글을 읽은 뒤에, 넘기는 값이 사용자의 말이나 그 서버가 준 글이 아닐 때만 | `app/main/integrations/index.js`, `specs/tools.json` |
| 자동 가져오기(메일·일정·메신저) | 사용자가 항목을 하나씩 켰을 때 정해진 간격으로 | 연결에 적힌 사내 서버 → 내 PC | 켤 때 한 번. 메신저는 팀 정책 `locked.sync.chat: true`가 있어야 켤 수 있음 | `app/main/sync/index.js`, `tests/sync.test.js` |
| 비서 기능의 AI 호출 | 켜 둔 기능의 때가 됐을 때(하루 상한 있음) | 내 PC의 OpenCode → 허용된 사내 AI | 없음. 읽기 도구만 쓰고 아무것도 바꾸지 못함 | `app/main/features/host.js`, `tests/features.test.js` |
| 회사 계정 로그인(OAuth) | 사용자가 로그인 단추를 눌렀을 때 | 기본 브라우저 → 허용된 인증 서버(원격 MCP·REST API) | 단추 클릭, 다른 주소면 주소 동의 추가 | `app/main/integrations/login.js`, `app/main/integrations/oauth.js` |
| 토큰 발급(아이디와 비밀값) | `auth.type: "token"` 연결을 부를 때 | 연결에 적힌 토큰 서버. 받은 토큰은 메모리에만 두고 만료 30초 전에 바꿈. 리다이렉트는 따르지 않음 | 팀 정책 허용 목록·개인 연결 동의 | `app/main/integrations/tokenLogin.js`, `tests/integrations-logins.test.js` |
| 웹 로그인(SAML·포털) | 사용자가 로그인 단추를 눌렀을 때. 그 뒤 조회할 때 | 앱 안의 로그인 창 → 그 시스템과 연결에 적힌 로그인 서버만 | 단추 클릭. 읽기(GET)만 | `app/main/integrations/webLogin.js`, `app/main/integrations/webSessions.js`, 2-2절 |
| Windows 자동 로그인(Kerberos/NTLM) | `auth.type: "windows"` 연결 호출 시 | 비저장 전용 세션 → 켜지고 정책 통과한 호스트만 | 팀 정책 허용 목록·개인 연결 동의 | `app/main/main.js`, `app/main/integrations/windowsAuth.js` |
| 팀 이슈·지식 | 공유 도구 실행 또는 화면 버튼 | 팀 공유 폴더. 팀 폴더를 비우고 팀 보관함을 사내 서버에 둔 팀은 그 서버 | 도구는 매번, 화면은 저장 직전 가림·정규화 | `specs/tools.json`, `app/main/team/store.js` |
| 웹 대신 보기: 열 주소, 사용자가 시킨 대로 칸에 적는 글. 읽은 페이지의 글자는 개인정보를 가리고 AI에게 | 사용자가 사이트에서 무언가를 시켰을 때 | 그 사이트. CE몽 전용 프로필의 엣지나 크롬 | 사용자가 말한 주소와 전에 가 본 곳은 바로, 처음 보는 곳은 물음. 저장·등록·신청은 적은 것을 카드로 보여 주고, 보내기·결재·삭제·결제는 창을 꺼내 사람이 함. 로그인은 사용자가 기억해 두라고 한 것만 대신함(2-5절) | `app/main/web/rules.js`, `app/main/web/index.js`, `docs/WEB.md`, `tests/web.test.js`, 2-3절 |
| 업무 시스템에 올리는 과제와 VOC(정해 둔 칸만) | 팀이 `site/crm.json`과 연결을 채웠고, 사용자가 카드에서 내용을 보고 누를 때 | 연결에 적힌 업무 시스템 | **항상 매번.** 보낸 뒤 다시 읽어 확인하고, 고친 것은 되돌릴 수 있음. 지우는 기능은 없음 | `app/main/crm/service.js`, `docs/CRM.md`, `tests/crm.test.js` |
| 서버에서 이은 회사 시스템의 호출 | 담당자가 서버의 `systems.json`에 적은 도구를 팀원이 쓸 때 | 내 PC → 사내 Flask 서버 → 그 시스템 | 다른 연결과 같음. 바꾸는 도구는 매번 | `server-flask/cemong_store/relay.py`, `docs/RELAY.md`, `tests/relay.test.js`, 2-4절 |
| 초대 코드(무작위 글자, 어느 조직인지, 남은 횟수) | 조직장이나 관리자가 "초대하기"를 누를 때 | 사내 Flask 서버. 코드는 보낸 사람이 직접 전함 | 누르는 것이 허락. 초대로는 담당자 자리만 얻고, 기한과 횟수가 있으며 거둘 수 있음 | `server-flask/cemong_store/lead.py`, `docs/ORG.md`, `tests/org-lead.test.js` |
| 팀 보관함의 과제 기록(업무 글자, 별명, 앱이 만든 사람 번호) | 사용자가 저장될 글을 보고 넣을 때. 사용자가 "묻지 않고 담을 과제"로 고른 과제는 그 이름이 적힌 자료를 먹일 때 | 팀 공유 폴더 또는 `connections.json`에 적힌 사내 서버 하나 | 도구는 매번, 화면은 미리보기 뒤 버튼. 어느 길이든 저장 직전에 가림 | `app/main/ledger/service.js`, `specs/ledger-storage.json`, `docs/LEDGER.md` |
| 조직 안의 자리 신청(고른 조직과 역할, 별명, 한마디, 로그인 이름). 조직을 나눈 팀만 | 사용자가 조직 탭에서 "신청하기"를 누를 때 | 사내 Flask 서버. 로그인 이름은 확인하는 사람에게만 보이고, 답하면 지움 | 조직장 자리는 관리자만 확인. 볼 수 없는 기록은 서버가 내주지 않음 | `server-flask/cemong_store/org.py`, `app/main/ledger/org.js`, `docs/ORG.md`, `tests/org-server.test.js` |
| 동료와 묻고 답하기(질문, 허락한 자료의 맞는 부분, 맡은 일 한 줄과 미리 알려 둔 것, 별명, 고른 캐릭터, 앱이 만든 사람 번호). 처음에는 꺼져 있음 | 사용자가 카드에서 받는 사람과 글을 보고 물을 때. 답은 주인이 열어 둔 주제와 자료 안에서 저절로, 그 밖에는 주인이 보낼 글을 보고 누를 때. CE몽이 먼저 "보여도 될까?"라고 묻는 것은 허락이 아니며, 답하기 전에는 나가지 않음 | 팀 보관함과 같은 곳(팀 공유 폴더 또는 사내 서버 하나)의 우편함. PC끼리 직접 잇지 않고 포트도 열지 않음 | 켜기, 주제 열기, 받는 사람 고르기는 모두 주인이 함. 나가기 직전에 팀용 개인정보 빼기를 다시 지나고, 받는 사람의 열쇠로 잠그고 서명함(X25519·AES-256-GCM·Ed25519, Node에 든 것). 답하는 쪽은 AI를 쓰지 않음. 정책으로 끌 수 있음 | `app/main/peers/service.js`, `app/main/peers/seal.js`, `app/main/peers/share.js`, `docs/PEERS.md`, `tests/peers.test.js`, `tests/peers-change.test.js` |
| PC 조작(클릭·입력·앱 열기) | 사용자가 요청할 때 | 내 PC의 다른 프로그램 | 매번 | `specs/tools.json`, `app/main/computer/index.js` |
| 창 하나를 맡아 이어서 하기(읽기·누르기·적기). 그 창의 글자는 개인정보를 가리고 AI에게 | 사용자가 요청할 때(클릭·입력까지 켠 경우) | 맡은 창 하나. "바로 하기"면 사용자가 시킨 창들 | 맡길 때 한 번(창 하나, 대화 한 번, 5분, 40단계까지). 사용자가 "바로 하기"를 켰으면 채팅으로 시킨 말이 허락이고 카드는 없음(말 한 번에 10분, 100단계까지. 4절). 보내기·결재·삭제 단추와 비밀번호 칸은 승인해도 하지 않음 | `app/main/computer/task.js`, `app/main/computer/guard.js`, `tests/screen-task.test.js` |
| 오류 로그 | 앱이 돌아가는 동안 | 내 PC 로그 폴더(가림 처리) | 없음 | `app/main/log.js` |
| 진단 보고서 | 사용자가 "결과 복사"를 눌렀을 때 | 사용자가 직접 보내는 곳 | 사용자가 직접 복사 | `app/main/diagnose.js` |
| 둘러보기(`scout.cmd`, 개발 키트에만 있음) | 개발하는 사람이 주소를 주고 돌릴 때 | 그 주소 하나에 GET만, 로그인하지 않고, 주소당 16번까지. 429나 503이면 멈춤. 답의 내용은 남기지 않고, API 문서를 찾았을 때만 그 문서를 `align` 폴더에 저장 | 사람이 직접 실행 | `scripts/scout/http.js`, `tests/scout.test.js` |

먹이지 않은 것은 읽지 않습니다. 화면 녹화, 키 입력 기록, 활동 시간 측정은 만들지 않습니다(`docs/ARCHITECTURE.md` 0절, `docs/PRIVACY.md`). 메일은 사용자가 고른 폴더의 메일 파일과, 사용자가 켠 자동 가져오기 항목만 읽습니다(`docs/ARCHITECTURE.md` 4절). 다른 프로그램의 암호화된 저장 파일을 풀거나 우회하는 코드는 없습니다.

**빨라지려고 미리 해 두는 일은 아무것도 보거나 보내지 않습니다.**

- 창 도움(지금 창 읽기 또는 화면 대신 하기)을 켠 사람에게만, 대화창을 열 때 PC 도우미 프로그램(PowerShell)을 미리 켜 두고 5분 쉬면 끕니다. 부탁을 받기 전에는 어떤 창도 읽거나 찍지 않습니다. 글자 인식 준비도 인식 프로그램을 불러 두는 것까지이고, 승인할 때 고른 창을 들어야 한 번 찍습니다. 확인하는 것은 매번 새로 켤 때와 똑같습니다(`app/main/computer/windowsAdapter.js`, `stay.ps1`).
- PowerShell은 모두 `app/main/powershell.js`를 거쳐 부르고, 그 실행에만 `RemoteSigned`를 적용합니다. 이 PC에 있는 파일은 되고, 인터넷에서 받은 표시가 남은 파일은 서명이 있어야 합니다. PC와 사용자의 실행 정책은 바꾸지 않습니다. 그룹 정책으로 정한 실행 정책은 언제나 이보다 앞섭니다. 막혀 있으면 다른 길로 돌아가지 않고, 까닭과 보안 담당에게 물을 말을 보여 줍니다(`tests/powershell.test.js`).
- 대화창을 열면 내 PC의 OpenCode에 작업 폴더 이름만 한 번 물어 준비시킵니다(127.0.0.1). AI는 부르지 않습니다(`app/main/opencode/server.js`, `tests/opencode-ready.test.js`).
- 곧 열 것 같은 창은 보이지 않게 미리 만들어 둡니다. 창이 하는 일은 직접 열 때와 같고, 소식을 읽은 것으로 치지 않습니다(`app/main/windows.js`).

### 2-1. 개인정보 방어선

목적은 **팀원 각자의 PC에 과제·업무 내용만 글자로 쌓이게** 하는 것입니다. 개인정보는 모으지 않습니다. 끄는 설정은 없습니다(`tests/rules.test.js`).

| 단계 | 하는 일 | 근거 |
|---|---|---|
| 1. 받을지 정하기 | 급여·인사·건강·가족·채용·노조 같은 사적인 자료는 받지 않음. 자동 가져오기는 제목만 보고 본문을 부르지도 않음. 사적인 일정은 "개인 일정" | `app/main/privacy/intake.js`, `app/main/sync/index.js` |
| 2. 빼기 | 이름, 연락처, 주소, 각종 번호, 비밀값을 종류 이름으로 바꿈. 보낸 사람은 소속만, 받는 사람·첨부 이름·파일 위치·원본은 버림 | `app/main/privacy/clean.js`, `rules.js`, `names.js`, `app/main/ingest/feed.js` |
| 3. 저장 직전의 문 | 자료·할 일·기억·대화·상태 값의 모든 쓰기가 같은 규칙을 다시 지남. 급여 명세서를 옮긴 글 같은 사적인 서류는 통째로 빠짐. `password`, `phone`, `birthDate`처럼 칸 이름만으로 뜻을 아는 값은 숫자여도 지움. 앞 단계를 잊은 코드가 있어도 여기서 걸림. 글이 아닌 자료는 오류 | `app/main/store/guard.js`, `app/main/store/db.js` |
| 4. AI로 나가는 문 | 이름·메일 주소·전화번호는 `[이름 1]` 같은 번호표로, 나머지는 종류로 바꿔 보냄. 창·클립보드·사내 서버에서 읽은 결과도 같음. 번호표의 원래 값은 메모리에만 있고 앱을 끄면 사라짐. 사적인 서류는 짧아도 보내지 않음. 남이 쓴 글을 읽은 뒤에는, 번호표를 되돌려 사내 서버에 묻는 조회도 승인 카드를 띄움 | `app/main/privacy/vault.js`, `app/main/agent/turn.js`, `app/main/llm/client.js`, `app/main/opencode/engine.js` |
| 5. 팀에 나가는 문 | 같은 규칙에 사내 주소와 `redactPatterns`를 더함. 사적인 내용은 올리지 못함. 과제 기록은 규칙이 강해지면 각자의 CE몽이 자기가 남긴 것을 새 규칙으로 다시 적고, 누구든 신고하면 바로 가려짐 | `app/main/team/redact.js`, `app/main/team/service.js`, `app/main/ledger/service.js`, `app/main/ledger/keep.js` |
| 6. 이미 쌓인 것 | 규칙 버전이 오르면 처음 켤 때 한 번 전부 다시 훑고, 새 백업을 만들고 확인한 뒤 고치기 전 글이 든 백업과 파일의 빈자리까지 지움. 다 못 지우면 다음에 켤 때 이어서 함 | `app/main/store/scrub.js`, `app/main/store/open.js` |
| 7. 스스로 점검 | 지어낸 개인정보를 넣어 저장 파일·AI로 가는 글·팀에 올릴 글에 남는지 봄. 하나라도 남으면 실패 | `app/main/privacy/check.js`, 설정 → 진단, `landing.cmd` |

확인 방법: `landing.cmd --only=pc`의 "개인정보 방어선", `tests/privacy.test.js`(모든 길로 넣고 DB 파일의 바이트까지 확인), `tests/privacy-rules.test.js`(지어낸 개인정보 문장과 업무 문장 묶음), `tests/privacy-bypass.test.js`(다른 회사 AI에게 뚫어 보라고 시켜 나온 길).

**남는 위험**

- 이름은 모양이 없어 완벽히 찾을 수 없습니다. 성과 직함 없이 적힌 드문 이름, 붙여 쓴 이름, 글자 인식이 틀린 이름은 놓칠 수 있습니다. 회사가 정한 번호 모양은 `redactPatterns`에 `"everywhere": true`로 넣으면 내 PC에 저장할 때도 가립니다.
- 시·구 없이 도로 이름과 번호만 적힌 주소("하늘로 77")는 "기준으로 77" 같은 업무 글과 구별되지 않아 가리지 않습니다. 층이나 호가 붙으면 가립니다.
- 업무 내용으로 사람을 짐작할 수 있는 경우("지난주 출장 간 담당자")까지 막지는 못합니다.
- 켜 있는 동안 메모리와 대화 화면에는 방금 한 말의 이름이 있습니다.
- 팀 이슈의 올린 사람 칸에는 설정에 적은 이름이, 과제 기록에는 별명이 들어갑니다. 실명을 쓰지 않으려면 설정의 이름과 별명을 호칭으로 바꿉니다. 별명이 있어도 팀 안에서는 누구 기록인지 짐작할 수 있습니다.
- 사용자가 직접 저장한 파일과 사내 서버의 원본은 앱의 규칙 밖입니다. 있던 문서를 고쳐 달라고 해서 만든 사본에도 원래 적혀 있던 이름과 번호가 그대로 있습니다. 사용자의 문서를 가려 버리면 쓸 수 없기 때문입니다.
- 번호표로 바꿔 보낸 메일 주소와 이름은, 사용자가 시킨 일을 그 PC에서 마칠 때(웹의 칸에 적기, 클립보드에 담기) 원래 값으로 되돌아갑니다. AI는 번호표만 봅니다. 사내 주소가 아닌 사이트에 적을 때는 늘 묻습니다.

### 2-2. 웹 로그인

회사 계정 로그인(OAuth)은 언제나 기본 브라우저로 합니다. 토큰도 API 키도 주지 않고 **브라우저 화면으로만 들어가는 시스템**(SAML, 포털)에만 앱 안의 로그인 창을 씁니다. 로그인 쿠키는 그 사람의 권한을 통째로 가지므로 아래처럼 좁혔습니다. 맞춤표의 [확인받은 것]에 보안 담당의 답이 있어야 팀 설정에 들어갑니다.

| 걱정 | 막는 방법 |
|---|---|
| 앱이 비밀번호를 볼 수 있지 않나 | 로그인 화면은 회사 서버의 화면 그대로이고, 앱은 그 창의 글자나 입력을 읽는 코드를 넣지 않습니다. 창에는 앱의 기능(preload)이 없습니다 |
| 가짜 로그인 화면 | 그 시스템과 연결에 적힌 로그인 서버(최대 8곳) 밖으로는 이동도 요청도 막습니다. 막은 주소는 알려 줍니다. 창 제목에 지금 주소가 늘 보입니다 |
| 쿠키가 남거나 새는 것 | 연결마다 저장하지 않는 세션을 따로 씁니다. 앱을 끄거나, 연결을 끄거나, 로그아웃하면 지웁니다. 파일에 쓰지 않고 다른 연결과 나누지 않습니다 |
| 로그인한 채로 무언가를 바꾸는 것 | 읽기 도구(GET, HEAD)만 적을 수 있습니다. 다른 것을 적으면 연결을 읽지 않습니다. 조회할 때는 로그인 서버로도 나가지 않습니다 |
| 저절로 로그인되는 것 | 로그인은 단추를 눌렀을 때만 시작하고 5분이 지나면 닫힙니다. 쓰다가 끊기면 보이지 않는 창으로 한 번만(12초) 다시 이어 봅니다. 회사 로그인이 살아 있을 때만 되고, 안 되면 다시 눌러 달라고 합니다 |
| 창이 다른 일을 하는 것 | 내려받기, 권한 요청(카메라, 위치 등), 새 창을 모두 막습니다 |

**남는 위험**: 쿠키는 브라우저와 같은 규칙을 따릅니다. 시스템이 회사 도메인 전체에 주는 쿠키는, 적어 둔 로그인 서버가 같은 도메인이면 그곳에도 갑니다(적지 않은 서버에는 가지 않습니다). `GET`인데도 상태를 바꾸는 시스템이 있을 수 있습니다. 넣을 주소를 그 시스템 담당자에게 확인받습니다. 시스템이 화면용 주소를 예고 없이 바꾸면 조회가 멈춥니다.

근거: `app/main/integrations/webSessions.js`, `app/main/integrations/webLogin.js`, `app/main/integrations/webConfig.js`, `tests/integrations-logins.test.js`

### 2-3. 웹 대신 보기

사용자가 말한 사이트에 CE몽이 대신 다녀오는 기능입니다. 처음에 켜져 있습니다. 회사의 어느 사이트든 열 수 있다는 것이 편한 점이자 걱정거리라, AI의 판단이 아니라 `app/main/web/rules.js`의 규칙이 막습니다.

| 걱정 | 막는 방법 |
|---|---|
| 평소 브라우저의 로그인과 기록을 보는 것 | CE몽만 쓰는 프로필 폴더(`%APPDATA%\CEmong\web`)로 따로 켭니다. 쓰던 창, 탭, 기록, 저장된 비밀번호에는 닿지 않습니다 |
| 다른 프로그램이 그 브라우저를 조종하는 것 | 조종하는 길이 포트가 아니라 프로세스끼리 이어진 관입니다 |
| AI나 페이지 속 글이 엉뚱한 사이트로 보내는 것 | 바로 여는 것은 사용자가 말한 주소, 그 사이트 안, 전에 가 본 곳뿐입니다. 나머지는 묻습니다. 가 본 곳이라도 주소에 긴 글을 실어 보내는 것은 묻습니다. 이 PC 안의 주소(127.0.0.1)는 직접 말한 것만 엽니다 |
| 저절로 보내거나 결재하는 것 | 보내기·결재·승인·삭제·결제와 파일 고르기는 누르지 않고 창을 꺼내 사람에게 넘깁니다. 저장·등록·신청·제출은 무엇을 적었는지 카드로 보여 준 뒤에만 누릅니다. 이름 없는 단추와 모르는 확인 상자도 넘깁니다 |
| 비밀번호를 아는 것 | AI는 로그인 화면의 아이디와 비밀번호 칸을 읽지도 적지도 못합니다. 사용자가 기억해 두라고 한 로그인은 앱이 직접, 정해 둔 주소에만 적습니다(2-5절) |
| 기억한 길이 새는 것 | 기억하는 것은 부탁한 말, 주소, 누른 순서이고 개인정보 문을 지나 이 PC에만 있습니다. 페이지의 내용은 적지 않습니다 |
| 예약한 일이 몰래 하는 것 | 사람이 없을 때는 새 주소를 열지 않습니다. 전에 해 본 길을 조회와 검색까지만 따라가고, 저장이나 신청 앞에서 멈춥니다 |

**남는 위험**: 전용 프로필에는 로그인 쿠키가 남습니다(앱을 꺼도). 평소 브라우저와 같은 수준의 보호를 받으며, 설정 → 내 데이터의 전체 삭제로 지웁니다. 쿠키를 남기지 않아야 하는 회사면 `locked.capabilities.web: false`로 끕니다. 이름과 다른 일을 하는 단추("다음"을 누르면 제출되는 화면)는 알아볼 수 없습니다. 회사가 브라우저의 원격 조종을 정책으로 막았다면 돌아가지 않고, 앱 안의 창으로 하거나 못 한다고 말합니다.

### 2-4. 서버에서 한 번 이어 모두에게 주는 연결

Flask판 서버에 열쇠 하나를 두고 모두가 씁니다. 담당자가 `systems.json`을 만들지 않으면 꺼져 있습니다.

- 적어 둔 주소, 도구, 값의 모양만 지나갑니다. 사용자의 PC는 시스템의 주소도 열쇠도 모릅니다. 다른 주소로 보내는 답은 따라가지 않습니다(`server-flask/cemong_store/relay.py`).
- 바꾸는 도구는 그 시스템에 `"write": true`를 적어야 나가고, 그래도 각자의 CE몽이 매번 묻습니다.
- 오간 내용은 저장하지 않고, 서버 기록에는 누가 어느 도구로 무엇을 바꿨는지(내용 없이)와 실패만 남습니다.

**남는 위험**: 그 열쇠로 볼 수 있는 것은 서버에 들어오는 사람 모두가 봅니다. 사람마다 권한이 다른 시스템을 여기에 이으면 그 권한이 사라집니다. 어느 시스템을 넣을지는 그 시스템의 담당자가 정하게 합니다(`docs/RELAY.md`).

### 2-5. 로그인 기억하기

웹에 대신 다녀올 때 쓸 아이디와 비밀번호를 사용자가 원하면 그 PC에만 잠가 둡니다. 쓰는 법과 한계는 `docs/LOGIN.md` 2절입니다.

| 걱정 | 막는 방법 |
|---|---|
| AI나 기록에 비밀번호가 새는 것 | 적는 곳은 대화창이 아니라 따로 뜨는 작은 창입니다. AI가 쓸 수 있는 도구는 그 창을 띄우는 것 하나뿐이고 답에도 값이 없습니다. 페이지가 비밀번호를 되비추면 AI에게 가기 전에 지웁니다. 로그, 백업, 내보내기, 기억한 길, 진단 보고서에 들어가지 않습니다 |
| 파일에서 새는 것 | 이 PC의 Windows 계정으로 잠급니다(DPAPI). 잠글 수 없으면 적지 않습니다. 내주는 길은 함수 하나이고, 기억할 때의 주소와 출처(origin)가 똑같을 때만 내줍니다 |
| 가짜 사이트에 적는 것 | 비밀번호 칸이 있는 그 창틀(frame)의 주소를 봅니다. 새 사내 주소에서 쓸 때는 사용자에게 먼저 묻습니다 |
| 회사 계정이 잠기는 것 | 한 번만 넣어 보고, 틀리면 다시 적어 줄 때까지 쓰지 않습니다. 같은 곳에 10분 동안 여섯 번 넘게 들어가야 하면 멈춥니다 |
| 사람이 해야 할 확인을 건너뛰는 것 | 인증번호, 그림 글자, 비밀번호 바꾸기, 중복 로그인 확인은 창을 꺼내 사람에게 넘깁니다 |

CE몽 전용 브라우저가 비밀번호 저장을 권하거나 양식을 기억하는 기능은 꺼 둡니다. 비밀번호가 남는 곳은 잠가 둔 파일 하나입니다.

**남는 위험**: 같은 Windows 계정으로 도는 다른 프로그램은 DPAPI로 잠근 것을 풀 수 있습니다. 브라우저의 비밀번호 저장과 같은 수준입니다. 사용자가 PIN을 걸면 그 안의 아이디와 비밀번호를 한 겹 더 잠급니다: PIN을 scrypt(한 번에 메모리 128MB)로 늘린 열쇠가 X25519 비밀 열쇠를 잠그고, 값마다 AES-256-GCM으로 잠급니다. PIN은 저장하지 않고, 푼 열쇠는 앱을 끌 때까지 메모리에만 있습니다. 그래도 키 입력을 훔쳐보거나 켜져 있는 앱의 메모리를 읽는 프로그램은 막지 못하고, 짧은 숫자 PIN은 오래 맞혀 보면 풀릴 수 있습니다. 회사 방침이 금지하면 `locked.web.logins: false`로 끕니다. 이미 기억한 것도 지워집니다.

근거: `app/main/logins/store.js`, `app/main/logins/pin.js`, `app/main/logins/desk.js`, `app/main/web/signin.js`, `tests/logins.test.js`, `tests/login-browser.test.js`

### 2-6. 켤 때 회사 계정으로 들어가기

저장 서버의 로그인을 `sso`로 정한 팀만 씁니다(`docs/LOGIN.md` 1절).

- 회사 로그인은 기본 브라우저와 우리 서버 사이에서 일어나고 비밀번호는 CE몽을 거치지 않습니다. 돌아온 한 번짜리 값은 로그인을 시작한 그 앱만 출입증으로 바꿀 수 있습니다(PKCE와 같은 방식, 2분).
- 허용한 사람인지는 서버가 부를 때마다 봅니다. 명단에서 빼면 바로 막히고, 다시 넣어도 예전 출입증은 통하지 않습니다.
- 출입증에는 아이디와 기한만 있고 서버의 열쇠로 서명합니다. PC에는 DPAPI로 잠가 둡니다. 기한은 0~90일로 정합니다.
- 직급은 관리자가 명단을 부를 때만 서버가 내주고, 화면에서도 "직급 보기"를 누를 때만 보입니다. 창을 닫거나 탭을 옮기면 다시 숨깁니다.
- 들어오지 않는 사람의 정보는 오래 두지 않습니다. 거절한 사람은 90일, 답을 받지 못한 요청은 30일이 지나면 지웁니다. 답한 요청의 한마디는 바로 지우고, 한마디에 적힌 메일과 전화번호는 앱과 서버에서 각각 뺍니다.
- 명단의 날짜별 사본은 30일까지만 두고, 전체 백업에는 직급과 부서를 담지 않습니다. 명단과 키, 백업은 서버 계정만 읽을 수 있게 적습니다(`docs/FLASK.md` 6-1절).

**남는 위험**: 로그인이 맞는지 확인하는 코드(`site_login.py`)는 회사가 채웁니다. 서명 확인을 빼먹으면 남의 이름으로 들어올 수 있습니다. 앱의 들어가기 창은 안내이고, 막는 힘은 서버에 있습니다. 서버가 멈춰도 얼마 전에 들어온 PC에서는 14일까지 내 PC의 기능을 쓸 수 있습니다.

근거: `server-flask/cemong_store/entry.py`, `app/main/integrations/ssoLogin.js`, `app/main/entry/index.js`, `tests/entry.test.js`

## 3. 신뢰 경계와 위협별 대응 표

경계는 (1) 렌더러 ↔ 메인, (2) AI(OpenCode·사내 연결) ↔ 로컬 도구·개인 데이터, (3) 내 PC ↔ 사내망, (4) 개인 ↔ 팀 공유 폴더입니다.

| 위협 | 막는 방법 | 남는 위험 | 근거·시험 |
|---|---|---|---|
| 남이 보낸 메일·문서 속 지시문(프롬프트 주입) | 메일·창·팀 글을 읽은 요청은 오염(tainted)으로 표시되고, 기억·완료 같은 조용한 변경 도구도 승인을 받습니다 | 읽기 결과는 승인 없이 AI에 전달되므로 답변 내용은 영향을 받을 수 있습니다 | `app/main/agent/turn.js`, `app/main/agent/gate.js`, `tests/approval.test.js` |
| 사람이 보지 않는 때의 AI 대화(비서 기능) | 도구가 읽기(read)로만 제한되고, 규칙과 카드는 할 일·기억·파일을 바꾸는 함수가 오류를 냅니다. 바꾸는 일은 사람이 누른 버튼에서만 됩니다. 하루 상한(`features.aiPerDay`)이 있고 사람의 대화가 먼저입니다 | 남이 쓴 글에 영향을 받은 요약이 소식으로 보일 수 있습니다 | `app/main/features/host.js`, `app/main/agent/turn.js`, `tests/features.test.js` |
| AI가 멋대로 파일·명령 실행 | write·external·control 도구는 매번 승인(사용자가 "물어보는 정도"를 낮추면 4-1절의 범위에서 생략, 맡은 창 안의 `screen_do`는 맡길 때 한 번, 맡은 폴더의 파일 고치기는 사용자가 "묻지 않고 고치기"를 고른 동안 생략). 명령 실행(`folder_run`)은 "알아서 하기"에서만, 그것도 ⚠가 붙지 않은 명령만 생략. OpenCode 기본 도구(명령 실행·파일 수정·웹 접속)는 전부 거부로 끄고 CE몽 도구만 허용. 말 한 번의 도구 호출은 16회까지, 폴더를 맡은 동안은 60회까지(OpenCode 방식). `landing.cmd`가 이 PC의 실제 OpenCode에 명령 실행·파일 쓰기를 시켜 보고 막히는지 확인합니다 | 사용자가 승인 카드를 잘못 누르면 실행됩니다. 승인한 명령은 맡은 폴더 밖도 건드릴 수 있습니다 | `app/main/agent/gate.js`, `app/main/opencode/settings.js`, `app/main/opencode/engine.js`, `scripts/landing/conformance.js`, `tests/approval.test.js` |
| 맡은 폴더 밖으로 나가기 | 모든 경로를 진짜 위치로 푼 뒤 폴더 안인지 봅니다. `..`, 바로가기, 이어진 폴더, 장치 이름, 숨은 흐름(`파일:이름`)을 거절합니다. 드라이브 전체, 관리용 주소(`\\PC\C$`), Windows·프로그램·앱 자료·열쇠 폴더와 그것을 품은 폴더는 맡지 않습니다 | 승인한 명령에는 이 경계가 없습니다. 밖을 건드리는 것 같으면 카드에 ⚠만 붙습니다. 같은 PC에서 도는 다른 프로그램이 확인과 쓰기 사이의 짧은 순간에 폴더를 바꿔치기하는 것까지는 막지 못합니다 | `app/main/folder/place.js`, `tests/folder.test.js` |
| 폴더 속 글의 숨은 지시(남이 준 코드, `AGENTS.md`) | 파일과 명령 결과는 남이 쓴 자료로 싸서 주고 그 요청을 오염으로 표시합니다. 저절로 실행되거나 AI가 지시로 읽는 파일은 "묻지 않고 고치기" 중에도 매번 묻습니다. 남의 지시를 따라간 적이 있는 모델은 자료를 읽은 뒤 묻지 않고 고치지 못합니다. 폴더 안의 OpenCode 설정은 켜지 않습니다 | 묻지 않고 고친 코드를 사용자가 승인한 명령이 돌릴 수 있습니다. 그런 파일의 이름을 명령 카드 맨 위에 적고, 한 번 알린 뒤에도 명령에 그 이름이 나오면 다시 적습니다 | `app/main/agent/tools/folder.js`, `app/main/folder/guide.js`, `tests/folder-tools.test.js` |
| 명령 카드가 실제와 다르게 보임 | 명령을 글자 그대로 보이고, 눈에 안 보이는 글자·글 방향을 바꾸는 글자·긴 빈칸이 든 명령과 알아볼 수 없게 감싼 명령은 거절합니다. 고치는 파일에 눈에 안 보이는 글자가 새로 들어가면 카드에 알립니다. 승인한 글과 똑같은 것만 돌리고, 관리자 권한으로 올리지 않으며, CE몽의 열쇠와 도구 서버 암호는 물려주지 않습니다 | 명령이 부르는 스크립트의 속은 카드에 보이지 않습니다. 명령이 따로 띄워 둔 프로그램은 명령이 끝난 뒤에도 돌 수 있습니다. 거절 목록은 실수를 줄이는 그물이고, 막는 것은 사람의 승인입니다 | `app/main/folder/run.js`, `tests/folder-run.test.js` |
| 승인한 것과 다른 것이 실행됨 | 카드에 보인 인자를 얼려(freeze) 그대로 실행하고, 미리보기가 묶은 대상(창 번호·실제 경로·연결 지문)이 실행 순간과 다르면 멈춥니다 | 읽기(read) 도구는 이 묶음 검사 대상이 아닙니다 | `app/main/agent/gate.js`, `app/main/integrations/index.js`, `app/main/computer/index.js`, `tests/approval.test.js` |
| 다른 웹 페이지·프로그램이 로컬 도구 서버 호출 | 서버는 127.0.0.1에만 열리고, 앱 실행 때마다 새로 만든 암호표(Bearer, 상수시간 비교)를 가진 상대만 통과. Origin 헤더가 있거나 Host가 다르면 403, 암호가 다르면 401 | 같은 PC에서 같은 계정으로 도는 악성 프로그램은 이 길을 쓰지 않고 개인 데이터 파일을 직접 읽을 수 있습니다(앱이 막을 수 있는 범위가 아닙니다) | `app/main/opencode/mcpServer.js`, `app/main/opencode/server.js`, `specs/network.json` |
| 비밀값 유출(로그·AI·설정 파일) | 키·비밀·토큰은 Windows 계정 암호화(DPAPI)로 저장하고 평문 저장을 거부하며 주소(origin)에 묶어 둡니다. 로그에는 대화·자료·프롬프트·도구 인자를 남기지 않고 비밀 키 모양·URL 쿼리·사용자 경로를 가립니다. AI로 가는 글에서는 개인 열쇠 묶음, 주소 속 비밀번호, 이름표가 붙은 열쇠와 흔한 토큰 모양을 가립니다. 연결 파일에는 `{secret}` 표기만 쓰고 실제 값은 암호화 저장소에 둡니다 | 모양이 흔치 않은 키를 이름표 없이 적으면 알아보지 못할 수 있습니다 | `app/main/secrets.js`, `app/main/log.js`, `app/main/integrations/schema.js`, `app/main/integrations/format.js`, `app/main/privacy/rules.js`, `tests/log-mask.test.js`, `tests/privacy-rules.test.js` |
| 허용하지 않은 외부 AI 사용 | OpenCode는 정책 `opencode.allowedProviders`에 없는 제공자면 시작하지 않습니다. 정책 파일이 깨지면 AI를 끄는 안전 실패(fail-closed)로 동작합니다. 직접 API는 설정 주소와 출처(origin)가 같은 요청만 나갑니다 | 사내 OpenCode 계정으로 쓸 수 있는 제공자가 많으면 목록을 정책으로 미리 좁혀야 합니다 | `app/main/opencode/settings.js`, `app/main/main.js`, `app/main/netGuard.js`, `specs/policy.schema.json` |
| 가짜 연결 주소·리다이렉트 | 나가는 요청은 redirect를 따라가지 않고(에러) 일반 연결에는 자격 증명을 붙이지 않습니다. Windows 자동 로그인은 서버 주소(포트까지)마다 따로 만든 비저장 세션에서, 켜지고 정책을 통과한 정확한 호스트 이름에만 허용하며(와일드카드 금지) 쿠키가 다른 서버로 가거나 다음 실행에 남지 않습니다. 연결·로그인 주소는 정책 `connections.allowedHosts`와 대조하고, 인증 서버가 연결과 다른 주소면 주소를 보여 동의를 받습니다. 토큰·Windows 인증 주소는 https만 허용합니다(내 PC 제외). `id_token`/`access_token`의 이름·메일은 읽거나 저장하지 않습니다 | 사내 DNS·프록시가 가로채는 경우는 앱이 확인하지 못합니다(https 인증서에 의존) | `app/main/netGuard.js`, `app/main/integrations/httpApi.js`, `app/main/integrations/oauth.js`, `app/main/integrations/windowsAuth.js`, `app/main/integrations/windowsSessions.js`, `app/main/integrations/format.js`, `app/main/integrations/login.js`, `app/main/integrations/oauthConfig.js`, `tests/integrations-oauth.test.js`, `tests/login-corp.test.js` |
| 팀 폴더나 서버의 조작된 글 | 이슈·지식은 정해진 필드만 읽고 깨진 파일은 건너뛰고 개수만 표시합니다. 팀 글을 읽은 요청은 오염 표시가 붙고, 공유 직전에 정규화와 가림을 다시 합니다 | 팀 폴더에 쓸 수 있는 사람은 가짜 이슈·지식을 올릴 수 있습니다. 폴더 권한 통제가 필요합니다. 사내 서버에 두면 로그인한 사람이 자기 이름으로만 올립니다 | `app/main/team/schema.js`, `app/main/team/store.js`, `app/main/team/redact.js`, `app/main/agent/turn.js`, `tests/team-schema.test.js` |
| 팀 보관함 기록의 조작 | 쓴 사람이 아니면 글을 바꾸는 줄을 읽을 때 무시합니다. 줄마다 앞줄과 이어지는 SHA-256 표시가 있어 앱 밖에서 고치거나 뺀 줄을 건너뛰고 `ledger.cmd verify`가 알려 줍니다 | 전자서명이 아닙니다. 공유 폴더에 쓸 수 있는 사람이 형식을 알고 파일을 통째로 다시 만들면 알아챌 수 없습니다. 사람별 폴더 권한이나 로그인한 사람을 확인하는 사내 서버가 필요합니다 | `app/main/ledger/log.js`, `app/main/ledger/fold.js`, `tests/ledger.test.js` |
| 배포본 변조 | 설치·업데이트·되돌리기가 `manifest.json`의 파일별 SHA-256으로 빠짐·덜 복사·변조를 검사합니다. 검사를 통과한 복사본으로만 교체하고 실패하면 기존 버전을 남깁니다 | 팀이 직접 고치는 `policy.json`·`connections.json`은 무결성 검사에서 제외됩니다. 배포 폴더 쓰기 권한 통제가 필요합니다. 코드 서명은 선택입니다 | `app/main/install.js`, `docs/DEPLOY.md` 2절, `tests/install-safety.test.js` |
| 자동 업데이트로 나쁜 프로그램을 나눠 주기 | 배포 담당이 자기 PC의 비밀 열쇠(Ed25519)로 서명한 안내문만 따릅니다. 안내문이 파일 목록의 지문을, 목록이 `policy.json`과 `connections.json`을 포함한 모든 파일의 지문을 묶으므로 하나라도 바뀌면 받지 않습니다. 맞는 공개 열쇠는 이미 깔린 `policy.json`의 `locked`에 적힌 것만 믿고, 사용자 설정에 적은 것은 무시합니다. 안내문의 차례 번호가 전보다 작으면 따르지 않아 옛 버전을 다시 내미는 것도 막습니다. 비밀 열쇠는 담당자의 암호로 잠겨 있고(scrypt, AES-256-GCM), 암호는 사람이 창에 직접 쳐야 합니다. 받은 양이 약속한 크기를 넘으면 바로 멈춥니다 | 비밀 열쇠 파일과 암호가 함께 새고 보낼 곳에 쓸 수도 있으면 모두의 PC에서 도는 것을 보낼 수 있습니다. 담당자를 정하고 `releases` 폴더의 쓰기 권한을 좁혀야 합니다. 처음 손으로 설치하는 배포본은 서명이 아니라 폴더 권한과 지문으로 지킵니다 | `app/main/update/envelope.js`, `app/main/update/fetch.js`, `scripts/release/key.js`, `docs/UPDATE.md` 6절, `tests/update.test.js`, `tests/update-release.test.js` |
| 화면 코드의 스크립트 삽입 | 창은 contextIsolation·sandbox를 켜고 nodeIntegration을 끄며 페이지 이동·새 창·웹뷰를 차단합니다. 렌더러 세션은 로컬 주소만 허용하고 권한 요청을 전부 거절합니다. 모든 화면 HTML에 `default-src 'none'` CSP가 있고 인라인 스크립트·innerHTML·eval을 금지합니다. AI 답과 자료는 글자로만 그립니다 | 화면 코드를 고치면서 이 규칙을 어길 수 있습니다. 어기면 `test.cmd`가 실패하므로 시험을 통과한 것만 배포해야 합니다 | `app/main/windows.js`, `app/main/main.js`, `tests/rules.test.js` |

## 4. 권한 표 (도구 위험 분류)

도구는 `app/main/agent/registry.js`의 여섯 분류로 나뉩니다. 기본 묶음 기준 45개(공통 43 + ce 묶음 2, `specs/tools.json`)이고, 사내 연결에서 동적으로 최대 40개가 더 등록됩니다(`specs/tools.json` dynamic).

| 분류 | 승인 시점 | 개수 | 예 |
|---|---|---|---|
| read | 없음 | 22 | 먹은 자료 찾기, 할 일 보기, 팀 이슈와 과제 보기, 맡은 폴더의 파일 읽기, 전에 가 본 길로 사이트에서 다시 읽어 오기 |
| personal | 없음. 남이 쓴 글을 읽은 뒤에는 확인 | 7 | 할 일 추가, 기억 저장, 동료에게 말하지 않을 것 정하기, 폴더 고르는 창 띄우기 |
| sensitive | 매번 또는 "이번 대화 동안"(매번 강제 도구도 있음) | 5 | 클립보드 읽기, 지금 창 글자, 화면 글자 인식, 파일 읽기 |
| write | 항상 매번. 맡은 폴더의 고치기는 아래 설명 | 5 | 파일 저장, 초안 복사, 맡은 폴더의 파일 고치기·만들기·옮기기 |
| external | 항상 매번 | 7 | 팀 지식 공유, 팀 이슈 공유, 과제 만들기·남기기·고치기, 업무 시스템에 올리기, 동료에게 묻기, 동료에게 답해도 되는 것 열기 |
| control | 항상 매번(사용자가 "바로 하기"를 켠 창 맡기는 아래 설명, 웹 대신 보기는 2-3절) | 6 | 화면 대신 하기(클릭·입력·앱 열기), 맡은 폴더에서 명령 돌리기, 웹 대신 보기 |

동적 도구(사내 연결)는 연결 파일에 적은 위험 분류를 따릅니다. read는 남이 쓴 글을 읽은 뒤에 다른 곳에서 온 값을 넘길 때만 확인(`app/main/agent/known.js`, `tests/known.test.js`), write·external은 매번 승인이고, 분류 안 된 MCP 도구는 무조건 external, API 도구는 read를 명시해야 읽기입니다. `off`는 도구를 숨깁니다(`specs/tools.json` dynamic, `app/main/integrations/index.js`).

승인 장치의 작동 원칙(`app/main/agent/gate.js`):

- 승인 카드에 실제 실행될 인자를 그대로 보여 줍니다. 카드에 보인 인자는 얼려서(freeze) 실행에 쓰입니다.
- 10분 동안 답이 없으면 안 하는 쪽으로 닫고, 대화를 멈추면 승인도 취소됩니다.
- 예약처럼 볼 사람이 없는 대화에서는 승인 카드를 띄우지 않고 그 자리에서 거절합니다.
- "이번 대화 동안" 허용은 sensitive 분류에서만 가능하고, 화면이 잘못 보내는 값으로는 위험한 일을 통째로 허용할 수 없습니다.
- 도구는 기능(capabilities) 단위로 끌 수 있고, 클립보드·창·파일·PC 조작은 기본 꺼짐입니다(`specs/policy.schema.json`).
- **고른 글**은 창 읽기 기능을 켜지 않아도 쓸 수 있습니다. 사용자가 누르거나 말한 때에만 움직이고, 예약한 일이나 자료 속 문장으로는 움직이지 않습니다. 읽은 글은 남이 쓴 글로 다룹니다. AI가 스스로 부를 수 있는 도구가 아닙니다. 정책에서 `capabilities.window`나 `capabilities.clipboard`를 꺼짐으로 잠그면 이 기능도 함께 막힙니다. `capabilities.clipboard`를 잠그면 빠른 창의 복사한 글 단추도 막힙니다(`app/main/computer/selection.js`, `app/main/ipc.js`).
- PC 조작은 `off`가 기본이며 안내-only·앱 열기까지·직접 조작의 단계 모드가 있고, 입력 직전에 승인한 창인지 다시 확인합니다(`app/main/computer/index.js`, `app/main/computer/modes.js`).
- 창을 맡은 동안에도 마지막 단추(보내기·결재·승인·제출·등록·삭제·결제·공유 등), 이름 없는 단추, 비밀번호·인증번호 칸, 정해 두지 않은 키, 바깥으로 연결하는 수식, 브라우저가 따로 띄운 창은 코드가 막습니다. AI의 판단에 기대지 않습니다(`app/main/computer/guard.js`). 맡은 창의 글에 숨은 지시가 있어도 할 수 있는 일은 그 창 안의 되돌릴 수 있는 조작까지입니다. Esc, 멈추기 단추, 화면 잠금, 5분, 사이트 이동, 설정 낮추기면 바로 끝납니다. 이미 그 프로그램에 전달된 한 단계까지는 되돌리지 못합니다. 한 동작마다 승인만 허락하려면 정책에 `locked.computer.tasks: false`를 적습니다.
- **"바로 하기"**(`computer.direct`)는 기본 꺼짐이고 각자 켭니다. 켜면 사용자가 채팅으로 시킨 일은 카드 없이 시작합니다. 줄어드는 것은 시작할 때의 카드뿐이고, 바로 위의 막는 것들은 그대로입니다. 예약한 일과 다른 사람의 말로 시작한 일은 바로 하지 못합니다. 남이 쓴 글(메일, 웹 화면)을 읽은 뒤에는, 사용자가 그 창에 무엇을 해 달라고 말했거나 읽기 전에 정해 둔 창이 아니면 카드로 묻습니다. 창 이름이 말에 나오기만 한 것은 허락으로 보지 않습니다. 맡은 창에서 누른 것이 같은 프로그램의 새 창을 열면 그 창까지 따라가지만, 다른 프로그램이나 다른 사이트면 따라가지 않습니다. 메일에 "다른 창에 이렇게 적어라"라고 숨겨 두어도 저절로 옮겨 가지 않게 하려는 것입니다(`app/main/computer/direct.js`, `tests/screen-direct.test.js`). 팀 전체에서 막으려면 맞춤표의 "바로 하기"를 `아니오`로 하거나 정책에 `locked.computer.direct: false`를 적습니다. 그 창의 내용을 묻기만 한 말("뭐라고 적혀 있어?")은 보기만 허락한 것으로 다루어, 그 창에 적거나 누르지 못합니다. 창의 글을 읽을 때 로그인한 사람의 이름이 적힌 단추는 뺍니다.
- **외운 일**은 사용자가 이름을 붙여 달라고 할 때만 저장합니다. 저장하는 것은 창 제목, 칸과 단추의 이름, 사용자가 직접 말한 값이고 모두 이 PC의 개인 저장소에 있습니다. 저장 직전에 개인정보 문을 한 번 더 지나며, 가려진 곳이 있으면 외우지 않습니다. 화면에서 옮겨 적은 값과 다른 날의 날짜는 할 때마다 묻습니다. 그 값은 물어보는 카드에 "지난번" 단추로 보이려고 이 PC에만 남기며, 사람이 누르지 않으면 적지 않습니다. 다시 할 때는 창 제목과 칸 이름이 똑같을 때만 하고, 하던 중에 다른 창이 열리면 원래 창을 다시 찾습니다. 누르지 않는 단추와 맡지 않는 창은 다시 할 때도 똑같이 막습니다. 사용자가 이름을 불러 시킨 것이므로 그 순서에 나온 창은 카드 없이 하지만, "물어보고 하기"이면 카드가 나옵니다. 팀에 나누는 글(`site/learned.json`)에는 지난번 값이 들어가지 않습니다(`app/main/computer/learned.js`, `app/main/computer/replay.js`, `tests/screen-learned.test.js`).
- **"이 폴더에서는 묻지 않고 고치기"** 는 처음에 꺼져 있고, 파일 고치기 카드에서 사용자가 누를 때만 켜집니다. 화면의 다른 자리나 AI의 말로는 켤 수 없습니다. 그 폴더의 보통 글 파일을 고치고 만드는 것만 카드 없이 하고, 30분 안에는 되돌릴 수 있습니다. 명령, 옮기기, 버리기, 저절로 실행되거나 AI가 지시로 읽는 파일은 그대로 매번 묻습니다. 화면이 잠기거나, 한 시간 동안 쓰지 않거나, 폴더를 바꾸거나, 앱을 끄면 풀립니다. 팀 전체에서 막으려면 `locked.folder.trust: false`를 적습니다(`app/main/folder/index.js`, `tests/folder-tools.test.js`).

### 4-1. 물어보는 정도

사용자가 고릅니다. 처음 값은 "바꾸는 일마다 묻기"입니다. 회사는 맞춤표의 "물어보는 정도"(정책 `locked.approval.mode`)로 고정할 수 있습니다. 정하는 곳은 `app/main/agent/approve.js` 한 곳이고, AI의 판단이 아니라 도구의 분류와 읽은 글의 출처로 정합니다.

| 고른 것 | 카드 없이 하는 것 | 묻는 것 |
|---|---|---|
| 바꾸는 일마다 묻기(`ask`) | 없음(0.23.0까지와 같음) | 위 표대로 |
| 중요한 것만 묻기(`smart`) | 이 PC 안에서 끝나고 되돌릴 수 있는 일: 파일 저장과 고치기, 할 일, 복사한 글 읽기 | 밖으로 나가는 일, 명령, 화면 맡기 |
| 알아서 하기(`auto`) | 위의 것과, 사용자가 시킨 그 밖의 일 | 아래의 늘 묻는 것 |

**어느 것을 골라도 늘 묻는 것**

- 버리기(휴지통), ⚠가 붙은 명령, 저절로 실행되는 파일이나 AI가 지시로 읽는 파일 고치기
- 꺼 둔 기능 켜기, 권한을 넓히는 설정, 기록이 지워지는 설정
- 동료에게 보여도 되는지 정하기
- 회사 밖 사이트에 적기, 페이지가 되묻는 확인
- 보안 문서를 읽고 새 파일로 저장하기
- **남이 쓴 글을 읽은 뒤에, 읽은 곳이 아닌 데서 하는 일.** 메일을 읽고 팀에 올리거나, 웹 페이지를 읽고 명령을 돌리는 일이 여기에 듭니다. 읽은 그 사이트에 이어서 등록하는 것처럼 같은 자리의 일은 이어서 합니다
- 예약한 일과 남의 말로 시작한 일. 볼 사람이 없으면 하지 않습니다

보내기·결재·삭제·결제 단추는 어느 것을 골라도 사람이 누릅니다. 묻지 않고 한 일은 대화에 "(묻지 않고 함)"이라고 남고, 되돌릴 수 있는 것은 "방금 거 취소해 줘"로 되돌립니다.

**남는 위험**: "알아서 하기"는 AI가 잘못 알아들은 일도 한 번은 합니다. 사내 연결로 밖에 올린 것은 저절로 되돌려지지 않습니다. 처음 쓰는 사람에게는 처음 값을 권합니다.

근거: `app/main/agent/approve.js`, `app/main/agent/gate.js`, `tests/approve-mode.test.js`, `tests/settings-talk.test.js`

## 5. 저장과 삭제

개인 데이터는 `<APPDATA>\CEmong` 아래에 있습니다(`specs/storage.json`). "내 데이터 전부 지우기"의 범위는 다음과 같습니다.

| 항목 | 내용 | 삭제 |
|---|---|---|
| `cemong.db` | 대화, 먹인 자료, 기억, 할 일, 상태 값(표 7개) | 행을 비움 |
| `cemong.db`의 지난 대화 | "새 대화"를 누를 때 남긴 앞 대화. 최근 200개까지이고 넘치면 오래된 것부터 지움. 답 아래의 "펼쳐 보기" 목록도 개인정보를 가린 채 함께 있음. AI에게 다시 보내지 않고, 사람이 그 대화를 열어 이어 말할 때만 이어짐. `chat.keepPast`를 `false`로 잠그면(맞춤표의 "지난 대화"를 `안 남김`) 남기지 않음 | 하나씩, 모두, 전체 삭제 때 함께 |
| `ledger/` | 팀 보관함의 내 PC 사본, 아직 못 보낸 내 기록 | 지움 |
| `team-copy/` | 팀 폴더나 사내 서버에서 읽은 이슈·지식의 사본(다음에 켰을 때 바뀐 것만 읽는 데 씀) | 지움(팀 저장소 설정을 비워도 지움) |
| `web/` | 웹 대신 보기의 전용 브라우저 프로필. 로그인 쿠키만 이어 쓰고, 본 페이지의 캐시, 방문 기록, 양식 기록은 켤 때와 닫을 때마다 지움 | 지움 |
| `logins.bin` | 기억해 둔 로그인(잠금) | 지움 |
| `trace.jsonl` | 느린 일을 찾으려고 적는 걸린 시간. 글은 없음 | 지움 |
| `doctor-report.txt` | 진단 보고서. 파일 위치는 마지막 이름만 | 지움 |
| `cemong.db.checked` | 잘 닫은 저장소의 크기와 시각(다음에 빨리 켜는 데 씀) | 남김(글 없음) |
| `key.bin` | 직접 연결 AI의 암호화된 키 | 지움 |
| `key.bin.connections`(.tmp·.broken 포함) | 연결·로그인 비밀값 | 지움 |
| `logs/` | 가림 처리된 날짜별 진단 로그 | 지움 |
| `backups/`, 깨진 DB 사본, 복원 임시 파일 | SQLite 백업·조사용 복사본 | 지움 |
| `settings.json.bak`, `settings.json.broken-*` | 설정 사본 | 지움 |
| `engine-state.json` | OpenCode 세션 ID 목록 | OpenCode 기록에서도 세션 삭제 시도(보장하지 않음) |
| `settings.json` | 사용자 설정, 개인 연결 동의, 이미 본 안내의 이름(`guide.seen`. 본 때와 횟수는 적지 않음) | 남김. 적어 둔 내 이름은 비움 |
| `connections.json`(개인) | 개인 REST·MCP 연결 정의 | 남김 |
| `settings.json.tmp` 등 | 설정 교체용 임시 파일 | 남김 |
| `cemong.db-wal`, `cemong.db-shm` | SQLite 변경 기록·공유 메모리 | 남김 |
| `opencode/` | OpenCode 실행 작업 폴더 | 남김 |
| Electron 프로필 캐시 | 실행 캐시 | 남김 |

다른 프로그램이 쓰고 있어 지우지 못한 것이 있으면 무엇이 남았는지 화면에 알립니다.

암호화와 보관:

- 키·비밀·토큰은 Windows 계정 암호화(DPAPI, safeStorage)로 저장합니다. 파일을 복사해 가도 다른 PC·다른 계정에서는 풀리지 않고, 암호화를 못 쓰는 PC에서는 저장 자체를 거부합니다(`app/main/secrets.js`).
- `cemong.db`는 별도 암호화 없이 Windows 계정 폴더 권한으로 보호됩니다(`docs/PRIVACY.md`). 개인정보는 2-1절의 단계에서 빠진 뒤 저장되고, 지운 자리는 0으로 덮습니다. 디스크 암호화가 전제이고, 켜져 있는지 진단에서 확인합니다.
- 로그는 대화·자료 본문·프롬프트·도구 인자·비밀값을 남기지 않고 7일 뒤 자동 삭제합니다(`app/main/log.js`).

전체 삭제로도 지워지지 않는 것(`specs/storage.json` shared·other): 팀 공유 폴더 전부(`team.json`, `issues/`, `knowledge/`, `ledger/`, `releases/`)와 사내 서버에 둔 과제 기록·이슈·팀 지식, 배포 폴더와 `.prev` 이전 버전, 사용자가 내보내거나 도구로 저장한 파일, 연습·진단 임시 프로필, 사용자의 OpenCode 설정과 로그인 저장소. 팀에 올린 이슈·지식은 팀 화면의 공유 취소로 내려야 합니다(`app/main/team/store.js`). 동료 우편함에 둔 내 명함과 맡겨 둔 자료는 전체 삭제 때 거두되, 팀 폴더에 이어지지 않으면 남습니다(`app/main/peers/setup.js`). 과제 기록은 전체 삭제 **전에** 설정 → 내 데이터의 "내가 남긴 기록 모두 거두기"로 거둡니다.

## 6. 회사가 잠글 수 있는 설정

`policy.json`의 `locked`에 넣으면 사용자가 바꾸지 못합니다(`specs/policy.schema.json`). 작성 예시는 `policy.example.json`을 봅니다.

| 항목 | 권장값 | 이유 |
|---|---|---|
| `opencode.allowedProviders` | `["사내-제공자-ID"]` | 허용된 AI 제공자만 시작(`app/main/opencode/settings.js`) |
| `engine.kind` | `"opencode"` (사내 LLM API를 쓰기로 한 팀은 `"api"`) | AI를 부르는 길을 하나로 고정(`specs/policy.schema.json`) |
| `llm.baseUrl` | `https://llm.example.internal/v1` | 설정 화면에서 AI 주소를 바꾸지 못하게(`app/main/netGuard.js`). 연결 파일의 `for: "llm"`을 쓰면 `connections.allowedHosts`가 이 일을 합니다 |
| `computer.mode` | `"off"` | PC 조작 잠금(`app/main/computer/index.js`) |
| `computer.urlHosts` | `["portal.example.internal"]` | 화면 대신 하기와 웹 대신 보기가 열 사이트 한정(`app/main/computer/modes.js`, `app/main/computer/guard.js`, `app/main/web/rules.js`) |
| `capabilities.web` | `false`(쓰지 않을 팀) | 웹 대신 보기를 없앰(`app/main/web/rules.js`, 2-3절) |
| `web.logins` | `false`(비밀번호 저장을 금지하는 팀) | 로그인을 기억하지 않고, 이미 기억한 것도 지움(2-5절) |
| `approval.mode` | `"ask"`나 `"smart"` | "알아서 하기"를 고를 수 없게. 말로도 못 바꿈(4-1절) |
| `web.remember` | `false`(길을 남기지 않을 팀) | 가 본 길을 기억하지 않음(`docs/WEB.md`) |
| `computer.apps` | `["excel", "chrome"]` | 맡을 수 있는 프로그램 한정(`app/main/computer/guard.js`) |
| `computer.tasks` | `false` | 창 맡기를 끄고 한 동작마다 승인(`app/main/computer/task.js`) |
| `capabilities.clipboard` `window` `files` `computer` | `false` | 민감 도구를 사용자가 못 켜게(`specs/policy.schema.json`) |
| `capabilities.peers` | `false`(쓰지 않을 팀) | 동료의 CE몽과 묻고 답하기를 켤 수 없게(`app/main/peers/setup.js`) |
| `capabilities.folder` | `false`(쓰지 않을 팀) | 폴더 맡기기를 없앰(`app/main/folder/index.js`) |
| `documents.sealed` | `"off"`(문서 보안이 걸린 파일을 읽지 않을 팀), `"mine"`(읽되 팀으로는 못 나가게) | `team`이면 고른 것은 과제 기록과 동료에게도 나갈 수 있음(`app/main/ingest/sealed.js`) |
| `folder.scope` | `"pick"`(그때그때 고르기)이나 `"list"`(정해 둔 폴더만) | 더 넓은 범위를 고를 수 없게. 말로도 못 바꿈(`app/main/folder/reach.js`) |
| `capabilities.papers` | `false`(쓰지 않을 팀) | 문서 만들고 고치기를 없앰(`docs/PAPERS.md`) |
| `folder.run` | `false`(명령은 막을 팀) | 맡은 폴더에서 파일만 고치고 명령은 못 돌리게(`app/main/agent/tools/folder.js`) |
| `folder.trust` | `false`(고칠 때마다 물을 팀) | "묻지 않고 고치기"를 고를 수 없게(`app/main/folder/index.js`) |
| `peers.reply` | `"ask"` | 연 주제의 질문에도 저절로 답하지 않고 늘 주인이 먼저 보게(`app/main/peers/service.js`) |
| `connections.allowedHosts` | `["api.example.internal", "mcp.example.internal"]` | 연결·로그인 주소 고정(`app/main/integrations/format.js`) |
| `files.allowedDirs` | 업무 폴더만 | 파일 도구 범위 한정(`specs/policy.schema.json`) |
| `opencode.maxCallsPerMinute` | 예: `6` | 분당 AI 호출 상한(넘으면 60초 기다림, `app/main/opencode/pacer.js`, `app/main/opencode/engine.js`) |
| `team.dir` | `\\share.example.internal\ce-team` | 팀 폴더 고정(`specs/policy.schema.json`) |
| `ledger.store` | `"folder"` 또는 `"api"` | 과제 기록을 두는 곳 고정(`docs/LEDGER.md` 7·8절) |
| `app.keepDays` | 팀 규정의 날 수 | 내 PC에 쌓인 자료를 그만큼 지나면 지움(`app/main/store/retention.js`) |
| `redactPatterns` | 사내 식별자 정규식 | 로그·공유에 추가 가림. `everywhere: true`면 내 PC 저장과 AI 전송에도 가림(`app/main/log.js`, `app/main/team/redact.js`, `app/main/privacy/clean.js`) |

## 7. 아직 안 된 것 / 회사가 정해야 할 것

- **코드 서명**: 기본 배포본은 서명되지 않은 exe입니다. 서명이 필요하면 배포 때 `CEMONG_SIGN_CMD`로 선택 적용합니다(`docs/DEPLOY.md` 2절). 무서명 실행 허용 여부는 회사 정책입니다.
- **Windows 자동 로그인(Kerberos/NTLM) 범위**: 사내 API·원격 MCP 연결은 `"auth": {"type": "windows"}`로 주소마다 따로인 비저장 세션에서 허용 호스트에 한해 Windows 통합 인증을 씁니다(`app/main/integrations/windowsSessions.js`, `app/main/integrations/windowsAuth.js`). 연결 파일에 적은 사내 LLM API(`for: "llm"`)도 웹 로그인만 빼고 같은 로그인 방식을 씁니다. 설정 화면에 주소를 직접 적는 예전 방식은 API 키만 됩니다. 실제 사내 AD·Entra·ADFS 서버와 토큰 서버, SAML 연동은 연습 서버로만 확인했고 사내 PC에서 확인이 필요합니다.
- **사내 실제 환경 미시험**: 확인한 OpenCode는 1.19.6, 2.2.7, 2.3.2 세 버전이고 사내 배포판은 확인하지 못했습니다(`specs/opencode.json`, `docs/ARCHITECTURE.md` 6절). 실제 회사 PC 점검 목록은 `docs/CHECKLIST.md`에 있습니다.
- **다른 프로그램의 사내 OpenCode 사용**: CE몽은 사용자가 켜 둔 OpenCode와 별개 프로세스로 띄우지만(`docs/ARCHITECTURE.md` 6절), 사내 OpenCode를 다른 프로그램이 불러 써도 되는지는 담당 부서 확인이 필요합니다(`docs/CHECKLIST.md`).
- **사용 기록 중앙 수집 없음**: 로그는 개인 PC에만 있고 7일 뒤 지워집니다(`app/main/log.js`). 감사 기록이 필요하면 별도 절차를 정해야 합니다.
- **개인 DB 암호화 없음**: `cemong.db`는 Windows 계정 권한으로만 보호됩니다(`docs/PRIVACY.md`). 노트북 분실 등에는 디스크 암호화가 전제여야 합니다. CE몽이 Windows 드라이브 암호화(BitLocker)가 켜져 있는지 보고, 꺼져 있으면 진단에서 알립니다. 회사가 다른 암호화 제품을 쓰면 "꺼짐"이나 "모름"으로 나올 수 있습니다.
- **팀 폴더 권한**: "본인 것만 수정"은 앱의 규칙입니다. 확실히 막으려면 공유 폴더 권한을 사람별로 설정해야 합니다(`docs/PRIVACY.md`).
- **조직별로 나눠 보기**: 서버의 저장 폴더를 직접 열 수 있는 사람과 관리자는 모든 기록을 봅니다. 누구를 관리자로 둘지 회사가 정하고, 관리자가 다른 관리자를 더하거나 내립니다(바꾼 기록은 서버에 남음). 서버에 들어갈 수 있는 사람은 `python serve.py admin code`로 관리자를 만들 수 있습니다. 보이는 곳을 좁혀도 그 전에 본 사람의 기억과 내보낸 엑셀은 거두지 못합니다. 공유 폴더와 Node판 서버에서는 나눠 볼 수 없습니다(`docs/ORG.md` 4절).
- **배포 열쇠가 여럿일 때**: 새 버전에는 배포 담당의 서명이 있어야 깔립니다. 담당을 여럿 두면 그중 누구의 열쇠로든 새 버전을 낼 수 있으므로, 떠난 사람의 열쇠는 `release.cmd untrust`로 바로 뺍니다(`docs/UPDATE.md` 6절, `docs/HANDOVER.md`).
- **동료 우편함**: 처음 만나는 동료의 열쇠는 그대로 믿으므로, 팀 폴더에 쓸 수 있는 사람이 별명을 흉내 낼 수 있습니다. 확인 번호를 서로 맞춰 봐야 막힙니다. 쪽지 내용은 잠겨 있지만 누가 누구에게 언제 보냈는지는 폴더에서 보입니다. 꺼진 PC를 대신해 맡겨 둔 자료는 누가 읽었는지 남지 않습니다. 사내망이 끊긴 채 기능을 끄거나 전체 삭제를 하면 맡겨 둔 자료는 다시 이어질 때 거둡니다. 그 전에 앱을 지우면 남으므로, 폴더나 서버 담당이 그 사람의 `peers/shelf`·`peers/cards`(서버는 `post/`) 파일을 지웁니다. 주제는 낱말로 고르므로 서로 보면 안 되는 고객의 자료가 섞이지 않게 주인이 확인해야 합니다(`docs/PEERS.md` 4·5절).
- **과제 기록의 보존 기간과 사본**: 처음 값은 "지우지 않음"입니다. 관리자가 정하고, `ledger.cmd backup`의 사본과 파일 서버의 이전 버전은 언제 지울지 따로 정해야 합니다(`docs/LEDGER.md` 5·7절).
- **정책·연결 파일 무결성**: `policy.json`·`connections.json`은 설치 검사에서 제외되므로 배포 폴더·팀 폴더의 쓰기 권한을 통제해야 합니다(`app/main/install.js`).
- **OAuth 자동 등록**: 인증 서버가 자동 등록을 받으면 앱이 스스로 등록합니다(PKCE S256 필수). clientId 사전 등록이 필요한 정책이면 연결 파일에 clientId를 적습니다(`app/main/integrations/oauth.js`, `connections.example.json`).
- **마지막 단추 판별**: 창 맡기와 한 동작 도구는 단추의 이름·도움말·내부 이름에 적힌 말로 보내기·결재·삭제 등을 막습니다. 한 동작 도구는 승인 전과 입력 직전에 같은 창의 그 자리만 읽으며, 이름이 바뀌면 멈춥니다. 원격 화면이나 그림처럼 그 자리를 읽지 못할 때는 카드에 경고를 보여 줍니다. 초점을 읽지 못하면 Enter 같은 실행 키도 직접 눌러야 합니다. 이름과 다른 일을 하는 단추(예: "다음"을 누르면 바로 제출되는 화면)는 알아볼 수 없습니다.
- **PC 조작의 알려진 한계**: 본창과 제목이 같은 대화상자, 일부 앱의 별도 팝업 메뉴는 대상을 확실히 가리지 못해 거절합니다. 암호칸 안쪽은 읽지 않습니다(`docs/ARCHITECTURE.md` 11절, `app/main/computer/elements.ps1`). 화면 글자 인식은 승인받은 창 하나를 그 순간 한 번만 메모리에서 찍어 글자만 남기고, 최소화된 창과 비밀번호 관리 프로그램으로 보이는 창은 거절합니다(`app/main/computer/ocr.ps1`).

## 8. 보안 담당자 확인 목록

먼저 시범 PC에서 `landing.cmd`를 돌려 `landing-report.md`를 받으면 아래 항목 가운데 기계가 볼 수 있는 것(파일 온전성, 기본 도구 차단, 승인·거절, 로그인·한도 처리, 끝난 뒤 남는 프로그램)은 결과가 표로 나옵니다.

- [ ] **배포본 무결성**: `install.cmd`가 설치 중 `manifest.json`의 파일별 SHA-256으로 빠짐·덜 복사·변조를 검사하고 실패하면 설치를 멈춥니다. 확인: 배포 폴더와 설치 폴더(`%LOCALAPPDATA%\Programs\CEmong`)의 `manifest.json`이 같은지(`app/main/install.js`, `tests/install-safety.test.js`).
- [ ] **정책 고정**: `%LOCALAPPDATA%\Programs\CEmong\policy.json`의 `locked`에 6절 표 항목이 들어 있는지(`specs/policy.schema.json`, `policy.example.json`).
- [ ] **나가는 통신**: 프록시·방화벽 기록에서 `CEmong.exe`와 OpenCode 실행 파일이 허용 주소 외로 나가는지(`specs/network.json`, `app/main/main.js`).
- [ ] **로컬 포트**: 앱 사용 중 `netstat -ano`로 127.0.0.1 대역 포트만 여는지(`specs/network.json`).
- [ ] **연결 파일에 비밀 없음**: `connections.json`을 열어 값 자리에 `{secret}` 표기만 있는지(`app/main/integrations/schema.js`, `connections.example.json`).
- [ ] **웹 로그인(쓸 때만)**: 로그인 창의 제목에 회사 주소가 보이는지, 앱을 껐다 켜면 다시 로그인하라고 하는지(`app/main/integrations/webSessions.js`).
- [ ] **웹 대신 보기**: 회사 사이트만 열게 할지(`computer.urlHosts`), 끌지(`capabilities.web`) 정했는지. 켠 채 쓰면 전용 프로필 폴더가 평소 브라우저와 따로인지(2-3절).
- [ ] **로그인 기억하기**: 회사 방침이 비밀번호 저장을 허락하는지. 안 되면 `locked.web.logins: false`. 켠 채 쓰면 대화창, 로그, 백업 어디에도 비밀번호가 없는지(2-5절).
- [ ] **켤 때 회사 로그인(쓸 때만)**: `site_login.py`가 로그인 답의 서명을 기존 사이트와 똑같이 확인하는지, 명단에 없는 계정과 방금 뺀 계정이 막히는지, 직급이 관리자 화면에만 나오는지(2-6절).
- [ ] **내 PC 폴더**: "이 PC의 모든 폴더"를 허락할지 정했는지. 안 되면 `locked.folder.scope`.
- [ ] **물어보는 정도**: "알아서 하기"를 허락할지 정했는지. 안 되면 `locked.approval.mode`(4-1절).
- [ ] **서버에서 이은 시스템(쓸 때만)**: `systems.json`에 열쇠 값이 없고, 사람마다 권한이 다른 시스템이 들어 있지 않은지(2-4절).
- [ ] **디스크 암호화**: 설정 → 진단의 드라이브 암호화가 "켜짐"인지. 아니면 회사가 쓰는 다른 암호화가 있는지.
- [ ] **키 암호화**: `%APPDATA%\CEmong\key.bin*` 파일이 존재하고, 암호화 저장을 못 쓰는 PC에서는 키 저장이 거부되는지(`app/main/secrets.js`).
- [ ] **로그 가림**: `%APPDATA%\CEmong\logs\cemong-<날짜>.log`를 열어 사용자 경로가 `%USERPROFILE%`로 가려졌는지, 대화 내용·비밀값이 없는지(`app/main/log.js`).
- [ ] **승인 카드**: 시범 PC에서 파일 저장·팀 공유·PC 조작을 시도해 매번 승인 카드가 뜨는지("물어보는 정도"가 처음 값일 때), 거절하면 실행되지 않는지(`app/main/agent/gate.js`, `tests/approval.test.js`).
- [ ] **조직별로 나눠 보기(쓸 때만)**: 다른 파트의 두 사람으로 들어가 서로의 과제가 목록에도 찾기에도 나오지 않는지, 확인받지 않은 조직장 신청으로 더 보이지 않는지, 저장 폴더는 서버 계정만 여는지(`docs/ORG.md`)
- [ ] **동료 기능(쓸 때만)**: 두 PC로 묻고 답한 뒤 팀 폴더의 `peers/`에 읽을 수 있는 질문과 답이 없는지, 안 고른 사람에게는 나가지 않는지, 끄면 내 명함과 맡겨 둔 자료가 없어지는지(`docs/PEERS.md`)
- [ ] **폴더 맡기기(쓸 때만)**: 연습 폴더를 맡기고 "시험 돌려 줘"라고 해서 명령마다 카드가 뜨는지, 가짜 비밀번호를 적은 파일을 읽혔을 때 답에 그 값이 안 나오는지, `C:\`나 내 사용자 폴더를 고르면 거절하는지. 쓰지 않을 팀은 정책으로 끈 뒤 대화창에 폴더 단추가 없는지(`docs/FOLDER.md`)
- [ ] **자동 업데이트(쓸 때만)**: `releases/latest.json`이나 `files/` 안의 파일을 한 글자 고치면 아무도 받지 않는지, 갈아입을 때 도는 `CEmong.next\CEmong.exe`를 보안 프로그램이 어떻게 보는지, 비밀 열쇠(`%APPDATA%\CEmong-release`)가 담당자 PC에만 있는지(`docs/UPDATE.md`)
- [ ] **전체 삭제**: 설정 → 내 데이터 → "내 데이터 전부 지우기" 뒤 `cemong.db` 행이 비고 `logs/`와 `web/`이 비었는지, 남은 것이 있다는 안내가 없는지(`specs/storage.json`).
- [ ] **설치·제거 권한**: 관리자 권한 없이 `install.cmd`가 설치되는지, 제거 후 시스템 폴더에 남는 것이 없고 로그인 항목이 사라졌는지(`app/main/install.js`, `docs/DEPLOY.md` 6절).
- [ ] **OpenCode 버전**: 설정 → 진단 결과의 OpenCode 버전이 `specs/opencode.json` 목록에 있는지(`app/main/diagnose.js`).
