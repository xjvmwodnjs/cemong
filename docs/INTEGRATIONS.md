# 사내 연결 안내 (API · MCP)

> 처음 붙일 때는 이 문서보다 [맞춤 안내서](ALIGN.md)가 빠릅니다. 맞춤표에 주소와 로그인 방식을 적고 API 문서(JSON)를 넣으면 아래의 연결 파일이 만들어집니다. 이 문서는 만들어진 것을 다듬거나, 말로 된 설명서만 있을 때 직접 적는 법입니다.

CE몽에 사내 REST API와 MCP 서버를 붙이는 법입니다. 코드를 고칠 필요 없이 **연결 파일(connections.json)**만 고치면 됩니다. 예시 주소는 모두 `*.example.internal`이며, 실제 주소는 팀 안내를 따르세요.

## 먼저 고르기

| 시스템 | 잇는 법 |
|---|---|
| 사람마다 볼 수 있는 것이 다름(내 메일, 내 일정) | 이 문서. 각자의 PC에 잇습니다 |
| 열쇠 하나로 모두가 같은 것을 봄(공지, 규격, 용어) | 서버에서 한 번만 잇습니다. 사람들은 할 일이 없습니다([RELAY.md](RELAY.md)) |
| API도 MCP도 없고 화면만 있음 | 이을 것이 없습니다. 주소를 말하면 뒤에서 다녀옵니다([WEB.md](WEB.md)) |
| 과제와 VOC를 쌓는 업무 시스템 | 여기서 도구를 잇고, 칸을 맞추는 것은 [CRM.md](CRM.md) |

## 연결 파일은 두 개입니다 (둘 다 선택)

| 파일 | 위치 | 누가 만드나 |
|---|---|---|
| 팀 파일 | `policy.json` 옆 (앱 폴더 또는 배포본 폴더) | 팀장 |
| 내 파일 | 앱 데이터 폴더의 `connections.json` (`%APPDATA%\CEmong`) | 나 |

- 파일 크기는 최대 2MB이며 `schema`는 `1`(또는 생략)이어야 합니다. 같은 `id`는 팀 파일과 내 파일을 통틀어 한 번만 쓸 수 있습니다(대소문자 구분 없이 소문자로 정리).
- 설정 → **사내 연결 (API · MCP)** → **연결 파일 열기**를 누르면 내 파일이 없을 때 기본 틀(`{"schema":1,"mcp":[],"api":[]}`)이 새로 만들어집니다. 예시 모양은 배포본의 `connections.example.json`(연습용은 `connections.fake.json`)을 참고하세요.
- 파일을 고쳤으면 같은 카드의 **다시 읽기**를 누릅니다. 한 항목이 틀려도 나머지는 그대로 읽히고, 틀린 항목은 카드 맨 위에 뜹니다.
- **비밀값(키·토큰·암호)은 파일에 넣지 않습니다.** `auth`, `secretHeaders`, `secretEnv`, 또는 값 자리에 `"{secret}"`만 적어 두면 설정 화면에 비밀값마다 입력 칸이 따로 생깁니다. 진짜 값은 그 칸으로만 넣으며 Windows 암호화 저장소에만 저장되고 화면에 다시 보이지 않습니다.

## 가짜 서버로 먼저 연습하기

연습용 서버는 두 가지입니다. **`practice.cmd`**는 로그인 방식이 저마다 다른 회사(키, 회사 로그인, 토큰 발급, 웹 로그인)를 켜고 맞춤표부터 물어보기까지 한 바퀴를 돕니다. 처음이면 이것부터 합니다(`practice.cmd open`이면 직접 눌러 봅니다). 아래의 `fake-corp.cmd`는 연결 파일을 손으로 고치거나 오류 문구, 자동으로 가져오기를 시험할 때 씁니다.

실제 사내 서버에 붙이기 전에 내 PC 안에서만 도는 연습용 서버(`scripts/fake-corp.js`)로 연결·조회·쓰기 승인·오류 문구를 전부 시험해 볼 수 있습니다. 서버는 `127.0.0.1`에만 열리고 모든 데이터는 메모리에만 남습니다.

1. 개발 키트 폴더에서 `fake-corp.cmd`를 더블클릭해 연습 서버를 켭니다. (Node가 설치돼 있으면 아래 명령도 같아요.)

   ```powershell
   npm run fake-corp
   ```

   화면에 `http://127.0.0.1:43100`(REST `/api/v1`, MCP `/mcp`, OAuth MCP `/mcp-oauth`, 연습 OAuth `/oauth`)과 **연습용 Bearer 토큰**이 출력됩니다.
2. 설정 → **사내 연결 (API · MCP)** → **연결 파일 열기**로 `connections.json`을 열고, 배포본의 `connections.fake.json` 내용을 복사해 붙여 넣습니다.
3. 설정 화면에서 **다시 읽기**를 누르면 `연습 이슈 API`, `연습 위키 MCP`, `연습 SSO 위키 MCP`가 나타납니다.
4. 각 연결을 켜고(내 파일이므로 대상 확인에서 **네, 켤래**), Bearer 연결은 비밀 칸에 1단계에서 출력된 토큰을 넣어 **비밀 저장**을 누릅니다.
   - `연습 SSO 위키 MCP`는 비밀 칸 대신 **로그인** 단추가 뜹니다. **로그인**을 누르면 기본 브라우저에 연습용 사내 로그인 화면이 열리고, **연습 계정으로 로그인**을 누르면 자동으로 CE몽에 돌아와 연결됩니다.
5. **연결 확인**을 누르면:
   - `연습 이슈 API`: `/health`로 확인되어 "연결됐어."와 마지막 확인 시각이 뜹니다. GET 목록·상세, POST 검색(`risk: "read"`), EUC-KR 한글 공지, 댓글 등록(`risk: "external"`, 매번 승인), 401/500/느린 응답 경로까지 들어 있습니다.
   - `연습 위키 MCP` / `연습 SSO 위키 MCP`: 조회 도구 2개(`wiki_search`, `wiki_get`), 분류 안 된 쓰기 도구 1개(`memo_create` → 안전하게 `external` 승인), 그리고 형식이 낯선 도구 1개(`broken_schema_tool`)가 건너뛰어져 카드 안내(`note`)에 표시됩니다.

6. **자동으로 가져오기도 연습할 수 있습니다.** `연습 이슈 API`를 켠 뒤 같은 화면의 **자동으로 가져오기**에서 `연습 메일`과 `연습 일정`을 켭니다. 어제부터 온 메일 25통이 두 번에 나눠 들어오고, 서버를 켜 두면 4분마다 한 통씩 새로 옵니다. 회의 하나는 서버를 켠 지 20분 뒤에 시작하므로 "메일에서 할 일 뽑기", "미팅 준비" 같은 비서 기능이 실제로 움직이는 것을 볼 수 있습니다. 사내 메일 연결 승인을 기다리는 동안 먼저 써 보고, 끝나면 자료 목록에서 연습 메일을 지웁니다.

