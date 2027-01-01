# 업무 시스템(CRM) 붙이기

사내 OpenCode에 이 문서를 주고 `site/crm.json`과 `connections.json`을 채워 달라고 하세요. 연결은 기존 목록에 추가하세요. 화면에 보일 업무 시스템 이름은 `site/crm.json`의 `name`에 적고, 비밀값은 앱 설정에서 넣으세요.

## 1. 이름만 적고 복사해서 옮기기

`crm.cmd start`를 실행하거나 `site/crm.json`에 아래 내용을 저장하세요. 파일이 이미 있으면 `start`는 그대로 둡니다.

```json
{ "name": "업무 시스템" }
```

`crm.cmd check`로 확인하고 앱을 다시 열면 팀 화면에 새 탭이 보입니다. 과제나 VOC(고객의 소리) 카드를 열어 **복사하고 옮겨 적기**를 누르세요. 복사한 글을 업무 화면에 붙여 넣고 **응, 등록했어**를 누릅니다. 등록 번호가 있으면 함께 적으세요. `site`, `new`, `open`을 적어 두면 카드에서 업무 화면을 열 수 있습니다.

## 2. 연결을 이어 카드에서 바로 올리기

1. `connections.json`의 `api` 또는 `mcp` 목록에 연결을 적으세요. 찾기와 하나 읽기는 `read`, 만들기·고치기·기록은 `external` 또는 `write`로 분류하세요.
2. 맞춤표의 `connection`에 연결의 `id`를 적고, 쓸 종류마다 `fields`와 `find`, `get`, `create`를 채우세요. 고치기는 `update`, 기록 덧붙이기는 `note`를 더합니다.
3. `crm.cmd check`를 실행하세요. 이 명령은 두 파일을 읽습니다. 앱을 다시 열고 **설정 → 사내 연결**에서 연결을 켜고 필요한 비밀값이나 로그인을 설정한 뒤 연결과 도구 목록을 확인하세요.
4. 업무 탭에서 카드를 열어 값과 바뀌는 칸을 읽으세요. 맞으면 **응, 등록해 줘** 또는 **응, 고쳐 줘**를 누르세요.

### 맞춤표의 칸

| 칸 | 뜻 | 보기 |
|---|---|---|
| `name` | 탭과 카드에 보일 이름. 20자까지 | `"업무 시스템"` |
| `connection` | 연결 파일에 적은 업무용 연결의 번호 | `"crm_api"` |
| `site` | 업무 시스템 첫 화면. 종류별 주소가 없을 때 사용 | `"https://crm.example.internal/"` |
| `kinds.project`, `kinds.voc` | 과제와 VOC의 맞춤표. `kinds`를 생략하면 두 종류를 복사할 수 있고, 적으면 그 안의 종류만 사용 | `"kinds": { "voc": {} }` |
| `label` | 종류가 카드에 보이는 이름 | `"과제"` |
| `new` | 새로 적는 화면 주소 | `"https://crm.example.internal/projects/new"` |
| `open` | 올린 기록을 여는 주소. `{id}`에 기록 번호가 들어감 | `"https://crm.example.internal/projects/{id}"` |
| `fields` | 우리 칸과 업무 시스템 칸을 잇는 표. 과제의 `name`, VOC의 `title`은 꼭 적음 | `"fields": { "name": "Name" }` |
| `find` | 겹치는 기록 찾기. `items`는 목록이 든 곳. `id`와 `name`은 한 기록에서 번호와 이름을 읽을 칸 | `{ "tool": "find", "items": "records", "id": "Id", "name": "Name" }` |
| `get` | 기록 하나 읽기. 답 안에 기록이 싸여 있으면 `item`에 그 자리를 적음 | `{ "tool": "get", "args": { "id": "{id}" }, "item": "data.record" }` |
| `create` | 기록 만들기. `id`에는 답에서 새 번호가 든 자리를 적음 | `{ "tool": "create", "put": "fields", "id": "id" }` |
| `update` | 번호를 받아 바뀐 칸 고치기. 빈 성공 응답도 됨 | `{ "tool": "update", "args": { "id": "{id}" }, "put": "fields" }` |
| `note` | 이미 이은 기록에 새 글을 덧붙이기 | `{ "tool": "note", "args": { "id": "{id}", "text": "{text}" } }` |

