# 사내 연결 안내 (API · MCP)

CE몽에 사내 REST API와 MCP 서버를 붙이는 법입니다. 코드를 고칠 필요 없이 **연결 파일(connections.json)**만 고치면 됩니다. 예시 주소는 모두 `*.example.internal`이며, 실제 주소는 팀 안내를 따르세요.

## 연결 파일은 두 개입니다 (둘 다 선택)

| 파일 | 위치 | 누가 만드나 |
|---|---|---|
| 팀 파일 | `policy.json` 옆 (앱 폴더 또는 배포본 폴더) | 팀장 |
| 내 파일 | 앱 데이터 폴더의 `connections.json` (`%APPDATA%\CEmong`) | 나 |

- 설정 → **사내 연결 (API · MCP)** → **연결 파일 열기**를 누르면 내 파일이 없을 때 예시와 함께 새로 만들어집니다. 파일 모양은 배포본의 `connections.example.json`과 같습니다.
- 파일을 고쳤으면 같은 카드의 **다시 읽기**를 누릅니다. 한 항목이 틀려도 나머지는 그대로 읽히고, 틀린 항목은 카드 맨 위에 뜹니다.
- **비밀값(키·암호)은 파일에 넣지 않습니다.** 파일에는 `{secret}`라고만 적고, 진짜 값은 설정 화면의 비밀 칸에 넣습니다. 비밀은 Windows 암호화 저장소에만 저장되고 화면에 다시 보이지 않습니다.

## MCP 서버 5분에 붙이기

1. 설정 → **사내 연결 (API · MCP)** → **연결 파일 열기**.
2. 파일의 `mcp` 배열에 항목을 하나 추가합니다.

   ```json
   { "schema": 1,
     "mcp": [
       { "id": "wiki", "label": "사내 위키", "url": "https://mcp.example.internal/mcp",
         "auth": { "type": "bearer" },
         "tools": { "search": "read", "create_page": "write", "delete_page": "off" } }
     ] }
   ```

3. **다시 읽기** → 목록에 "사내 위키"가 뜨는지 확인합니다.
4. 팀 연결은 기본으로 켜져 있습니다. 내 파일에 넣은 연결은 대상을 확인하는 알림이 뜨면 읽고 **네, 켤래**를 누릅니다.
5. **연결 확인**을 눌러 "도구 N개"가 나오면 끝입니다. `auth.type`이 `bearer`·`header`·`basic`이면 비밀이 필요하니 비밀 칸에 값을 넣고 저장합니다.

`tools`에 적는 값이 각 도구의 위험 분류입니다. 적지 않으면 "분류 안 됨"이 되고, 안전하게 **매번 물어보게** 됩니다. stdio 방식(내 PC 프로그램)은 `command`와 `args`를 씁니다.

## REST API 10분에 붙이기 (API 문서만 있으면)

API 문서에서 네 가지만 찾으면 됩니다.

1. **기본 주소**: 문서의 base URL (예: `https://issue.example.internal/api/v1`)
2. **인증 방식**: API 키 헤더 이름인지, Bearer인지, 계정(basic)인지
3. **경로·방식·필수 항목**: 쓸 기능의 메서드(GET/POST), 경로, 필수 파라미터
4. **응답 모양**: 목록이 어느 필드에 들어 있나 (`pick`)

그리고 파일의 `api` 배열에 도구를 하나씩 적습니다. 아래는 "이슈 검색 + 이슈에 댓글" 두 도구 예시입니다.

```json
{ "schema": 1,
  "api": [
    { "id": "issue", "label": "사내 이슈 시스템",
      "baseUrl": "https://issue.example.internal/api/v1",
      "auth": { "type": "header", "header": "X-Api-Key" },
      "tools": [
        { "name": "search", "description": "이슈를 검색한다", "risk": "read", "method": "GET", "path": "/issues",
          "query": { "q": "{keyword}", "limit": "{limit}" },
          "parameters": { "type": "object", "properties": { "keyword": { "type": "string" }, "limit": { "type": "integer" } }, "required": ["keyword"] },
          "pick": "items" },
        { "name": "comment", "description": "이슈에 댓글을 단다", "risk": "external", "method": "POST", "path": "/issues/{id}/comments",
          "body": { "text": "{text}" },
          "parameters": { "type": "object", "properties": { "id": { "type": "string" }, "text": { "type": "string" } }, "required": ["id", "text"] },
          "confirm": "id" } ] } ] }
```

규칙:

