# 코드에서 만든 규격

코드를 먼저 고친 뒤 저장소에서 `node scripts/specs.js`로 JSON을 다시 만듭니다. `node scripts/specs.js --check`는 파일을 쓰지 않고 코드와 다른 규격 이름을 알려 줍니다. `npm test`로 규격과 저장소 규칙을 함께 확인합니다.

| 규격 | 언제 보는지 | 고칠 코드 |
|---|---|---|
| `policy.schema.json` | 팀 기본값과 고정값을 정할 때 | `app/main/config.js`, 새 항목의 한국어 설명은 `scripts/specs-text.js` |
| `connections.schema.json` | REST·MCP 연결 파일을 쓸 때 | `app/main/integrations/schema.js`, `oauthConfig.js`, 구조 표는 `scripts/specs-connections.js` |
| `team-issue.schema.json` | 팀 폴더의 이슈 파일을 읽거나 쓸 때 | `app/main/team/schema.js`, `store.js` |
| `pack.schema.json` | 업무 묶음을 추가할 때 | `app/main/packs.js`, `pack-id.js`, `app/packs/` |
| `eval-case.schema.json` | 새 품질 문항을 작성할 때 | `scripts/eval-rules.js`, `eval/cases/` |
| `tools.json` | AI 도구의 인자·권한·승인을 살필 때 | `app/main/agent/tools/`, `agent/gate.js`, `app/packs/`, `integrations/index.js` |
| `features.json`, `features/(기능).json` | 기능이 받는 사건과 카드의 크기, 기능마다 무엇을 언제 하는지 볼 때 | `app/features/`, 약속은 `app/main/features/load.js`와 `card.js` |
| `card.schema.json` | 기능에서 카드와 내용 조각을 만들 때 | `app/main/features/card.js`, `blocks.js` |
| `bridge.json` | 화면 API를 추가하거나 채널 이름을 바꿀 때 | `app/preload/preload.js`, `app/main/ipc.js`, 이벤트를 보내는 본체 코드 |
| `events.json` | 대화 이벤트나 캐릭터 표정을 바꿀 때 | 이벤트를 보내는 코드, `app/main/petState.js`, `app/assets/characters/motion.js` |
| `storage.json` | 저장 위치, SQLite 스키마 또는 전체 삭제 동작을 바꿀 때 | `app/main/store/`, `app/main/main.js`, `app/main/team/`, 저장 항목 표는 `scripts/specs-storage.js` |
| `opencode.json` | 지원할 OpenCode 버전, 실행 옵션 또는 통신 형식을 바꿀 때 | `app/main/opencode/`, 버전 근거는 `scripts/specs-network.js` |
| `network.json` | 요청을 보내는 곳이나 앱이 여는 포트를 추가할 때 | 규격의 각 `sources`와 `scripts/specs-network.js`의 접속 표 |
| `sbom.cdx.json` | 배포본의 Electron과 의존성을 확인할 때 | `package.json`, `package-lock.json`, Electron 패키지 정보 |

JSON 검사는 `require('./scripts/specs-validate').validate(schema, value)`로도 부를 수 있습니다. 반환값은 오류 문장 목록이며 빈 목록이면 통과입니다. 연결의 중복 이름, 경로 겹침, 인증 조건은 이 검사기로 확인합니다. 정책 수치의 `x-cemong-appliedRange`는 앱이 값을 적용할 때 보정하는 범위입니다. `x-cemong-sources`가 바뀌면 해당 스키마도 코드 변경에 맞는지 살펴봅니다.

`sbom.cdx.json`의 설명은 CycloneDX 형식에 맞춰 파일 첫 부분의 `metadata.component.description`에 둡니다.