## MCP 서버 5분에 붙이기

1. 설정 → **사내 연결 (API · MCP)** → **연결 파일 열기**.
2. 파일의 `mcp` 배열에 항목을 하나 추가합니다. 원격 서버는 `url`(Streamable HTTP 및 구형 HTTP+SSE 자동 지원), 내 PC 실행 프로그램(stdio)은 `command`와 `args`를 씁니다(`url`과 `command`는 둘 중 하나만 지정).

   ```json
   {
     "schema": 1,
     "mcp": [
       {
         "id": "wiki",
         "label": "사내 위키",
         "url": "https://mcp.example.internal/mcp",
         "timeoutSec": 20,
         "auth": { "type": "bearer" },
         "headers": { "X-Client": "cemong" },
         "tools": { "search": "read", "create_page": "write", "delete_page": "off" }
       },
       {
         "id": "local1",
         "label": "내 PC 도구",
         "command": "C:\\tools\\server.exe",
         "args": ["--stdio"],
         "env": { "LOG_LEVEL": "info" },
         "secretEnv": ["API_TOKEN"]
       }
     ]
   }
   ```

3. **다시 읽기** → 목록에 "사내 위키"가 뜨는지 확인합니다.
4. 팀 연결은 기본으로 켜져 있습니다. 내 파일에 넣은 연결은 대상을 확인하는 알림이 뜨면 읽고 **네, 켤래**를 누릅니다.
5. 비밀값이 필요한 항목은 각 비밀 칸에 값을 넣고 **비밀 저장**을 누릅니다.
6. **연결 확인**을 눌러 "도구 N개"와 마지막 확인 결과가 나오면 끝입니다. 형식이 맞지 않는 도구는 자동으로 건너뛰고 카드의 안내 줄(`note`)에 표시됩니다.

stdio 실행 프로그램(`command`) 규칙:
- `.exe` 파일이거나 `node`·`python`의 절대 경로만 허용됩니다(셸 없이 직접 실행).
- stdio에는 `auth`, `headers`, `secretHeaders`를 쓸 수 없으며, 대신 `env`(일반 환경 변수)와 `secretEnv`(비밀 환경 변수)를 씁니다.
- `PATH`, `COMSPEC`, `SYSTEMROOT`, `WINDIR`, `NODE_OPTIONS`, `ELECTRON_RUN_AS_NODE`, `LD_PRELOAD` 같은 시스템·실행기 환경 변수는 덮어쓸 수 없습니다.

## 회사 계정 로그인(OAuth / SSO) — 원격 MCP · REST API

표준 OAuth 2.1(Authorization Code + PKCE S256)을 지원하는 원격 MCP 서버와 REST API(Microsoft Entra ID, ADFS 등 포함)는 API 키 대신 회사 계정으로 로그인할 수 있습니다.

```json
{
  "schema": 1,
  "mcp": [
    {
      "id": "sso_wiki",
      "label": "사내 SSO 위키",
      "url": "https://sso-mcp.example.internal/mcp",
      "timeoutSec": 20,
      "auth": {
        "type": "oauth",
        "clientId": "cemong-mcp-client",
        "scopes": ["mcp:read"],
        "authServer": "https://sso.example.internal"
      },
      "tools": { "search": "read", "create_page": "write" }
    }
  ],
  "api": [
    {
      "id": "entra_api",
      "label": "사내 Entra API",
      "baseUrl": "https://entra-api.example.internal/v1",
      "test": "/health",
      "auth": {
        "type": "oauth",
        "authServer": "https://login.example.internal/tenant-id/v2.0",
        "clientId": "cemong-api-client",
        "scopes": ["api.read"],
        "pkce": "assume",
        "resource": false,
        "redirectHost": "localhost"
      },
      "tools": [
        { "name": "list", "description": "항목 조회", "risk": "read", "method": "GET", "path": "/items", "pick": "items" }
      ]
    }
  ]
}
```

동작과 보안 규칙:
- **원격 MCP**는 `clientId`, `scopes`, `authServer`가 모두 선택 항목입니다. `clientId`가 없으면 동적 클라이언트 등록(RFC 7591)을 시도하고, 서버가 지원하지 않으면 **"관리자에게 clientId를 받아 줘"**라고 안내합니다.
- **REST API**는 보호 자원 메타데이터를 찾지 않고 `authServer`, `clientId`, `scopes`(1개 이상)를 모두 직접 적습니다. 토큰 갱신·401 한 번 재시도·쓰기 요청 불확실 안내·재로그인 안내는 MCP와 같은 절차로 동작합니다. `clientSecret`이나 토큰은 파일에 적지 않습니다.
- **Entra ID · ADFS 호환 옵션**:
  - `"pkce": "assume"`: Entra 공개 메타데이터처럼 `code_challenge_methods_supported` 항목이 빠져 있을 때만 진행합니다(`authServer`를 직접 적었을 때만 허용). 요청에는 언제나 S256 PKCE를 보내며, 메타데이터에 목록이 있는데 `S256`이 빠져 있으면 여전히 거절합니다.
  - `"resource": false`: Entra v2처럼 `resource` 인자를 받지 않는 서버에서 인가·교환·갱신 요청의 `resource`를 뺍니다(`authServer`를 직접 적었을 때만 허용).
  - `"redirectHost": "localhost"`(기본 `127.0.0.1`): 리다이렉트 주소 문자열만 `http://localhost:<포트>/callback`으로 바꾸며, 실제 콜백 수신은 여전히 루프백(`127.0.0.1`)에서만 받습니다.
  - `"redirectPort": 43210`: 로그인 서버에 돌아올 주소를 **포트까지** 등록했을 때만 적습니다(1024~65535). 안 적으면 그때그때 남는 포트를 씁니다. 다른 프로그램이 그 포트를 쓰고 있으면 알려 주고 멈춥니다. 맞춤표에서는 "돌아올 주소"에 등록한 주소를 그대로 적습니다.
  - `/common`, `/organizations` 같은 여러 테넌트 주소는 메타데이터 `issuer`에 `{tenantid}`가 와서 거절됩니다. 회사 테넌트 ID가 들어간 주소를 적어 주세요.
- 대상 서버와 인증 서버는 **`https://`만** 허용됩니다(`http://`는 내 PC 연습 서버 `127.0.0.1`·`localhost`·`[::1]`만 예외).
- 인증 서버도 팀 정책의 허용 목록(`connections.allowedHosts`)을 통과해야 하며, 연결 서버와 인증 서버 주소가 다르면 로그인 전에 인증 주소를 보여 주고 동의를 받습니다.
- 로그인은 사용자가 연결 카드의 **로그인** 단추를 눌렀을 때만 시작합니다(저절로 브라우저를 열지 않음). 앱 안에 로그인 창을 띄우지 않고 **Windows 기본 브라우저**만 열며, 5분 제한으로 콜백을 한 번만 받고 포트를 닫습니다.
- 받은 토큰과 동적 등록 `client_secret`은 Windows 암호화 저장소(DPAPI)에 연결 주소와 인증 서버 주소에 묶어 보관합니다. `id_token`·`access_token` 안의 이름·메일 같은 개인정보는 읽거나 저장하지 않습니다.
- 토큰·비밀값은 모델·화면·로그·진단 보고서에 나오지 않으며, 리다이렉트를 따라 다른 주소로 보내지 않습니다.

