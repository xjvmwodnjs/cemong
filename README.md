# CE몽 (CEmong)

바탕화면에 사는 말랑한 업무 친구. 새싹, 고양이, 아기 곰, 꼬마 로봇 가운데 골라 이름을 지어 줍니다. 자료를 먹이면 읽고, 할 일을 챙기고, 내가 고른 업무 기록만 팀 보관함에 글자로 쌓습니다. 개인정보는 저장하지 않습니다.

- 외부 인터넷을 쓰지 않습니다. AI는 각자 PC에 로그인된 사내 OpenCode로 부릅니다.
- OpenCode의 명령 실행·파일 수정 기능은 끄고, CE몽 도구만 승인받아 씁니다.
- 설치할 것이 없습니다. Node, Python, npm 없이 이 폴더만 있으면 실행하고 고칠 수 있습니다.

## 바로 해보기

| 파일 | 하는 일 |
|---|---|
| `setup.cmd` | **여기부터.** 회사에 앉히는 일을 한 걸음씩 알려 줌. 지금 할 일 하나와 그 명령만 보여 주고, 끝난 것은 스스로 알아봄 |
| `demo.cmd` | 연습 모드. 사내 AI 없이 가상 데이터로 모든 화면을 볼 수 있음 |
| `run.cmd` | 진짜로 실행. 처음이면 친구 고르기부터 AI 연결까지 안내가 나옴 |
| `test.cmd` | 자동 테스트와 화면 점검 |
| `practice.cmd` | 이 PC 안의 가짜 회사로 연결, 로그인, 물어보기를 처음부터 끝까지 연습. `practice.cmd open`이면 직접 눌러 봄 |
| `scout.cmd` | 둘러보기. 이 PC에서 알 수 있는 사내 환경과, 주소 하나가 무엇이고 어떻게 로그인하는지 알아봄 |
| `landing.cmd` | 사내 착륙 점검. 이 PC, 사내 OpenCode, 팀 폴더, 연결이 준비됐는지 보고 다음 할 일을 알려줌 |
| `align.cmd` | 사내 맞춤 도구. 맞춤표 한 장에 사내 값을 적으면 팀 설정과 사내 연결 파일을 만들어 줌. `align.cmd forms`는 담당 부서에 낼 신청서 초안을 만듦 |
| `work.cmd` | 작업 카드 도구. `work.cmd list`로 남은 일을 보고, 사내 AI에게 한 장씩 맡김 |
| `core.cmd` | 틀을 통째로 새것으로 바꾸거나 되돌리고, 회사 정보 없는 고장 신고서를 만듦(`docs/SITE.md`) |
| `ledger.cmd` | 팀 보관함(과제 기록) 관리 도구. 상태, 점검, 사본, 과제 목록 들여오기, 내보내기 |
| `server.cmd` | (선택) 팀이 함께 보는 것을 공유 폴더 대신 사내 서버에 둘 때 켜는 과제 저장 서버. 사내 Flask 서버가 있으면 `server-flask/`(`docs/FLASK.md`) |
| `doctor.cmd` | 창 없이 PC 상태를 점검해 결과를 콘솔과 `doctor-report.txt`로 알려줌 |
| `input-check.cmd` | (선택) 마우스·키보드 대신 눌러주기가 이 PC에서 되는지 시험용 창으로 확인 |
| `build.cmd` | 팀원에게 나눠줄 폴더 만들기 (`dist/CEmong`) |
| `release.cmd` | 새 버전을 서명해서 팀 공유 폴더나 저장 서버에 올림. 각자의 CE몽이 스스로 받아 갈아입음(`docs/UPDATE.md`) |

## 이렇게 시킵니다

친구를 한 번 누르면 채팅창이 열리고 다시 누르면 닫힙니다. 두 번 누르거나 Ctrl+Alt+M이면 빠른 창이 열립니다. 둘 다 같은 말을 알아듣습니다. 더 많은 예는 채팅창의 "?"에 있습니다.

| 하고 싶은 일 | 적을 말 |
|---|---|
| 할 일 | `내일까지 고객A 로그 회신 할 일로 추가해줘`, `오늘 할 일 보여줘` |
| 먹인 자료 | `방금 먹인 자료 핵심만 3줄로 요약해 줘` |
| 화면에서 대신 하기 | `메모장 열고 "회의 메모" 적어 줘`, `엑셀 B3에 15 적어 줘`, `신청 목록 표에서 A-102 줄을 보고 요청서 창에 옮겨 적어 줘` |
| 다른 창의 글 | 글을 끌어 고른 뒤 Ctrl+Alt+M → `고른 글 영어로 바꿔 줘` |
| 잘못 눌렀을 때 | `방금 거 되돌려 줘` |
| 시차와 근무일 | `미국 서부 지금 몇 시야?`, `금요일까지 근무일 며칠 남았어?`, `다음 공휴일 언제야?` |
| 마음 전하기, 쉬어 가기 | `고마워 엽서 만들어 줘`, `옷장 열어 줘`, `점심 뭐 먹지?`, `같이 쉬자` |
| 자주 하는 순서 | `방금 한 거 "주간 신청"으로 외워 줘` → 다음부터 `주간 신청 해 줘` |

화면 대신 하기는 처음에 꺼져 있습니다. 설정 첫 화면에서 고릅니다. 보내기·결재·삭제 단추는 언제나 사람이 누릅니다.

## 사내에서 처음 할 일

`setup.cmd`를 켜고 나오는 대로 하나씩 하면 됩니다. 사내 OpenCode로 이 폴더를 열었으면 `/setup`이라고 해도 같습니다. 못 하는 걸음은 미뤄 두고 다음으로 갈 수 있습니다.

