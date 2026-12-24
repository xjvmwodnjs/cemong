# 작업 카드

위에서부터 한 장씩. 각 카드는 하루 안에 끝낼 크기입니다. "사람이 줄 것"이 없으면 시작하지 말고 먼저 물어봅니다.

## 로드맵 (이 순서대로)

앞 단계의 "넘어가는 조건"이 채워지기 전에 다음 단계로 가지 않습니다.

| 단계 | 할 일 | 넘어가는 조건 |
|---|---|---|
| 1. 사내 적응 | `docs/LANDING.md`의 첫날 순서, 카드 1, 2 | `landing.cmd --ai`에 막힘이 없고 사람 확인 칸이 채워짐 |
| 2. 조회 연결 하나 | 가장 자주 찾는 시스템의 조회 API/MCP 1개 (`docs/INTEGRATIONS.md`) | 일주일 동안 오류 없이 사용 |
| 3. 답변 품질 기준 | 실제 업무 질문 30개를 `eval/cases/local/`에 작성 (`docs/EVAL.md`) | 기준 결과 저장, 사람이 10개 표본 확인 |
| 4. 시범 3~5명 | `docs/DEPLOY.md`의 시범 절차 | 2주 사용, 자료 손실 0건, 쓰는 기능과 안 쓰는 기능 정리 |
| 5. 업무 묶음 정리 | 시범에서 쓰인 기능만 묶음으로 (`docs/PACKS.md`) | 품질 기준이 나빠지지 않음 |
| 6. 팀 전체 | 서명, 보안 확인, 업데이트·되돌리기 연습 | 담당자와 신고 방법이 정해짐 |
| 7. 확장 | 쓰기 기능, 메신저, PC 도와주기 | 카드마다 따로 승인 |

착륙 점검은 `landing.cmd`, 답 품질은 `eval.cmd`가 봅니다. 모델·지시문·묶음을 바꿀 때마다 `eval.cmd`를 돌려 새로 틀린 문항이 없는지 봅니다.

## 1. 사내 OpenCode 연결 맞추기
- 사람이 줄 것: `opencode --version` 결과, 쓸 모델 이름(`제공자/모델`), 다른 프로그램이 OpenCode를 불러도 되는지 확인한 결과, 분당 호출 제한 숫자
- 할 일: 설정에서 찾기 → 모델 불러오기 → 연결 확인. 그다음 `landing.cmd --ai`로 대화, 도구, 이어 묻기, 멈추기를 확인하고, 팀 공유 승인·거절은 직접 눌러 본다. 제한 숫자에 맞춰 `maxCallsPerMinute`를 정하고 `landing.cmd --export-policy`로 `policy.json`을 만든다
- 안 되면: `landing-report.md`에서 첫 막힘을 본다. 연결 방식을 "명령줄"로 바꿔 본다. 그래도 안 되면 `opencode run --format json`의 출력 몇 줄(내용은 지우고)을 받아 `tests/opencode.test.js`에 재현한 뒤 고친다
- 파일: `policy.json`. 필요할 때만 `opencode/cli.js`, `opencode/server.js`, `tests/opencode.test.js`
- 끝: 대화, 도구, 승인, 멈추기, 로그인 풀림 안내가 모두 동작하고, OpenCode에 CE몽 대화가 쌓이지 않음

## 2. 메일 파일 형식 맞추기
- 사람이 줄 것: 메일 앱에서 저장한 메일 파일의 확장자와, 민감한 내용을 지운 예시 1개
- 할 일: 설정의 확장자에 추가. 읽히지 않으면 `ingest/mime.js`가 처리 못 하는 부분을 픽스처로 재현한 뒤 고치기
- 파일: `ingest/mime.js`, `ingest/text.js`, `tests/mime.test.js`
- 끝: 제목, 보낸 사람, 본문, 첨부 이름이 맞게 나옴. 원본 파일은 바뀌지 않음

