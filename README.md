# CE몽 (CEmong)

바탕화면에 사는 말랑한 새싹 업무 친구. 자료를 먹이면 읽고, 할 일을 챙기고, 허락받은 이슈만 팀과 나눕니다.

- 외부 인터넷을 쓰지 않습니다. AI는 각자 PC에 로그인된 사내 OpenCode로 부릅니다.
- OpenCode의 명령 실행·파일 수정 기능은 끄고, CE몽 도구만 승인받아 씁니다.
- 설치할 것이 없습니다. Node, Python, npm 없이 이 폴더만 있으면 실행하고 고칠 수 있습니다.

## 바로 해보기

| 파일 | 하는 일 |
|---|---|
| `demo.cmd` | 연습 모드. 사내 AI 없이 가상 데이터로 모든 화면을 볼 수 있음 |
| `run.cmd` | 진짜로 실행. 처음이면 3단계 안내가 나옴 |
| `test.cmd` | 자동 테스트와 화면 점검 |
| `doctor.cmd` | 창 없이 PC 상태를 점검해 결과를 콘솔과 `doctor-report.txt`로 알려줌 |
| `input-check.cmd` | (선택) 마우스·키보드 대신 눌러주기가 이 PC에서 되는지 시험용 창으로 확인 |
| `build.cmd` | 팀원에게 나눠줄 폴더 만들기 (`dist/CEmong`) |

## 사내에서 처음 할 일

처음 받은 날 순서가 궁금하면 `docs/LANDING.md`의 첫날 체크리스트를 따라가세요.

1. ZIP을 푼 뒤 `demo.cmd`로 뜨는지 봅니다. 안 뜨면 `docs/CHECKLIST.md`의 "안 뜰 때".
2. OpenCode를 설치하고 로그인한 뒤 `run.cmd` → 안내에 따라 모델을 고르고 "연결 확인". 자세한 순서는 `docs/OPENCODE_SETUP.md`.
3. `test.cmd`를 돌려 통과를 확인합니다.
4. 코딩 에이전트(GLM-5.3)에게 이 폴더를 열어 주고 이렇게 말합니다.
   > AGENTS.md를 읽고 docs/BACKLOG.md의 1번 카드를 진행해 줘. 끝나면 test.cmd를 돌리고 결과를 보여줘.

## 팀에 나눠주기

1. 사내 공유 폴더에 팀 폴더를 만들고 `team.json`을 둡니다.
   ```json
   {"name": "우리 팀", "schema": 1, "customers": ["고객A"], "categories": ["기술문의", "일정", "품질", "요청", "기타"]}
   ```
2. `policy.example.json`을 `policy.json`으로 복사해 허용할 AI 제공자, 1분 최대 호출 횟수, 팀 폴더, CE몽이 열어도 되는 사내 사이트(`urlHosts`)를 채웁니다. 쓰지 않는 칸은 지웁니다. **키나 로그인 정보는 넣지 않습니다.** 팀원은 자기 OpenCode에 로그인만 하면 됩니다.
3. `build.cmd` → `dist/CEmong` 폴더를 나눠줍니다. 팀원은 `install.cmd`를 한 번 누릅니다(관리자 권한 불필요).
4. 새 버전은 `package.json`의 version을 올려 다시 빌드하고, 팀 폴더의 `releases/`에 폴더와 `latest.json`을 올립니다. CE몽이 "새 버전 나왔어!"라고 알려줍니다.

## 문서

- `docs/LANDING.md` 첫날 체크리스트 (팀원용)
- `docs/ARCHITECTURE.md` 설계 계약서
- `docs/GLM_GUIDE.md` 이어서 개발할 모델을 위한 지침 (키트에서는 `AGENTS.md`)
- `docs/BACKLOG.md` 다음 작업 카드
- `docs/OPENCODE_SETUP.md` 팀원용 OpenCode 연결 안내
- `docs/INTEGRATIONS.md` 사내 API·MCP 연결 안내 (`connections.example.json` 참고)
- `docs/PRIVACY.md` 무엇을 보고 무엇을 안 보는지 (팀원 안내용)
- `docs/OPENDIVE.md` OpenDive 도입 방법
- `docs/CHECKLIST.md` 배포 전 점검, 안 뜰 때
