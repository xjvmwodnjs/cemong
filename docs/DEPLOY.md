# CE몽 팀 배포·운영 안내서 (팀장·담당자용)

이 문서는 CE몽을 시범 3~5명에서 시작해 120명 팀 전체로 안전하게 배포·업데이트·회수하는 절차를 정리합니다.

---

## 1. 배포본 만들기와 준비물

1. 팀 정책 파일(`policy.json`)과 사내 연결 파일(`connections.json`, 선택)을 준비합니다.
   - 맞춤표를 채우고 `align.cmd apply`를 하면 둘 다 만들어집니다(`docs/ALIGN.md`). 맞춤표 없이 하려면 잘 쓰고 있는 PC에서 `landing.cmd --export-policy`를 돌리면 `policy.json`이 만들어집니다. 직접 쓰려면 `policy.example.json`을 복사해 `opencode.allowedProviders`, `team.dir`, `opencode.maxCallsPerMinute` 등을 채웁니다.
   - 나눠주기 전에 `landing.cmd --only=files,links`로 오타와 안 바꾼 예시 값을 확인합니다.
   - 비밀값(API 키, 토큰, 비밀번호)은 `policy.json`이나 `connections.json`에 절대 넣지 않습니다.
2. `build.cmd`를 실행하면 `dist\CEmong\` 배포 폴더와 `dist\latest.json`이 만들어집니다.
   - 자동 업데이트를 쓸 팀은 `build.cmd` 대신 `release.cmd`를 씁니다. 배포본 만들기까지 함께 합니다(`docs/UPDATE.md`).
   - 배포 폴더에는 `CEmong.exe`, `install.cmd`, `rollback.cmd`, `doctor.cmd`, `manifest.json`(파일별 SHA-256·버전), 안내 문서(`OPENCODE_SETUP.md`, `PRIVACY.md`, `DEPLOY.md`)가 함께 들어갑니다.
   - `policy.json`과 `connections.json`은 팀이 직접 바꿀 수 있는 파일이므로 `manifest.json`의 무결성 검사 대상에서 제외됩니다.
3. 사내 개발자에게 소스 키트를 넘길 때는 `node scripts/package.js --kit`으로 `dist\CEmong_DevKit\`을 만듭니다. 실행 파일 반입을 따로 심사받아야 하면 `--kit --slim`으로 실행 파일을 뺀 `dist\CEmong_DevKit_Slim\`을 만들고, 받은 쪽에서 `docs/RUNTIME.txt`대로 실행기를 넣습니다. 이미 키트가 있는 곳에는 바뀐 틀 파일만 담은 `--core` 꾸러미를 보냅니다(`docs/OUTSIDE.md`).

---

## 2. 선택적 코드 서명 (`CEMONG_SIGN_CMD`)

사내 보안 정책상 실행 파일(`CEmong.exe`) 서명이 필요하면, 배포본을 만들기 전에 환경 변수 `CEMONG_SIGN_CMD`를 설정합니다.

```cmd
set "CEMONG_SIGN_CMD=signtool sign /fd SHA256 /tr http://timestamp.example.internal /td SHA256 /f C:\certs\team-sign.pfx {file}"
build.cmd
```

- `{file}` 자리에 `CEmong.exe` 전체 경로가 들어갑니다(`{file}`을 생략하면 명령 끝에 경로가 자동으로 붙습니다). 서명 스크립트에서 `CEMONG_SIGN_FILE` 환경 변수로도 경로를 읽을 수 있습니다.
- **실행 순서**: `CEmong.exe`에 먼저 서명한 뒤 `manifest.json`의 SHA-256 해시를 계산합니다. 따라서 설치할 때 서명된 `CEmong.exe`의 무결성이 그대로 검증됩니다.
- **실패 시 중단**: 서명 명령이 실패(종료 코드 ≠ 0)하면 `manifest.json`과 `latest.json`을 만들지 않고 즉시 배포본 생성을 멈춥니다.
- 사내 서명 서버나 사설 인증서를 쓰는 경우, 팀원 PC의 신뢰된 인증서 저장소에 해당 루트 인증서가 배포돼 있는지 시범 단계에서 미리 확인합니다.

---

## 3. 시범 3~5명 → 팀 전체로 넓히는 절차

처음부터 120명에게 한꺼번에 배포하지 않고 3단계로 넓힙니다.

### 1단계. 시범 운영 (3~5명, 1~2주)

1. 공유 폴더 구조 준비(예: `\\files.example.internal\ce-team\`). 사내 서버에 두는 팀은 대신 `docs/SERVER.md`나 `docs/FLASK.md`대로 서버를 세우고, 배포본은 사내 자료실 같은 곳에 둡니다:
   ```text
   \\files.example.internal\ce-team\
     team.json                  # 팀 이름, 고객 목록(예: 고객A), 분류
     issues\                    # 팀원별 이슈 폴더(자동 생성)
     knowledge\                 # 팀 지식 폴더(자동 생성)
     ledger\                    # 팀 보관함: 과제 기록(자동 생성, docs/LEDGER.md)
     peers\                     # 동료 우편함: 명함, 잠근 쪽지, 맡겨 둔 자료(자동 생성, docs/PEERS.md)
     releases\
       CEmong-0.21.0\           # dist\CEmong\ 전체 복사
       latest.json              # {"version":"0.21.0","notes":"시범 배포","path":"CEmong-0.21.0"}
   ```
   `releases`는 `release.cmd go`가 만들어 주기도 합니다(`docs/UPDATE.md`). 그때는 폴더 이름 뒤에 번호가 붙습니다.
2. 시범 참여자 3~5명에게 안내할 순서:
   - `PRIVACY.md`(무엇을 보고 안 보는지) 먼저 공유
   - `OPENCODE_SETUP.md`에 따라 OpenCode 설치 및 사내 계정 로그인
   - `releases\CEmong-0.21.0\install.cmd` 실행(관리자 권한 불필요, `%LOCALAPPDATA%\Programs\CEmong`에 설치됨)
   - `doctor.cmd` 실행해 빨간 실패 항목이 없는지 확인
3. 시범 기간에 확인할 것:
   - 사내 OpenCode 호출 한도(`maxCallsPerMinute`)가 적절한지
   - 공유 폴더 읽기·쓰기 권한과 지연이 없는지(`ledger.cmd check`, `ledger.cmd status`)
   - 팀 보관함 관리자 두 명, 보존 기간, 날마다 사본을 만들 PC를 정했는지
   - 보안 프로그램 차단, 배율(100/125/150%), 다중 모니터, 재부팅 후 자동 시작
   - 팀원이 불편했던 순간이나 꺼 둔 기능 수집

### 2단계. 확대 시범 (15~30명, 1주)

1. 시범에서 나온 정책(`policy.json`)과 연결(`connections.json`)을 정리해 새 버전 폴더로 배포합니다.
2. 공유 폴더 동시 쓰기·목록 열기 속도, 사내 AI 분당 호출량에 무리가 없는지 1주간 관찰합니다.

### 3단계. 팀 전체 배포 (최대 120명)

1. 배포 전 `test.cmd` 통과와 `soak.cmd --minutes 30` 장시간 안정성 점검을 확인합니다.
2. 처음 설치는 30~40명 단위로 2~3일에 걸쳐 순차 안내해 설치·문의가 한꺼번에 몰리지 않게 합니다.
3. 공지에는 `PRIVACY.md`, `OPENCODE_SETUP.md`, 설치 폴더 경로, 문제 신고 방법(아래 5절)을 함께 적습니다.

---

## 4. 업데이트와 되돌리기

**자동으로 나눠 주려면 `docs/UPDATE.md`를 봅니다.** 담당자가 `release.cmd go`를 한 번 하면 각자의 CE몽이 스스로 받아 자리를 비웠을 때 갈아입고, 안 켜지면 전 버전으로 돌아옵니다. 아래는 자동 업데이트를 쓰지 않는 팀이 손으로 하는 방법입니다. 둘을 섞어 쓰지 않습니다. 손으로 고친 `latest.json`에는 서명이 없어 자동 업데이트가 멈춥니다.

### 업데이트 배포 (손으로, 담당자)

1. 새 버전 배포본을 `releases\CEmong-<새버전>\`에 통째로 복사합니다.
   - 복사 도중 팀원이 받지 않도록 먼저 임시 이름(예: `_CEmong-0.5.1`)으로 다 올린 뒤 이름을 바꾸는 것이 안전합니다.
2. 복사가 완전히 끝난 뒤 마지막으로 `releases\latest.json`의 `version`, `notes`, `path`를 갱신합니다.
   ```json
   {
     "version": "0.5.1",
     "notes": "팀 보관함 속도 개선 및 안정화",
     "path": "CEmong-0.5.1"
   }
   ```
3. 팀원 PC에서는 CE몽이 실행 중 `latest.json`을 확인해 말풍선으로 새 버전 소식을 알려 줍니다.

### 업데이트 설치 (손으로, 팀원)

1. 말풍선의 **폴더 열기**를 누르거나 `releases\CEmong-<새버전>\` 폴더를 열어 `install.cmd`를 실행합니다.
2. 설치 프로그램은 다음 순서로 안전하게 교체합니다.
   - 임시 폴더(`CEmong.new-*`)에 전체 복사 → `manifest.json`으로 파일 빠짐·덜 복사됨·변조 여부 검사
   - 기존 설치 폴더를 `CEmong.prev`(이전 버전 1개 보관)로 이동
   - 검증된 새 폴더를 `CEmong`으로 이름 변경 후 실행
3. 복사·검사·교체 중 어느 단계에서 실패해도 기존 설치 폴더(`%LOCALAPPDATA%\Programs\CEmong`)는 그대로 유지되므로 기존 버전이 정상적으로 켜집니다.

### 되돌리기 (롤백)

새 버전에 문제가 생기면 **직전 버전 1개**(`%LOCALAPPDATA%\Programs\CEmong.prev`)로 바로 돌아갈 수 있습니다.

1. 설치 폴더(`%LOCALAPPDATA%\Programs\CEmong\rollback.cmd`) 또는 배포 폴더의 `rollback.cmd`를 더블클릭합니다(명령줄에서는 `CEmong.exe --rollback`).
2. 실행 중인 CE몽을 안전하게 종료한 뒤, 보관된 이전 버전의 무결성을 확인하고 원래 자리로 되돌려 실행합니다.
3. **데이터 파일 버전이 더 새로운 경우**:
   - 새 버전에서 개인 DB(`%APPDATA%\CEmong\cemong.db`) 형식이 올라갔다면, 이전 버전이 그 데이터를 열지 못합니다.
   - 이때 되돌리기는 **데이터를 절대 지우거나 덮어쓰지 않고 그대로 둔 채** 이유를 친근하게 안내하고 멈춥니다.
   - 이전 버전으로 꼭 돌아가야 하면, 현재 버전의 **설정 → 내 데이터 → 내 데이터 내보내기**로 JSON 백업을 저장한 뒤 **내 데이터 전부 지우기**를 실행하고 다시 `rollback.cmd`를 실행합니다.

---

## 5. 문제 신고 받는 법 (진단 결과 복사)

팀원에게 오류가 나면 스크린샷이나 추측 대신 **자가 진단 결과**를 받아 확인합니다.

1. **앱이 켜질 때**:
   - **설정 → 안 될 때 (진단)**을 열어 저절로 도는 점검이 끝나면 **결과 복사**를 눌러 메신저나 메일로 담당자에게 보냅니다.
2. **앱이 안 켜질 때**:
   - 설치 폴더(`%LOCALAPPDATA%\Programs\CEmong`) 또는 배포 폴더에서 `doctor.cmd`를 더블클릭합니다.
   - 화면에 출력된 내용 또는 생성된 `doctor-report.txt` 파일을 복사해 보냅니다.
3. **개인정보 보호**:
   - 진단 결과와 로그(`%APPDATA%\CEmong\logs\cemong-YYYY-MM-DD.log`)에는 대화 내용·자료 본문·비밀값이 들어가지 않으며, 사용자 경로·이메일·전화번호·토큰은 자동으로 가려집니다.
   - 그래도 보내기 전에 민감한 고객명이나 사내 정보가 남아 있지 않은지 한 번 눈으로 확인하도록 안내합니다.
4. **신고 시 함께 받으면 좋은 정보**:
   - 진단 결과 텍스트(`doctor-report.txt`)
   - 발생 시각과 직전에 누른 버튼(예: "보관함에 넣기", "이슈 공유")
   - 필요하면 `%APPDATA%\CEmong\logs\`의 당일 로그 파일 1개

---

## 6. 그만둘 때 지우는 법 (완전 삭제)

CE몽은 Windows 레지스트리나 시스템 폴더를 건드리지 않고 사용자 폴더에만 설치됩니다(자동 시작을 켠 경우만 Windows 로그인 항목 1개 사용).

### 1단계. 앱 안 정리

1. CE몽 **설정 → 화면과 글자**에서 "Windows 켜질 때 함께 시작"이 켜져 있으면 끕니다.
2. 개인 데이터를 지우려면 **설정 → 내 데이터 → 내 데이터 전부 지우기**를 누릅니다(필요하면 먼저 **내 데이터 내보내기**로 저장).
3. 팀 공유 폴더에 올린 본인 이슈·지식을 내리고 싶으면 팀 화면에서 **공유 취소**를, 과제 기록을 거두고 싶으면 **설정 → 내 데이터 → 내가 남긴 기록 모두 거두기**를 누릅니다. 이 일은 2번의 전체 삭제보다 먼저 합니다(팀에 남길 업무 기록은 그대로 두어도 됩니다).
4. 알림 영역(트레이)의 CE몽 아이콘을 오른쪽 클릭해 **끝내기**를 누릅니다.

### 2단계. 폴더와 바로가기 삭제

탐색기 주소창에 아래 경로를 붙여 넣어 폴더와 바로가기를 지웁니다.

- 프로그램 폴더: `%LOCALAPPDATA%\Programs\CEmong`
- 이전 버전 보관 폴더와 준비하던 새 버전(있다면): `%LOCALAPPDATA%\Programs\CEmong.prev`, `CEmong.next`
- 개인 데이터·설정·로그 폴더: `%APPDATA%\CEmong`
- 바로가기:
  - 바탕 화면의 `CEmong`
  - 시작 메뉴(`%APPDATA%\Microsoft\Windows\Start Menu\Programs\CEmong.lnk`)

> CE몽을 지워도 PC에 설치된 OpenCode 프로그램과 로그인 정보는 전혀 건드리지 않습니다.