## 3. 메일에서 할 일 뽑기 다듬기
- 할 일: 새 메일이 오면 할 일 후보를 최대 3개 카드로 제안하고, 사용자가 고른 것만 추가. 같은 메일에서 다시 제안하지 않기. 광고·전체 공지 거르기
- 파일: 새 파일 `proactive/mailTodos.js`, `scheduler.js`, `renderer/chat/`
- 끝: 예시 메일 10개로 사람이 뽑은 것과 비교한 표

## 4. 고객별 기억장
- 할 일: 고객 이름으로 자료, 할 일, 팀 이슈를 모아 "고객A 요즘 어때?"에 근거와 함께 답하기
- 파일: 새 도구 `agent/tools/customer.js`(risk: read)
- 끝: 답에 자료 제목이 붙고, 없는 내용은 없다고 말함

## 5. 미팅 준비와 회의록
- 할 일: 미팅 이름을 주면 관련 자료로 한 장 준비물. 메모를 먹이면 회의록과 할 일 분리. 영어 회의록 선택 가능
- 파일: 새 도구 `agent/tools/meeting.js`
- 끝: 결과물에 CE몽 말투가 섞이지 않음

## 6. 팀 현황판 다듬기
- 사람이 줄 것: 팀장이 매주 실제로 보는 항목
- 할 일: 주간 보고 양식 맞추기, 고객별 이력 보기, 엑셀용 CSV 내보내기
- 파일: `team/report.js`, `renderer/team/`
- 끝: 사람별 집계가 없음을 테스트로 확인

## 7. 이슈 중복 알려주기
- 할 일: 공유 직전에 같은 고객의 비슷한 열린 이슈가 있으면 보여주고 "여기에 이어 쓰기"를 제안. 합치기는 사람이 정함
- 파일: `team/service.js`, `renderer/team/`

## 8. 사내 메일 API 연결 (선택)
- 사람이 줄 것: 공식 API 문서, 사용 승인
- 할 일: `connections.json`의 `api` 항목으로 시작한다(`docs/INTEGRATIONS.md`의 10분 절차). 읽기는 `risk: "read"`, 보내기는 `risk: "external"`에 `confirm`까지. 받는 사람, 제목, 본문 전체가 승인 카드에 보여야 하고, 보낸 뒤 결과를 조회해 `verified` 결정
- 하지 말 것: 자동 발송, "이번 대화 동안 허용"
- 파일: `connections.json`(팀 파일 또는 내 파일), `docs/INTEGRATIONS.md`
- 끝: 설정의 "사내 연결"에서 연결 확인 → 도구 2개(읽기/보내기), 보내기는 매번 승인

## 9. 메신저 연결 (선택)
- 사람이 줄 것: 공식 봇 API 문서, 사용 승인
- 할 일: `connections.json`의 `api` 항목으로 **사용자가 CE몽에게 직접 보낸 말만** 받는다. 대화방 전체 수집은 만들지 않고, 다른 대화방을 읽는 도구도 만들지 않는다
- 파일: `connections.json`(팀 파일 또는 내 파일), `docs/INTEGRATIONS.md`

## 10. 팀 지식 화면
- 할 일: 대화로만 되는 팀 지식 찾기·올리기를 팀 화면에 목록으로 보여주고, 본인 글은 거두기 버튼 달기
- 파일: `ipc.js`, `preload.js`, `renderer/team/`. 저장은 `team/knowledge.js`를 그대로 쓴다
- 끝: 올리기 전 전문을 보여주고, 남의 글은 거둘 수 없음

## 11. OpenDive 연결
- `docs/OPENDIVE.md`의 B안을 따른다. 보안 검토가 끝난 뒤 시작

## 12. PC 도와주기 넓히기
- 할 일: 자주 하는 순서를 저장해 두고 한 번에 보여준 뒤 승인받아 실행. 창이 바뀌면 즉시 멈춤
- 파일: `computer/`, 새 도구 `agent/tools/routine.js`
- 끝: 발송·결재·삭제 버튼은 여전히 사람이 누름