## Windows 자동 로그인(Kerberos / NTLM) — 원격 MCP · REST API

사내 Active Directory(AD) 환경의 Kerberos / NTLM(Negotiate) 인증을 쓰는 원격 MCP와 REST API는 `"auth": { "type": "windows" }`로 연결할 수 있습니다.

```json
{
  "schema": 1,
  "api": [
    {
      "id": "ad_portal",
      "label": "사내 Windows 자동 로그인 API",
      "baseUrl": "https://portal.example.internal/api/v1",
      "test": "/health",
      "auth": { "type": "windows" },
      "tools": [
        { "name": "list", "description": "공지 조회", "risk": "read", "method": "GET", "path": "/notices", "pick": "items" }
      ]
    }
  ]
}
```

규칙:
- 현재 PC의 Windows 로그인 정보로 자동 인증합니다. 아이디·비밀번호를 묻거나 읽거나 저장하지 않습니다.
- **`https://`만** 허용됩니다(`http://`는 내 PC 시험 주소 `127.0.0.1`·`localhost`·`[::1]`만 예외). stdio 실행 프로그램에는 쓸 수 없습니다.
- 서버 주소(포트까지)마다 따로 만든 비저장 세션에서 동작하며, 한 서버의 로그인 쿠키가 다른 서버나 다른 포트로 가지 않습니다. **켜져 있고 팀 정책을 통과한 windows 연결의 호스트 이름만** NTLM/Negotiate 허용 목록에 올립니다(와일드카드 금지). 연결을 끄거나 설정·정책이 바뀌면 즉시 목록에서 빼고 인증 캐시와 쿠키를 비웁니다. 쿠키는 다음 실행에 남지 않으며 리다이렉트는 따르지 않습니다.

## 토큰 발급 — REST API · 원격 MCP

아이디와 비밀값을 보내면 잠깐 쓰는 토큰을 주는 서버(OAuth의 client credentials, 사내 API 게이트웨이)에 씁니다. 사람이 로그인 화면을 거치지 않습니다.

```json
{
  "id": "token_api",
  "label": "사내 토큰 발급형 API",
  "baseUrl": "https://gateway.example.internal/hr/v1",
  "test": "/health",
  "auth": { "type": "token", "tokenUrl": "https://sso.example.internal/oauth/token", "scope": "read" },
  "headers": { "X-Request-Id": "{uuid}" },
  "tools": [ { "name": "list", "description": "항목 목록을 조회한다", "risk": "read", "method": "GET", "path": "/items" } ]
}
```

| `auth`의 칸 | 뜻 | 안 적으면 |
|---|---|---|
| `tokenUrl` | 토큰을 받는 주소(https) | 꼭 적음 |
| `send` | 보내는 모양. `form`, `json`, `basic`(아이디와 비밀값을 헤더로) | `form` |
| `clientId` | 아이디가 공개된 값이면 여기에. 비밀이면 적지 않음 | 설정에 "토큰 받을 아이디" 칸이 생김 |
| `scope` | 권한 이름 | 보내지 않음 |
| `body` | 표준과 다른 서버일 때 보낼 값을 직접. 값 자리에 `{id}`, `{secret}` | `grant_type`, `client_id`, `client_secret`, `scope` |
| `pick`, `expiresPick` | 답에서 토큰과 남은 초가 있는 자리 | `access_token`, `expires_in` |
| `ttlSec` | 답에 남은 초가 없을 때 쓸 값(30~86400) | 서버의 답을 따름 |
| `header`, `prefix` | 토큰을 싣는 헤더와 앞에 붙는 말 | `Authorization`, `Bearer ` |

- 비밀값은 설정 → 사내 연결의 "토큰 받을 비밀값" 칸에 넣습니다. 파일에는 `{secret}` 자리만 적습니다.
- 토큰은 메모리에만 있고 만료 30초 전에 새로 받습니다. 여러 요청이 겹쳐도 한 번만 받고, 실패하면 5초 쉰 뒤에 다시 합니다.
- 토큰 서버의 주소도 허용 목록(`connections.allowedHosts`)에 있어야 합니다.
- 늘 달라야 하는 요청 번호는 `headers`에 `{uuid}`로 적습니다. 부를 때마다 새 번호가 들어갑니다. 이것은 다른 로그인 방식에서도 됩니다.

## 웹 로그인 — REST API(읽기만)

토큰도 키도 없고 브라우저 화면으로만 들어가는 시스템(SAML, 포털)에 씁니다. 연결 카드의 **로그인**을 누르면 앱 안에 회사 로그인 창이 뜨고, 본인이 로그인하면 그 연결의 조회에만 씁니다. 보안 담당의 확인이 먼저입니다(`docs/SECURITY.md` 2-2절).

```json
{
  "id": "old_portal",
  "label": "웹 화면으로만 로그인되는 포털",
  "baseUrl": "https://old-portal.example.internal",
  "test": "/api/me",
  "auth": { "type": "web", "start": "/", "loginServers": ["https://sso.example.internal"] },
  "tools": [ { "name": "notices", "description": "공지 목록을 조회한다", "risk": "read", "method": "GET", "path": "/api/notices" } ]
}
```

- `test`는 꼭 적습니다. 로그인했을 때만 **JSON**을 주는 읽기 주소여야 합니다. 이것으로 로그인이 됐는지 정합니다.
- `loginServers`에는 로그인하면서 거치는 서버를 8곳까지 적습니다. 빠진 곳이 있으면 창을 닫았을 때 막힌 주소를 알려 줍니다. 회사 로그인 서버가 맞는지 확인하고 더합니다.
- `start`는 로그인을 시작할 화면입니다. 안 적으면 `/`입니다.
- 도구는 `GET`과 `HEAD`의 읽기만 됩니다. 원격 MCP와 사내 LLM API에는 쓸 수 없습니다.
- 회사 PC에서 저절로 로그인되면 창이 보이지 않고 끝납니다. 앱을 끄면 로그인도 지워집니다.

## 사내 LLM API — OpenCode 대신 대화하기

OpenCode를 불러 쓸 수 없는 팀이 씁니다. OpenAI의 `chat/completions` 모양이고 답을 조금씩 흘려 주는(SSE) API면 됩니다.

```json
{
  "id": "llm",
  "label": "사내 LLM API",
  "for": "llm",
  "baseUrl": "https://llm.example.internal/v1",
  "model": "모델-이름",
  "perMinute": 10,
  "auth": { "type": "token", "tokenUrl": "https://sso.example.internal/oauth/token", "scope": "llm" },
  "headers": { "X-Request-Id": "{uuid}" }
}
```