`tool`은 연결의 도구 이름입니다. `args`는 도구에 넘길 값입니다. 찾기에는 `{name}`(제목), `{query}`(제목과 같은 값), `{customer}`, `{key}`를 쓸 수 있습니다. 하나 읽기와 고치기에는 `{id}`, 기록 덧붙이기에는 `{id}`와 `{text}`를 쓸 수 있습니다. `put`에 `fields`를 적으면 칸을 `fields` 하나에 묶어 보냅니다. 생략하면 칸마다 따로 보냅니다. 답 자체가 목록이나 기록이면 `items`나 `item`을 생략하세요.

### fields 안의 칸

| 칸 | 뜻 | 보기 |
|---|---|---|
| `to` | 보낼 때 쓸 상대 칸 이름. 점으로 여러 겹을 나타낼 수 있음 | `"to": "owner.id"` |
| `from` | 읽을 때 쓸 상대 칸의 자리. 생략하면 `to`를 씀 | `"from": "owner.Id"` |
| `label` | 화면에 보일 칸 이름. 우리 표에 없는 칸을 더할 때 꼭 적음 | `"label": "라인"` |
| `need` | 비워 두면 올리기 전에 묻는 칸 | `"need": true` |
| `values` | 우리 값과 업무 시스템 값의 짝 | `"values": { "진행": "Active" }` |
| `as` | `text`(기본 글), `number`(숫자), `list`(쉼표나 줄바꿈으로 나눈 목록), `date`(날짜), `date8`(보낼 때 8자리 날짜), `datetime`(보낼 때 UTC 자정) | `"as": "date8"` |
| `max` | 보낼 글이 길면 앞에서 이 글자 수까지만 보냄 | `"max": 120` |
| `value` | 만들 때 늘 넣는 값 | `"value": "Project"` |
| `choices` | 카드에서 고를 글 목록 | `"choices": ["A", "B"]` |
| `same` | 직접 채우는 추가 칸에서 마지막으로 쓴 값을 다음 카드에 채움 | `"same": true` |
| `key` | `fields`에 둘 수 있는 특별한 칸. 앱이 만든 연결 번호를 저장하고 찾을 때 사용 | `"key": "ExternalKey"` |

`"name": "Name"`은 `"name": { "to": "Name" }`과 같습니다. 과제에서 가져오는 칸은 `name, customer, stage, due, goal, next, risk, recent`입니다. VOC에서 가져오는 칸은 `title, customer, project, category, severity, status, due, next, text, log`입니다.

### REST 본보기

과제와 VOC를 각각 객체로 보고 번호별 기록을 읽는 예입니다. `GET /query`에 조회문을 넘겨 `{ "records": [...] }`를 받고, 만들면 `{ "id": "1" }`이 옵니다. 고치면 본문 없이 204가 옵니다. 조회문과 칸 이름은 서버가 받는 모양에 맞추세요. 서버가 검색 값을 인자로 따로 받으면 제목과 연결 번호를 각각 넘기세요.

**`site/crm.json`**