- `{keyword}`처럼 중괄호가 CE몽이 대화에서 채워 넣는 자리입니다. `parameters`에 이름과 형을 적어 둡니다. 경로의 `{id}`는 주소에 안전하게 인코딩되어 들어갑니다.
- 응답에서 목록만 골라 쓸 때 `pick`(예: `"items"`)을 씁니다.
- 댓글·발송처럼 밖으로 나가는 기능은 `risk`를 `external`로 두어 **매번 승인**받게 하고, `confirm`에 확인할 필드(예: `"id"`)를 적으면 보낸 뒤 결과까지 확인합니다.
- 요청은 `baseUrl`의 주소와 경로 안에서만 나갑니다.

## OpenCode 설정에 쓰던 MCP 블록 붙여넣기

이미 OpenCode(또는 비슷한 도구) 설정에 쓰던 아래 두 모양도 그대로 붙여 넣으면 됩니다.

```json
{ "mcp": { "wiki": { "type": "remote", "url": "https://mcp.example.internal/mcp", "headers": {} },
           "x": { "type": "local", "command": ["a.exe", "b"], "environment": {} } } }
```

```json
{ "mcpServers": { "x": { "command": "a.exe", "args": [], "env": {} },
                  "y": { "url": "https://mcp.example.internal/mcp" } } }
```

주의: 안에 키·토큰처럼 보이는 값이 적혀 있으면 **저장되지 않습니다.** 그 항목은 "비밀 필요" 상태가 되니, 값을 지운 뒤 붙여 넣고 설정 화면의 비밀 칸에 직접 넣어 주세요.

## 위험 분류(risk) 규칙

| risk | 뜻 | CE몽의 행동 |
|---|---|---|
| `read` | 읽기만 | 묻지 않고 실행 |
| `write` | 뭔가를 만들거나 바꿈 | 매번 물어봄 |
| `external` | 밖으로 내보냄 (발송·게시) | 매번 물어봄 |
| `off` | 끔 | 도구가 아예 안 뜸 |
| (적지 않음) | 분류 안 됨 | 매번 물어봄 (안전 쪽) |

- 분류는 **연결 파일만** 할 수 있습니다. 서버가 보내는 힌트(readOnlyHint 등)는 참고 정보일 뿐 승인을 바꾸지 않습니다. API 도구는 GET이라도 `risk: "read"`를 명시해야만 읽기입니다.
- 내 파일의 연결은 켤 때 대상(주소 또는 명령 전체)을 보여주고 동의를 받습니다. 파일을 고치면 정의가 바뀐 것으로 보고 다시 동의받습니다.
- 설정 → **볼 수 있는 것**의 "사내 연결 도구"를 끄면 연결 파일에 뭐가 있어도 도구를 쓰지 않습니다.

## 문제가 생기면

| 증상 | 해 보기 |
|---|---|
| 목록이 비어 있음 | 파일이 올바른 JSON인지, **다시 읽기**를 눌렀는지 |
| 카드 맨 위에 오류 줄 | 그 항목의 이름과 칸을 확인하세요. 나머지는 정상 동작합니다 |
| "비밀 필요" 배지 | 그 연결의 비밀 칸에 값을 넣고 저장 |
| 연결 확인 실패 | 같은 카드의 **연결 확인** → 안 되면 설정 → **진단** → **지금 점검** → **결과 복사** 해서 팀장에게 |
| 도구가 안 보임 | `tools`에서 `off`로 두지 않았는지, 설정 → 볼 수 있는 것의 "사내 연결 도구"가 켜져 있는지 |
| 401/403 | 키 만료 또는 권한 없음. 비밀 칸에 새 키 |
| 시간 초과 | 사내 프록시·인증서 확인. 진단 결과를 팀장에게 |

## 코딩 에이전트에게 시키기

API 문서를 위 JSON으로 바꾸는 일은 코딩 에이전트가 잘합니다. 프롬프트 예시:

> docs/INTEGRATIONS.md를 읽고, 아래 API 문서를 connections.json 항목으로 바꿔 줘. 문서에 없는 값은 지어내지 말고 나한테 물어봐.

코딩 에이전트가 반드시 사람에게 물어야 할 것:

1. 정확한 기본 주소(baseUrl)
2. 인증 방식(헤더 이름, Bearer, 계정)과 키를 어디서 받는지
3. 각 기능이 읽기인지 쓰기인지 → `risk`
4. 목록 응답에서 배열이 어느 필드인지 → `pick`
5. 시크릿 값은 파일에 넣지 않고 설정 화면의 비밀 칸에 넣으라는 안내

완성한 JSON은 반드시 사람이 확인하고, **키·비밀이 지워졌는지** 검사한 뒤에 파일로 저장합니다.