- 로그인은 웹 로그인만 빼고 모두 됩니다. `tools`는 적지 않습니다.
- `chatPath`는 주소 뒤에 붙는 길이 `/chat/completions`가 아닐 때만 적습니다.
- `perMinute`는 **이 PC에서** 1분에 부를 횟수입니다. 넘으면 기다렸다가 보냅니다. 한도가 팀 전체의 것이면 사람 수로 나눈 값을 적습니다.
- `body`에는 늘 함께 보낼 값(예: `{ "temperature": 0.3 }`)을 적습니다. `model`, `messages`, `stream`, `tools`, `tool_choice`는 앱이 채웁니다.
- 이 연결을 켜는 것만으로는 바뀌지 않습니다. 맞춤표의 "이 AI로 대화하기 = 예"(또는 `policy.json`의 `defaults.engine.kind: "api"`)여야 이 API로 대화합니다.
- 도구 부르기를 받지 않는 서버면 글로 도구를 부르는 방식으로 스스로 바꿉니다.
- 키를 넣거나 로그인한 뒤 앱을 끄고 `work.cmd try llm`을 하면 짧은 답, 도구 부르기, 도구 결과를 받고 이어 말하기, 멈추기가 되는지 봅니다. 이 API를 네 번 부릅니다. `landing.cmd --ai`도 같은 것을 봅니다.

## 이미지 모델 — 그림을 보는 모델이 따로일 때

그림 속 **글자**는 이미지 모델이 없어도 이 PC의 Windows 글자 인식으로 읽습니다. 이미지 모델을 연결하면 그래프의 경향, 사진 속 상태, 도식처럼 글자가 아닌 것도 읽습니다. 게이트웨이의 모양에 따라 넷 가운데 하나입니다.

| 우리 회사는 | 맞춤표에 | `connections.json`에 |
|---|---|---|
| 게이트웨이 하나에 글 모델과 이미지 모델이 따로 | [연결 사내 LLM API] `이미지 모델`에 그 이름 | `for: "llm"` 연결에 `"imageModel": "이름"` |
| 글 모델이 그림도 봄(멀티모달) | `이미지 모델`에 `모델`과 같은 이름 | `imageModel`에 `model`과 같은 이름 |
| 이미지 모델의 주소까지 다름 | `이미지 모델 주소`도 적음 | `"for": "vision"` 연결을 하나 더. `model`에 이미지 모델 이름 |
| 이미지 모델이 사내 OpenCode 안에 있음 | [사내 AI] `이미지 모델`에 `제공자/모델` | `policy.json`의 `defaults.opencode.imageModel` |

- **대화는 OpenCode로 하고 그림만 게이트웨이로 보내도 됩니다.** [연결 사내 LLM API]를 채우고 "이 AI로 대화하기"는 비워 둡니다.
- 아무것도 안 적으면 지금 대화하는 모델에 숫자가 적힌 시험 그림을 한 번 보여 보고, 맞게 읽을 때만 그 모델에 그림을 보냅니다. 그림을 못 보는 모델은 못 봤다고 하지 않고 지어내기 때문입니다.
- 확인: 비밀 칸을 채운 뒤 설정 → 사내 AI의 **그림 시험**, 또는 앱을 끄고 `work.cmd try image`. 숫자와 도형이 든 시험 그림을 한 장 보내고, 숫자를 맞게 읽었는지까지 봅니다. `landing.cmd --ai`도 같은 것을 봅니다.

**그림을 보내는 모양**은 서버마다 다릅니다. 안 적으면(`auto`) 아래를 차례로 보내 보고 되는 것을 기억합니다. 정해져 있으면 `imageStyle`(맞춤표의 "그림 보내는 모양")에 적습니다.

| `imageStyle` | 모양 | 보내는 길 |
|---|---|---|
| `openai` | `{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,…"}}` | `chatPath` |
| `openai-flat` | `{"type":"image_url","image_url":"data:image/jpeg;base64,…"}` | `chatPath` |
| `anthropic` | `{"type":"image","source":{"type":"base64",…}}` | `/messages`(정했을 때) |
| `ollama` | `"images": ["base64"]` | `/api/chat`(정했을 때) |

넷 다 아니면 담당자에게 받은 **요청 예시(JSON)** 를 그대로 옮기고 자리만 바꿉니다. `{image}`는 base64, `{dataUrl}`은 앞머리(`data:image/jpeg;base64,`)가 붙은 것, `{prompt}`는 물음, `{model}`은 모델 이름입니다. 답이 든 자리는 `imageAnswer`에 점으로 이어 적습니다.

```json
{
  "id": "llm", "label": "사내 LLM API", "for": "llm",
  "baseUrl": "https://llm.example.internal/v1", "model": "글-모델",
  "imageModel": "이미지-모델", "imagePath": "/vision/ask",
  "imageBody": { "model": "{model}", "inputs": { "picture": "{image}", "question": "{prompt}" } },
  "imageAnswer": "data.result.0.text",
  "auth": { "type": "bearer" }
}
```

- 보내는 그림은 긴 변 1568점의 JPEG이고 보통 0.1~0.6MB입니다. 게이트웨이의 요청 크기 제한이 1MB보다 커야 합니다(413이 오면 이것입니다).
- 파일 하나에서 8장까지만 이미지 모델에 보냅니다. 1분 횟수(`perMinute`)도 함께 셉니다. 나머지 쪽은 글자만 읽습니다(20쪽까지).
- 이름·연락처·번호가 보이는 줄은 까맣게 칠한 뒤 보내고, 급여 명세서 같은 사적인 서류는 보내지 않습니다. 글자 인식을 쓸 수 없는 PC에서는 가릴 곳을 모르므로 아예 보내지 않습니다(`docs/PRIVACY.md`).
- 이미지 모델에 전혀 보내지 않으려면 `policy.json`의 `locked`에 `"pictures": { "show": false }`를 둡니다.

### 안 되는 것과 대안 (사내 전용 인증)

아래는 CE몽 안에 만들지 않습니다.

- **브라우저에 있는 쿠키를 복사하거나 화면을 긁어 오는 것**. 화면으로만 들어가는 시스템은 위의 웹 로그인으로 본인이 로그인합니다.
- **웹 로그인으로 쓰기**(등록, 수정, 보내기)
- **클라이언트 인증서(.pfx) 기반 상호 TLS(mTLS) 전용 커스텀 프로토콜**

**대안 — 직접 실행형(stdio) MCP로 감싸기:**
- 사내 인증을 처리할 수 있는 사내 도구·래퍼 프로그램(`.exe` 또는 로컬 `node`/`python` 스크립트)을 **직접 실행형(stdio) MCP**(`command` + `args`)로 연결하세요.
- 이렇게 감싸면 인증 절차는 사내 래퍼가 담당하고, CE몽은 도구 목록·위험 분류(`tools`)·승인 카드·가림 규칙을 그대로 적용할 수 있습니다.