```json
{
  "name": "업무 시스템",
  "connection": "crm_api",
  "site": "https://crm.example.internal/",
  "kinds": {
    "project": {
      "label": "과제",
      "new": "https://crm.example.internal/projects/new",
      "open": "https://crm.example.internal/projects/{id}",
      "fields": {
        "name": { "to": "Name", "need": true },
        "customer": "Account",
        "stage": {
          "to": "Status",
          "values": { "ready": "Planned", "doing": "Active", "hold": "Hold", "done": "Closed" }
        },
        "due": { "to": "Due", "as": "date" },
        "key": "ExternalKey"
      },
      "find": {
        "tool": "find",
        "args": {
          "q": "SELECT Id, Name, ExternalKey FROM Project WHERE Name = '{name}' OR ExternalKey = '{key}'"
        },
        "items": "records",
        "id": "Id",
        "name": "Name"
      },
      "get": { "tool": "get", "args": { "object": "Project", "id": "{id}" } },
      "create": { "tool": "create", "args": { "object": "Project" }, "put": "fields", "id": "id" },
      "update": { "tool": "update", "args": { "object": "Project", "id": "{id}" }, "put": "fields" },
      "note": { "tool": "note", "args": { "object": "Project", "id": "{id}", "text": "{text}" } }
    },
    "voc": {
      "label": "VOC",
      "new": "https://crm.example.internal/voc/new",
      "open": "https://crm.example.internal/voc/{id}",
      "fields": {
        "title": { "to": "Name", "need": true, "max": 120 },
        "text": "Body",
        "severity": { "to": "Priority", "values": { "high": "High", "mid": "Medium", "low": "Low" } },
        "key": "ExternalKey"
      },
      "find": {
        "tool": "find",
        "args": { "q": "SELECT Id, Name, ExternalKey FROM Voc WHERE Name = '{name}' OR ExternalKey = '{key}'" },
        "items": "records",
        "id": "Id",
        "name": "Name"
      },
      "get": { "tool": "get", "args": { "object": "Voc", "id": "{id}" } },
      "create": { "tool": "create", "args": { "object": "Voc" }, "put": "fields", "id": "id" },
      "update": { "tool": "update", "args": { "object": "Voc", "id": "{id}" }, "put": "fields" },
      "note": { "tool": "note", "args": { "object": "Voc", "id": "{id}", "text": "{text}" } }
    }
  }
}
```

**`connections.json`**

```json
{
  "schema": 1,
  "api": [
    {
      "id": "crm_api",
      "label": "업무 REST 연결",
      "baseUrl": "https://crm.example.internal/api/v1/crm",
      "auth": { "type": "bearer" },
      "test": "/health",
      "tools": [
        {
          "name": "find",
          "description": "과제나 VOC 찾기",
          "risk": "read",
          "method": "GET",
          "path": "/query",
          "query": { "q": "{q}" },
          "parameters": { "type": "object", "properties": { "q": { "type": "string" } }, "required": [ "q" ] }
        },
        {
          "name": "get",
          "description": "기록 하나 읽기",
          "risk": "read",
          "method": "GET",
          "path": "/objects/{object}/{id}",
          "parameters": {
            "type": "object",
            "properties": { "object": { "type": "string" }, "id": { "type": "string" } },
            "required": [ "object", "id" ]
          }
        },
        {
          "name": "create",
          "description": "기록 만들기",
          "risk": "external",
          "method": "POST",
          "path": "/objects/{object}",
          "body": "{fields}",
          "parameters": {
            "type": "object",
            "properties": { "object": { "type": "string" }, "fields": { "type": "object" } },
            "required": [ "object", "fields" ]
          }
        },
        {
          "name": "update",
          "description": "바뀐 칸 고치기",
          "risk": "external",
          "method": "PATCH",
          "path": "/objects/{object}/{id}",
          "body": "{fields}",
          "parameters": {
            "type": "object",
            "properties": {
              "object": { "type": "string" },
              "id": { "type": "string" },
              "fields": { "type": "object" }
            },
            "required": [ "object", "id", "fields" ]
          }
        },
        {
          "name": "note",
          "description": "기록 덧붙이기",
          "risk": "external",
          "method": "POST",
          "path": "/objects/{object}/{id}/notes",
          "body": { "text": "{text}" },
          "parameters": {
            "type": "object",
            "properties": { "object": { "type": "string" }, "id": { "type": "string" }, "text": { "type": "string" } },
            "required": [ "object", "id", "text" ]
          }
        }
      ]
    }
  ]
}
```

### MCP 본보기

서버 도구의 이름과 인자 이름을 그대로 적으세요. 이 예에서 `record_find`는 `{ "items": [...] }`, `record_get`은 `{ "record": { ... } }`, `record_create`는 `{ "id": "1" }`을 돌려줍니다. `crm.cmd check`는 `tools`에 적힌 이름과 분류를 확인합니다. 서버의 도구 목록은 앱의 사내 연결에서 확인하세요.

**`site/crm.json`**