## 13. 우리 팀 캐릭터 다듬기 (선택)
- 이미 있음: 친구 4명 고르기와 이름 짓기, 친구마다 다른 말투, 동작 35가지, 쓰다듬기·꾹 누르기·당기기·던지기 반응, 자라는 꽃, 계절 모자
- 사람이 줄 것: 시범에서 "이건 귀찮다 / 이건 좋다"고 한 동작
- 할 일: 안 쓰는 동작은 빈도를 줄이고, 팀이 원하는 동작이나 친구를 `docs/CHARACTER.md` 순서로 하나씩 더한다
- 끝: `test.cmd` 통과, `film.js` 그림을 사람이 보고 확인, 절전에서 움직이지 않음

## 14. SSO/OAuth 로그인 MCP (완료 — 실사내 IdP 연동 확인만 남음)
- 구현됨: MCP 표준 Authorization(2025-06-18 / 2025-11-25) — 401 `WWW-Authenticate` → RFC 9728 보호 자원 메타데이터 → OAuth(RFC 8414)/OIDC 인증 서버 메타데이터 → PKCE(`S256` 필수)·`state`·`resource` → 기본 브라우저(`shell.openExternal`, `https`만, 내 PC 예외) → `127.0.0.1` 1회 콜백(5분 제한) → 동적 등록/고정 `clientId` → 토큰 교환·자동 갱신(동시 1회)·재로그인 안내
- 보안: 토큰·`client_secret`은 `secrets.js` DPAPI 저장소에 연결 주소와 인증 서버에 묶어 보관, 리다이렉트 차단, `connectionSession` 허용 목록(`allowedHosts`)·교차 도메인 동의 적용, 토큰 가림·로그아웃·종료 시 포트 정리
- 연습·문서: 설정 화면 로그인/로그아웃 단추 및 가짜 백엔드, `scripts/fake-corp.js` 연습 OAuth 서버(`/mcp-oauth`, `/oauth`), `connections.fake.json`/`connections.example.json`, `docs/INTEGRATIONS.md`(Kerberos/NTLM 등 미지원 방식과 stdio MCP 대안 포함)
- 남은 확인: 실제 사내 MCP 서버가 정해지면 `clientId`, `scopes`, `authServer`(`*.example.internal` 자리)를 넣어 종단 검증

## 15. OpenCode에 이미 설정된 MCP 활용
- 사람이 줄 것: OpenCode 설정 파일에 등록된 MCP 목록(비밀값은 지우고 구조만)
- 할 일: OpenCode 설정에 이미 있는 MCP 정의를 읽어 와 설정 화면에서 골라 가져오거나 동기화 제안. 평문 키·`{env:...}`는 가져오지 않고 비밀 칸으로 분리하며, 위험 분류(`tools`)와 개인 동의 절차는 그대로 유지
- 파일: `app/main/integrations/schema.js`, `app/main/opencode/`, `app/renderer/settings/settings-connections.js`
- 끝: 가져온 연결도 비밀이 평문 저장되지 않고, 분류 안 된 도구는 `external` 승인을 거침

## 16. REST API form 본문·파일 첨부
- 사람이 줄 것: `application/x-www-form-urlencoded` 또는 `multipart/form-data`를 요구하는 사내 API 문서
- 할 일: `connections.json`의 API 도구에 본문 형식 지정(`form` / 파일 첨부)을 추가. 첨부 파일은 허용된 폴더·크기 제한 안에서만 읽고, 승인 카드에 전송할 파일 이름과 크기를 전부 보여줌
- 파일: `app/main/integrations/schema.js`, `app/main/integrations/httpApi.js`, `docs/INTEGRATIONS.md`
- 끝: 승인 전에 파일이 전송되지 않으며, 허용 폴더 밖이나 크기 초과 파일은 거절됨

## 17. stdio MCP 부모가 먼저 죽었을 때 남는 자식 정리
- 할 일: 정상 종료 시 `taskkill /T`로 정리하지만, CE몽이 정리하기 전에 stdio MCP 부모 프로세스가 먼저 비정상 종료하면 남을 수 있는 손자 프로세스까지 회수하도록 Windows Job Object(`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) 적용 검토
- 파일: `app/main/integrations/transport.js`, `tests/integrations-a.test.js`
- 끝: 부모가 먼저 강제 종료돼도 손자 프로세스가 남지 않음을 자동 테스트로 확인