## REST API 10분에 붙이기 (API 문서만 있으면)

API 문서에서 네 가지만 찾으면 됩니다.

1. **기본 주소**: 문서의 base URL (예: `https://issue.example.internal/api/v1`)
2. **인증 방식**: `auth`(`none` / `bearer` / `basic` / `header`)와 추가 고정 헤더(`headers`), 추가 비밀 헤더(`secretHeaders`)
3. **경로·방식·필수 항목**: 쓸 기능의 메서드(`GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`), 경로, `query` 또는 `body`, `parameters`
4. **응답 모양**: 목록이 어느 필드에 들어 있나(`pick`), 쓰기 성공 확인 필드(`confirm`), 연결 확인용 경로(`test`)

아래는 목록 조회(GET) + 검색(POST 읽기) + 댓글 등록(POST 쓰기) 예시입니다.

```json
{
  "schema": 1,
  "api": [
    {
      "id": "issue",
      "label": "사내 이슈 시스템",
      "baseUrl": "https://issue.example.internal/api/v1",
      "test": "/health",
      "timeoutSec": 15,
      "auth": { "type": "header", "header": "X-Api-Key" },
      "headers": { "X-Client": "cemong" },
      "secretHeaders": ["X-Tenant-Key"],
      "tools": [
        {
          "name": "search",
          "description": "조건으로 이슈를 검색한다 (POST 조회)",
          "risk": "read",
          "method": "POST",
          "path": "/issues/search",
          "body": { "keyword": "{keyword}", "limit": "{limit}" },
          "parameters": {
            "type": "object",
            "properties": { "keyword": { "type": "string" }, "limit": { "type": "integer" } },
            "required": ["keyword"]
          },
          "pick": "items"
        },
        {
          "name": "comment",
          "description": "이슈에 댓글을 단다",
          "risk": "external",
          "method": "POST",
          "path": "/issues/{id}/comments",
          "body": { "text": "{text}" },
          "parameters": {
            "type": "object",
            "properties": { "id": { "type": "string" }, "text": { "type": "string" } },
            "required": ["id", "text"]
          },
          "confirm": "id"
        }
      ]
    }
  ]
}
```

규칙:

- `{keyword}`처럼 중괄호가 CE몽이 대화에서 채워 넣는 자리입니다. `parameters`에 이름과 형(`type: "object"`)을 적어 둡니다. 경로의 `{id}`는 안전하게 인코딩되며, 상위 경로(`..`)나 이중 인코딩은 막힙니다.
- `GET`과 `HEAD`에는 `body` 대신 `query`를 씁니다. 도구별 `headers`는 지원하지 않으며, 헤더는 연결 항목의 `auth`·`headers`·`secretHeaders`에 적습니다.
- **POST 조회(`risk: "read"`)**: 사내 검색 API처럼 `POST`지만 데이터를 바꾸지 않는 조회 도구는 `risk: "read"`로 지정할 수 있습니다. `GET`, `HEAD`, `POST`만 `read`가 가능하며, `PUT`, `PATCH`, `DELETE`, `OPTIONS`는 `read`로 둘 수 없습니다.
- **`test` 경로**: `/`로 시작하는 고정 경로(예: `"/health"`)를 적으면 **연결 확인**이 그 경로에 `GET`을 보냅니다. 적지 않으면 `baseUrl`에 `HEAD`를 보내며, 400·404·405 응답은 "서버까지는 닿았어. 실제 도구는 한 번 써 봐야 확실해."로 표시됩니다.
- 대화에서 값이 정해지지 않은 자리(`"{size}"`처럼)는 요청에서 그 칸째 빠집니다. 꼭 있어야 하는 값은 `parameters.required`에 적습니다. 값에 늘 같은 글이 필요하면 `"size": "50"`처럼 중괄호 없이 적습니다.
- 응답에서 특정 필드만 꺼낼 때 `pick`(예: `"items"`, `"data.list"`)을 씁니다. `pick`은 **대화에서 AI가 볼 부분만** 줄입니다. `work.cmd try`, 자동으로 가져오기, 비서 기능은 언제나 응답 전체를 받으므로 "다음 쪽" 표시가 사라지지 않습니다. 쓰기 성공 확인은 `confirm`(예: `"id"`)을 씁니다. 응답의 `Content-Type`에 `charset=euc-kr` 등이 있으면 자동으로 맞춰 읽고, 모르는 문자셋은 UTF-8로 읽습니다.
- 요청은 `baseUrl`의 출처와 경로 안에서만 나가며 리다이렉트는 따르지 않습니다.

## 데이터베이스 읽기 전용 연결 (SQLite · ODBC)

연결 파일의 `db` 목록에 데이터베이스를 적으면, **파일에 미리 정해 둔 조회문만** 도구로 쓸 수 있습니다. 자유로운 SQL 실행 도구는 만들지 않습니다. 도구 이름은 `db_<id>_<조회 이름>`(예: `db_history_recent`)이고 위험 분류는 항상 `read`라 승인 없이 실행됩니다. 결과는 다른 연결과 같이 남이 쓴 글로 취급합니다.

```json
{
  "schema": 1,
  "db": [
    {
      "id": "history",
      "label": "내 PC 이력 DB",
      "type": "sqlite",
      "file": "%APPDATA%\\ExampleTool\\history.db",
      "timeoutSec": 10,
      "queries": [
        {
          "name": "recent",
          "description": "최근 이력을 제목으로 찾는다",
          "sql": "SELECT id, title, updated FROM items WHERE title LIKE '%' || :word || '%' ORDER BY updated DESC",
          "parameters": { "type": "object", "properties": { "word": { "type": "string" } }, "required": ["word"] },
          "limit": 50
        }
      ]
    },
    {
      "id": "erp",
      "label": "사내 업무 DB",
      "type": "odbc",
      "connection": "Driver={ODBC Driver 17 for SQL Server};Server=db.example.internal;Database=Work;Trusted_Connection=Yes",
      "secretConnection": ["UID", "PWD"],
      "queries": [
        {
          "name": "orders",
          "description": "주문 상태를 조회한다",
          "sql": "SELECT TOP 50 no, status FROM orders WHERE customer = :customer",
          "parameters": { "type": "object", "properties": { "customer": { "type": "string" } }, "required": ["customer"] }
        }
      ]
    }
  ]
}
```

필드와 규칙:

- `type`은 `sqlite`(내 PC 파일) 또는 `odbc`(사내 서버) 중 하나입니다.
- **sqlite `file`**: `%APPDATA%`, `%LOCALAPPDATA%`, `%USERPROFILE%` 환경 변수만 펼쳐 쓰는 절대 경로입니다. 확장자는 `.db`·`.sqlite`·`.sqlite3`만 됩니다. 파일이 있는지와 진짜 위치(링크를 푼 곳)는 조회할 때 따로 확인하므로, 드라이브가 끊겨 있어도 앱은 멈추지 않습니다. CE몽 자신의 데이터 폴더(`%APPDATA%\CEmong`) 안에 있는 파일은 거절합니다.
- **odbc `connection`**: 연결 문자열입니다. `UID=`, `PWD=`, `Password=`, `User Id=`처럼 비밀이 되는 키를 여기 직접 적으면 오류가 납니다. `secretConnection`에 **이름만** 적어 두면 설정 화면에 비밀값 칸이 따로 생기고, 값은 Windows 암호화 저장소에만 저장됩니다. `Trusted_Connection=Yes`면 Windows 로그인(AD)이 그대로 쓰입니다.
- 서버를 정하는 키(`Server`, `Address`, `Host`, `DBQ`, `DSN` 등)는 **하나만** 받습니다. 예비 서버로 옮겨 가게 하는 키(`Failover_Partner`, `MULTI_HOST` 등)도 받지 않습니다. 허용 주소 검사를 비켜 가지 못하게 하기 위해서입니다. Oracle은 `DBQ=//서버:1521/서비스`나 DSN 이름으로 적습니다.
- 네트워크 폴더(`\\서버\…`, 그리고 `Z:`처럼 연결해 둔 네트워크 드라이브)의 파일은 쓸 수 없습니다. 팀 정책에 `connections.allowedHosts`가 있으면 ODBC의 `Server`(또는 `DSN`) 이름도 그 목록에 있어야 켤 수 있습니다.
- 아주 큰 정수(긴 번호, Windows 시각값)는 글자로 돌려줍니다.
- **ODBC에는 서버 쪽 읽기 전용 계정이 꼭 필요합니다.** 조회문 안의 함수(예: 번호를 하나 올리는 함수, 사내에서 만든 함수)는 `SELECT`만으로도 값을 바꿀 수 있고, CE몽은 그것을 알아볼 수 없습니다. PostgreSQL·MySQL·Oracle·Tibero에는 읽기 전용으로 바꿔 달라고 먼저 요청하고 어떤 서버든 조회 뒤 되돌리지만, 이것은 덧문입니다. 조회 전용 계정을 받아 쓰세요.
- **`queries[].sql` 검사**: 주석을 뺀 뒤 `SELECT` 또는 `WITH`로 시작하는 **한 문장**만 허용합니다. 세미콜론 뒤에 내용이 있거나 `INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `CREATE`, `ATTACH`, `PRAGMA`, `EXEC`, `MERGE`, `INTO`, `CALL`, `GRANT`, `TRUNCATE` 낱말이 코드에 있으면(문자열 안은 제외) 거절합니다. `:이름` 자리와 `parameters`가 서로 일치해야 합니다. 이 검사는 덧문이고, **진짜 방어는 SQLite를 읽기 전용으로 여는 것**입니다. 쓰기 조회를 넣어도 데이터베이스가 열리지 않아 아무 일도 일어나지 않습니다.
- **결과 크기**: 행은 `limit`(기본 50, 최대 200)까지, 칸 하나는 2,000자, 전체는 100,000자에서 자르고(줄인 칸 끝에 `…(줄임)`), BLOB 값은 `[파일]` 표식으로 바꿉니다. 줄이 더 있으면 AI에게 "전부가 아니다"라고 알려 줍니다. 자동으로 가져오기에서는 본문이 잘리지 않게 칸 20,000자, 전체 2,000,000자까지 받습니다.
- SQLite 파일에 암호가 걸려 있거나 데이터베이스가 아닌 파일이면 **"암호가 걸려 있거나 읽을 수 없는 파일이야"** 안내로 끝납니다. 암호를 풀거나 우회하는 기능은 만들지 않습니다.
- ODBC 조회는 Windows PowerShell 5.1의 `System.Data.Odbc`으로 실행하며, 연결 문자열·SQL·값은 **표준 입력 JSON으로만** 전달해 명령줄에 비밀이 남지 않습니다. 없는 드라이버·서버 문제는 "서버에 연결하지 못했어" 안내로만 표시됩니다.
- 조회마다 데이터베이스를 새로 열어 바로 닫습니다. 그래서 다른 프로그램이 데이터베이스를 쓰는 중에도(WAL 포함) 서로 방해하지 않습니다. 제한 시간은 `timeoutSec`(기본 60초)이며 넘으면 조회를 그 자리에서 멈춥니다.

## 자동으로 가져오기 (메일 · 일정 · 메신저)

읽기 도구가 하나 되면, 그 도구를 정해진 간격으로 불러 CE몽의 자료로 넣을 수 있습니다. `connections.json`의 `sync` 목록에 적습니다. 코드는 고치지 않습니다.

```json
"sync": [
  { "id": "mail", "label": "받은 메일", "kind": "mail", "from": "api_mail_list", "everyMin": 10,
    "args": { "since": "{since}" }, "items": "data.messages",
    "map": { "id": "mailId", "title": "subject", "from": "sender.name", "at": "receivedAt" },
    "detail": { "from": "api_mail_get", "args": { "mailId": "{id}" }, "map": { "text": "body" } } },
  { "id": "calendar", "label": "내 일정", "kind": "event", "from": "api_calendar_list", "everyMin": 30,
    "args": { "start": "{today}", "end": "{nextweek}" }, "items": "events",
    "map": { "id": "id", "title": "subject", "start": "startAt", "end": "endAt", "place": "room", "people": "attendees" } }
]
```

| 칸 | 뜻 |
|---|---|
| `kind` | `mail` 메일, `event` 일정, `chat` 메신저, `text` 그 밖의 글 |
| `from` | 부를 읽기 도구. `api_연결id_도구`, `mcp_연결id_도구`, `db_연결id_조회` |
| `args` | 도구에 넘길 값. `{since}` 지난번 가져온 시각, `{now}` `{today}` `{tomorrow}` `{nextweek}`, `detail`에서는 `{id}`. 날짜 모양이 다른 곳은 아래 표의 끝말을 붙임 |
| `items` | 응답 전체에서 목록이 있는 자리(도구의 `pick`과 상관없이 맨 위부터). 맨 위가 목록이면 적지 않음 |
| `map` | CE몽의 칸 이름 → 결과의 자리. `id`는 꼭 필요하고, 메일·메신저는 `text`(본문), 일정은 `title`과 `start`도 필요 |
| `detail` | 목록에 본문이 없을 때 한 건씩 읽을 도구 |
| `everyMin` `limit` `firstDays` | 간격(분, 3~1440, 기본 10), 한 번에 몇 건(기본 20), 처음에 며칠 전부터(기본 1) |
| `page` | 목록이 여러 쪽으로 나뉘어 올 때만. 다음 쪽 표시를 돌려주는 곳은 `{ "arg": "cursor", "next": "data.nextCursor" }`, 쪽 번호로 부르는 곳은 `{ "arg": "page", "start": 1, "step": 1 }`, 시작 위치로 부르는 곳은 `{ "arg": "offset", "start": 0, "step": 20 }`. `arg`는 그 도구의 인자 이름 |

날짜를 다르게 적는 시스템이면 `{since}`, `{now}`, `{today}`, `{tomorrow}`, `{nextweek}` 뒤에 끝말을 붙입니다. 결과로 오는 시각은 아래 모양을 모두 스스로 알아봅니다.

| 끝말 | 보내는 모양 | 예 |
|---|---|---|
| `Iso` (`since`, `now`의 기본) | 세계 표준시 | `2026-12-24T00:30:00.000Z` |
| `Date` (`today`, `tomorrow`, `nextweek`의 기본) | 날짜만 | `2026-12-24` |
| `Local` | 이 PC의 시각 | `2026-12-24T09:30:00` |
| `Ymd` | 붙여 쓴 날짜 | `20261224` |
| `YmdHms` | 붙여 쓴 날짜와 시각 | `20261224093000` |
| `Ms`, `Sec` | 숫자 | `1798072200000`, `1798072200` |

예: `{ "fromDt": "{sinceYmdHms}", "toDt": "{nowYmdHms}" }`

맞추는 순서:

0. **앱을 끄고 `align.cmd fit mail`을 먼저 해 봅니다.** 연결을 한두 번 불러 칸을 맞추고 `sync`를 써 줍니다. 잘 되면 2번으로 갑니다. 아래 1번은 짐작이 틀렸을 때 직접 고치는 법입니다.

1. `work.cmd try api_mail_list` → 결과의 **모양만** 보여줍니다(내용은 나오지 않음). 이것을 보고 `items`와 `map`을 적습니다. 값이 필요한 도구는 `work.cmd try api_mail_list limit=1 folder=inbox`처럼 빈칸으로 나눠 적습니다(빈칸이 든 값은 `"word=샘플 일정"`). `&`로 잇지 않습니다. 명령창이 뒤쪽을 다른 명령으로 읽습니다. 고객 번호처럼 기록에 남기면 안 되는 값은 파일에 적고 `work.cmd try db_work_orders "@tmp\값.json"`처럼 파일 이름만 넘깁니다. CE몽이 켜져 있으면 먼저 끕니다.
2. `work.cmd try sync:mail` → 칸마다 몇 건이 채워지는지 봅니다. 저장하지 않습니다. "한 번에 20개까지만 오는 것 같아"라고 나오면 `page`를 적습니다. 적지 않으면 메일이 몰린 날 일부가 빠집니다.
3. 설정 → 사내 연결 → **자동으로 가져오기**에서 사용자가 켭니다. 기본은 꺼짐입니다.

같은 것은 한 번만 들어오고, 오류가 나면 다음 간격에 이어서 읽습니다. 늦게 배달된 메일을 놓치지 않게 지난번 시각에서 10분을 겹쳐 읽습니다. 메신저(`chat`)는 `policy.json`에 `"locked": { "sync": { "chat": true } }`가 있어야 켤 수 있습니다. 허락받은 방만 읽도록 도구의 `query`에 방 번호를 고정하세요.

## 필드 한눈에 보기 (`schema.js` 기준)

| 필드 | 대상 | 설명 |
|---|---|---|
| `id` | 공통 (필수) | 영문·숫자·`_`·`-` 1~80자. 파일 전체에서 유일해야 함 |
| `label` | 공통 | 화면에 보일 이름(생략 시 `id`) |
| `auth` | API · 원격 MCP | `{ "type": "none" \| "bearer" \| "basic" \| "header" \| "oauth" \| "windows" \| "token" \| "web", ... }`. `token`(토큰 발급)과 `web`(웹 로그인, API의 읽기만)은 위의 절에. `oauth`는 원격 MCP·REST API 모두 지원(API는 `authServer`·`clientId`·`scopes` 필수, 선택으로 `pkce:"assume"`·`resource:false`·`redirectHost:"localhost"`·`redirectPort`, 비밀값 금지). `windows`는 현재 Windows 로그인으로 자동 인증(https만). 나머지는 설정 비밀 칸에 입력(`basic`은 `아이디:비밀번호`) |
| `headers` | API · 원격 MCP | 고정 일반 헤더 객체(예: `{ "X-Client": "cemong" }`). 비밀처럼 보이는 이름(`Authorization`, `Cookie`, `*-Key`, `*-Token`, `*-Secret` 등)은 평문 저장 금지. `"{secret}"`으로 두면 비밀 칸으로 바뀜. 전송 예약 헤더(`Host`, `Content-*`, `Accept`, `Origin`, `Proxy-*`, `Sec-*`, `Mcp-*` 등) 금지 |
| `secretHeaders` | API · 원격 MCP | 비밀 헤더 이름 배열(예: `["X-Tenant-Key"]`). 이름마다 설정 화면에 별도 비밀 칸이 생김 |
| `env` | stdio MCP | 고정 일반 환경 변수 객체(예: `{ "LOG_LEVEL": "info" }`). 비밀처럼 보이는 이름은 평문 저장 금지(`"{secret}"` 또는 `secretEnv` 사용) |
| `secretEnv` | stdio MCP | 비밀 환경 변수 이름 배열(예: `["API_TOKEN"]`). 이름마다 설정 화면에 별도 비밀 칸이 생김 |
| `for` | API | 도구로 보이지 않는 연결의 쓰임. `"llm"`은 대화에 쓰는 사내 LLM API, `"vision"`은 주소가 따로인 이미지 모델, `"ledger"`는 팀 보관함 저장소(`docs/SERVER.md`, `docs/FLASK.md`) |
| `model`, `chatPath`, `perMinute`, `body` | API(`for: "llm"`, `"vision"`) | 위의 "사내 LLM API" 절 |
| `imageModel`, `imageStyle`, `imagePath`, `imageBody`, `imageAnswer` | API(`for: "llm"`, `"vision"`) | 그림을 보는 모델과 보내는 모양. 위의 "이미지 모델" 절. `"vision"`에서는 `imageModel`, `imagePath` 대신 `model`, `chatPath`를 씀 |
| `timeoutSec` | 공통 | 요청 제한 시간(1~300초). 생략 시 연결 확인 15초, 도구 호출 60초, MCP 도구 목록 전체 30초 |
| `test` | API | 연결 확인용 `GET` 경로(예: `"/health"`, `{인자}` 불가) |
| `baseUrl` / `url` | API / 원격 MCP | 아이디·비밀번호·쿼리(`?`)·해시(`#`)가 없는 `http://` 또는 `https://` 주소 |
| `command` / `args` | stdio MCP | `.exe` 또는 `node`·`python` 절대 경로와 인자 배열 |
| `tools[].bodyType` | API 도구 | 본문을 보내는 형식. 안 적으면 `json`. 오래된 API가 웹 양식 형식을 받으면 `"form"`(이때 `body`에는 이름과 값만, 묶음이나 목록은 못 넣음) |
| `tools` | 공통 | API는 도구 객체 배열(필수), MCP는 `{ "도구명": "read" \| "write" \| "external" \| "off" }` 객체(선택) |