```json
{
  "name": "업무 시스템",
  "connection": "crm_mcp",
  "kinds": {
    "voc": {
      "fields": { "title": { "to": "subject", "need": true }, "text": "body", "key": "external_key" },
      "find": {
        "tool": "record_find",
        "args": { "subject": "{name}", "external_key": "{key}" },
        "items": "items",
        "id": "id",
        "name": "subject"
      },
      "get": { "tool": "record_get", "args": { "id": "{id}" }, "item": "record" },
      "create": { "tool": "record_create", "put": "fields", "id": "id" },
      "update": { "tool": "record_update", "args": { "id": "{id}" }, "put": "fields" },
      "note": { "tool": "record_note", "args": { "id": "{id}", "text": "{text}" } }
    }
  }
}
```

**`connections.json`**

```json
{
  "schema": 1,
  "mcp": [
    {
      "id": "crm_mcp",
      "label": "업무 MCP 연결",
      "url": "https://crm.example.internal/mcp",
      "auth": { "type": "bearer" },
      "tools": {
        "record_find": "read",
        "record_get": "read",
        "record_create": "external",
        "record_update": "external",
        "record_note": "external"
      }
    }
  ]
}
```

## 틀이 지키는 약속

- 카드에서 사람이 확인한 뒤에 올립니다. 꼭 필요한 칸이 비면 채우라고 알려 줍니다.
- 만들기 전에 같은 이름이나 연결 번호를 찾아 보여 줍니다. 이미 있는 기록에 이으면 무엇이 바뀌는지 먼저 보여 줍니다. 쓰기 응답을 못 받았다면 다시 시도하기 전에 찾습니다.
- 고치기 직전에 방금 본 값과 비교하고, 그사이 바뀌었으면 다시 보여 줍니다. 올린 뒤에는 기록을 다시 읽고 확인 결과를 알려 줍니다.
- 지우는 도구는 쓰지 않습니다. 지난 일에서 **되돌리기**를 누르면 이전 칸 값으로 고치는 카드가 열립니다. 내용을 보고 한 번 더 눌러야 적용됩니다. 새로 만든 기록이나 덧붙인 글은 이 단추로 지워지지 않습니다.

## 안 될 때

| 보이는 일 | 확인할 곳 |
|---|---|
| 탭이 안 보임 | `site/crm.json`의 `name`, `kinds`, `off`를 확인한 뒤 앱을 다시 열어요. |
| 복사 단추만 보임 | `connection`, `find`, `get`, `create`를 확인하고 앱에서 연결을 켜요. 고치기만 복사된다면 `update`를 확인해요. |
| 연결이나 도구가 없다고 함 | `crm.cmd check`를 실행해 `id`, 도구 이름과 분류를 맞춰요. MCP는 앱에서 서버의 도구 목록을 확인해요. |
| 찾은 결과가 목록이 아니거나 기록 하나를 못 읽음 | `find.items`, `find.id`, `get.item`, 각 칸의 `from`을 실제 응답과 맞춰요. |
| 올렸는데 번호를 못 받음 | 업무 화면에서 이미 생겼는지 보고 `create.id`를 확인해요. |
| 올린 뒤 값이 다르다고 나옴 | 업무 화면에서 값을 보고 `from`, `values`, 날짜 모양을 확인해요. |

## 가짜 서버로 연습하기

1. `fake-corp.cmd`를 켜세요. 이 PC에서만 열리고 끄면 연습 기록이 사라집니다.
2. 연습용 폴더에서 `crm.fake.json`을 `site/crm.json`에 복사하고, `connections.fake.json`의 `api` 목록에서 `fake_crm` 항목을 연습용 `connections.json`에 추가하세요. 카드의 화면 주소는 본보기입니다.
3. `crm.cmd check`를 실행하고 앱 설정에서 **연습 업무 연결**을 켜세요. 서버 창에 나온 연습용 비밀값을 앱에 넣고 연결을 확인하세요.
4. 가짜 과제나 VOC를 만들어 카드에서 등록하세요. 칸을 고쳐 올린 뒤 지난 일에서 **되돌리기**를 눌러 이전 값으로 고치는 카드를 확인하세요.