전체를 미리 보고 싶으면, 주소도 문서도 아직 없을 때는 `docs/START.md`부터, 있으면 `docs/LANDING.md`를 처음부터 따라갑니다. 채울 값, 물어볼 사람, 단계마다 끝났다는 신호가 적혀 있습니다. 짧게 줄이면 아래와 같습니다.

1. ZIP을 푼 뒤 `demo.cmd`로 뜨는지, `practice.cmd`로 연결까지 되는지 봅니다. 안 되면 `docs/CHECKLIST.md`의 "안 뜰 때".
2. `landing.cmd`를 돌리고 "다음 할 일"을 따라갑니다. 사내 AI를 부르지 않습니다.
3. OpenCode를 설치하고 로그인한 뒤 `run.cmd` → CE몽이 찾은 AI를 보고 "응, 연결해 줘". 자세한 순서는 `docs/OPENCODE_SETUP.md`. 되면 `landing.cmd --ai`로 사내 AI까지 확인합니다.
4. `align.cmd`로 맞춤표를 만들어 아는 값을 채우고 `align.cmd apply`. 모르는 값은 `align.cmd ask`가 담당자에게 물어볼 글을 써 줍니다(`docs/ALIGN.md`).
5. 이 폴더에서 사내 OpenCode(GLM-5.3)를 열고 `/cards`, `/answers`, `/next` 순서로 부릅니다. 맡기는 법은 `docs/WORKER.md`에 있습니다.

## 팀에 나눠주기

맞춤표를 `align.cmd apply`까지 했으면 1번과 2번은 끝난 것입니다. 3번부터 합니다.

1. 사내 공유 폴더에 팀 폴더를 만들고 `team.json`을 둡니다. 사내 서버에 둘 팀은 `docs/SERVER.md`나 `docs/FLASK.md`를 먼저 봅니다.
   ```json
   {"name": "우리 팀", "schema": 1, "customers": ["고객A"], "categories": ["기술문의", "일정", "품질", "요청", "기타"]}
   ```
2. `landing.cmd --export-policy`로 지금 쓰는 설정에서 `policy.json`을 만듭니다. 직접 쓰려면 `policy.example.json`을 복사해 허용할 AI 제공자, 1분 최대 호출 횟수, 팀 폴더, CE몽이 열어도 되는 사내 사이트(`urlHosts`)를 채웁니다. 쓰지 않는 칸은 지웁니다. **키나 로그인 정보는 넣지 않습니다.** 팀원은 자기 OpenCode에 로그인만 하면 됩니다.
3. `build.cmd` → `dist/CEmong` 폴더를 나눠줍니다. 팀원은 `install.cmd`를 한 번 누릅니다(관리자 권한 불필요).
4. 새 버전은 담당자가 `release.cmd go`를 한 번 하면 됩니다. 각자의 CE몽이 스스로 받아 자리를 비웠을 때 갈아입습니다. 처음 한 번만 열쇠를 만들고 손으로 설치합니다(`docs/UPDATE.md`).

## 문서

- `docs/START.md` 회사에 아무것도 준비되지 않았을 때 (주소와 담당자를 모르면 여기부터)
- `docs/LANDING.md` 사내 착륙 안내서 (첫날부터 나눠주기 전까지의 순서)
- `docs/ALIGN.md` 맞춤표로 사내 값에 맞추는 법
- `docs/SITE.md` 틀과 사내 것을 나누는 법, 새 틀 넣기, 고장 신고서
- `docs/OUTSIDE.md` 틀의 고장을 회사 밖에서 외부 AI로 고치는 순서
- `docs/WORKER.md` 사내 AI에게 작업 카드를 맡기는 법 (이어서 개발할 사람이 볼 문서)
- `docs/LEDGER.md` 팀 보관함: 과제 기록을 쌓고 따라가고 관리하는 법
- `docs/PEERS.md` 동료의 CE몽과 묻고 답하기: 켜는 법, 무엇이 나가는지, 꺼진 PC는 어떻게 되는지
- `docs/SERVER.md` 과제 저장 서버 올리기 (서버 담당자용)
- `docs/FLASK.md` 같은 서버를 사내 Flask 서버와 공유 스토리지에 두기 (서버 담당자용)
- `docs/FEATURES.md` 비서 기능 만드는 법 (사내 AI가 읽는 설명서)
- `docs/IDEAS.md` 다음에 만들어 볼 것
- `docs/SECURITY.md` 보안 검토 자료 (보안 담당자용)
- `specs/README.md` 기계가 읽는 규격: 정책, 연결, 도구, 사건, 저장, 통신, 구성품 목록
- `docs/CHANGES.md` 판마다 바뀐 것
- `docs/ARCHITECTURE.md` 설계 계약서
- `docs/GLM_GUIDE.md` 이어서 개발할 모델을 위한 지침 (키트에서는 `AGENTS.md`)
- `docs/OPENCODE_SETUP.md` 팀원용 OpenCode 연결 안내
- `docs/INTEGRATIONS.md` 사내 API·MCP 연결 안내 (`connections.example.json` 참고)
- `docs/PRIVACY.md` 무엇을 보고 무엇을 안 보는지 (팀원 안내용)
- `docs/CHARACTER.md` 캐릭터 성격, 손길 반응, 동작과 친구 더하는 법
- `docs/PACKS.md` 업무 묶음 만들기
- `docs/EVAL.md` 답 품질 재기
- `docs/DEPLOY.md` 배포, 되돌리기, 완전 삭제
- `docs/UPDATE.md` 새 버전 자동으로 나눠 주기 (배포 담당자용)
- `docs/OPENDIVE.md` OpenDive 도입 방법
- `docs/CHECKLIST.md` 배포 전 점검, 안 뜰 때