## OpenCode 설정에 쓰던 MCP 블록 붙여넣기

이미 OpenCode(또는 `mcpServers` 형식의 다른 도구)에 쓰던 아래 두 모양도 그대로 붙여 넣을 수 있습니다.

```json
{
  "mcp": {
    "wiki": { "type": "remote", "url": "https://mcp.example.internal/mcp", "headers": { "X-Client": "cemong" } },
    "x": { "type": "local", "command": ["C:\\tools\\server.exe", "--stdio"], "environment": { "LOG_LEVEL": "info" } }
  }
}
```

```json
{
  "mcpServers": {
    "x": { "command": "C:\\tools\\server.exe", "args": ["--stdio"], "env": { "LOG_LEVEL": "info" } },
    "y": { "url": "https://mcp.example.internal/mcp" }
  }
}
```

주의:
- 안에 키·토큰처럼 보이는 평문 값이나 `{env:NAME}` 참조가 적혀 있어도 **그 값이나 OS 환경 변수는 읽거나 저장하지 않습니다.**
- 대신 해당 이름의 비밀 칸이 자동으로 만들어지고 카드 맨 위에 "비밀 값은 가져오지 않았어" 안내가 뜹니다. 파일에서 민감한 값을 지우고 설정 화면의 비밀 칸에 직접 넣어 주세요.

## 위험 분류(risk) 규칙

> 여기의 `risk`는 **연결 파일 전용**(`read | write | external | off`)입니다. 코드로 만드는 CE몽 도구의 `risk`(ARCHITECTURE.md 7절)와는 종류가 다릅니다.

| risk | 뜻 | CE몽의 행동 |
|---|---|---|
| `read` | 읽기만 (`GET`, `HEAD`, `POST` 또는 MCP 도구) | 묻지 않고 실행 |
| `write` | 뭔가를 만들거나 바꿈 | 매번 물어봄 |
| `external` | 밖으로 내보냄 (발송·게시) | 매번 물어봄 |
| `off` | 끔 | 도구가 아예 안 뜸 |
| (적지 않음) | 분류 안 됨 | 매번 물어봄 (`external` 등급) |

- 기본 분류는 **연결 파일**에서 정합니다. API 도구는 `GET`이라도 `risk: "read"`를 명시해야만 읽기입니다.
- MCP 서버가 `annotations.readOnlyHint: false` 또는 `annotations.destructiveHint: true`를 보내면 `read` 도구도 `external`로 올려 매번 승인받습니다. 서버의 힌트로 등급을 낮추는 일은 없습니다.
- 내 파일의 연결은 켤 때 대상(주소 또는 명령 전체)을 보여주고 동의를 받습니다. 파일을 고치면 정의가 바뀐 것으로 보고 다시 동의받습니다.
- 연결 도구는 전체 합쳐 최대 40개까지 노출됩니다.
- 설정 → **허락한 것**의 "회사 시스템 쓰기"를 끄면 연결 파일에 뭐가 있어도 도구를 쓰지 않습니다.

## 문제가 생기면

| 증상 | 해 보기 |
|---|---|
| 목록이 비어 있음 | 파일이 올바른 JSON인지, **다시 읽기**를 눌렀는지 |
| 카드 맨 위에 오류 줄 | 그 항목의 이름과 필드 규칙을 확인하세요. 나머지는 정상 동작합니다 |
| "비밀 필요" 배지 | 그 연결의 해당 비밀 칸에 값을 넣고 **비밀 저장** |
| "로그인 필요" 배지 / "다시 로그인해 줘" | 연결 카드의 **로그인** 단추를 눌러 기본 브라우저에서 회사 계정 로그인. 다른 주소 인증 서버라면 주소를 확인하고 동의 |
| 로그인 창을 닫았더니 "허용하지 않은 주소로 가려고 해서 막았어" | 알려 준 주소가 회사 로그인 서버가 맞는지 확인하고 `auth.loginServers`(맞춤표의 "로그인 서버")에 더함 |
| 로그인 서버가 "redirect_uri가 다르다"고 함 | 등록한 돌아올 주소와 같은지 봄. 포트까지 등록했으면 맞춤표의 "돌아올 주소"에 그대로 적음 |
| "관리자에게 clientId를 받아 줘" | 인증 서버가 동적 등록을 지원하지 않음. 팀 관리자에게 받은 `clientId`를 `auth.clientId`에 적고 **다시 읽기** |
| "형식이 낯선 도구 N개를 건너뛰었어" | MCP 서버의 일부 도구 스키마가 규격(`object`)과 달라 건너뛴 안내입니다. 정상 도구는 그대로 쓸 수 있습니다 |
| 연결 확인 실패 | 같은 카드의 **연결 확인**(마지막 확인 결과·시각 표시) → 안 되면 설정 → **안 될 때 (진단)** → **결과 복사** 해서 팀장에게 |
| 도구가 안 보임 | `tools`에서 `off`로 두지 않았는지, 설정 → 허락한 것의 "회사 시스템 쓰기"가 켜져 있는지 |
| 그림에서 글자만 나오고 그래프 설명이 없음 | 설정 → 사내 AI의 **그림 시험**. 자료 끝의 "[읽지 못한 것]"에 까닭이 적혀 있음 |
| 401/403 | 키 만료 또는 권한 없음. 비밀 칸에 새 키 저장 |
| 시간 초과 | 응답이 느린 서버라면 `timeoutSec`을 늘리거나 사내 프록시·인증서 확인 |

## 코딩 에이전트에게 시키기

API 문서를 위 JSON으로 바꾸는 일은 코딩 에이전트가 잘합니다. 프롬프트 예시:

> /connect C04

카드에 없는 시스템이면 이렇게 말합니다.

> docs/INTEGRATIONS.md를 읽고, 아래 API 문서를 connections.json 항목으로 바꿔 줘. 문서에 없는 값은 지어내지 말고 나한테 물어봐.

코딩 에이전트가 반드시 사람에게 물어야 할 것:

1. 정확한 기본 주소(`baseUrl`)와 상태 확인 경로(`test`)
2. 인증 방식(`auth`, `headers`, `secretHeaders`)과 키를 어디서 받는지
3. 각 기능이 읽기인지 쓰기인지 → `risk` (`POST` 조회는 `risk: "read"` 가능)
4. 목록 응답에서 배열이 어느 필드인지 → `pick`, 쓰기 확인 필드 → `confirm`(없으면 성공해도 화면에 "확인 필요"로 떠요)
   - 이름(`id`, `label`)이 문서에 없으면 문서 제목에서 짧게 짓고, 무엇으로 지었는지 알려 주면 됩니다. 필수 여부나 날짜 형식이 안 적혀 있으면 물어보세요.
5. 비밀값은 파일에 넣지 않고 설정 화면의 비밀 칸에 넣으라는 안내

완성한 JSON은 반드시 사람이 확인하고, **키·비밀이 지워졌는지** 검사한 뒤에 파일로 저장합니다.
