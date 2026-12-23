# CE몽 설계 계약서

이 문서가 기준입니다. 코드와 다르면 코드를 고치거나, 이유를 적고 이 문서를 같이 고칩니다.

## 0. 절대 규칙

1. **런타임 npm 패키지 0개.** Electron 내장 기능과 Node 기본 모듈만 씁니다. 빌드 단계도 없습니다(순수 JavaScript, CommonJS). 파일을 고치고 다시 켜면 반영됩니다.
2. **외부 인터넷 0.** CDN, 웹폰트, 추적 없음. 네트워크는 `netGuard`를 통과한 사내 LLM 주소만 씁니다. 렌더러는 네트워크를 전혀 못 씁니다.
3. **먹인 것만 본다.** CE몽은 사용자가 끌어다 놓거나, 붙여넣거나, 직접 지정한 폴더만 읽습니다. 화면 녹화, 키 입력 기록, 메신저 자동 수집, 활동 시간 측정은 만들지 않습니다.
4. **나가는 일은 승인 후에.** 파일 쓰기, 팀 공유, PC 조작은 실제 실행될 내용을 그대로 보여주고 승인받습니다. 승인 판단은 코드가 하며, LLM이나 자료 안의 문장으로 건너뛸 수 없습니다.
5. **확인된 것만 완료.** `success` 애니메이션과 "다 했어"는 도구가 `ok && verified`를 돌려줬을 때만 나옵니다. LLM의 말은 근거가 아닙니다.
6. 화면에 쓰는 캐릭터는 다시 그린 v2(`app/assets/cemong/cemong.js`)입니다. 처음 받은 원본(`app/assets/character/`)은 비교용으로 보관하고 고치지 않습니다.
7. 사내 주소, 키, 고객명, 실명은 코드·테스트·문서에 넣지 않습니다. 예시는 `고객A`, `llm.example.internal`을 씁니다.

## 1. 폴더

```
app/main/            Electron 메인 프로세스 (Node)
  main.js            시작점, 부품 조립
  windows.js tray.js ipc.js
  bus.js petState.js 이벤트 → 캐릭터 상태
  config.js secrets.js netGuard.js
  llm/       client.js(사내 API) mock.js(연습 모드) persona.js(말투)
  agent/     loop.js(대화·도구 반복) gate.js(승인) registry.js tools/*.js
  store/     db.js(개인 SQLite)
  ingest/    text.js(파일→텍스트) mime.js(메일 파서) feed.js(먹이기)
  connectors/ index.js mailFolder.js _template.js
  proactive/ scheduler.js(먼저 말 걸기)
  team/      schema.js redact.js store.js report.js
  computer/  modes.js index.js windowsAdapter.js helper.ps1 openDiveAdapter.js
app/preload/preload.js   window.cemong API
app/renderer/{pet,chat,team,settings,shared}/  화면 (HTML/CSS/JS, 프레임워크 없음)
tests/*.test.js      node:test. Electron 없이 도는 것만
```

`app/main`의 파일은 `main.js windows.js tray.js ipc.js secrets.js`를 빼고 **`electron`을 require하지 않습니다**(테스트하려면 필요). 필요한 것은 인자로 받습니다.

## 2. 개인 데이터 `store/db.js`

`openStore(filePath)` → 아래 객체. `':memory:'` 가능. 시각은 모두 ISO 문자열, id는 `crypto.randomUUID()`.

```js
store.feeds.add({title, source, kind, text, meta}) -> feed   // kind: 'text'|'file'|'mail'|'chat'. text 최대 200,000자
store.feeds.get(id) / list({limit=50, query}) / remove(id)    // query: 3자 이상 FTS5 trigram, 미만은 LIKE
store.feeds.hasHash(hash) -> bool                             // meta.hash로 중복 확인
store.todos.add({title, due, note, customer, feedId}) -> todo // todo: {id,title,note,due,customer,status:'open'|'done',feedId,remindedAt,createdAt,doneAt}
store.todos.get(id) / list({status}) / update(id, patch) / remove(id) / dueForReminder(nowIso)
store.memories.add({text, category}) -> memory / list({query}) / remove(id)
store.chat.append({session, role, content, extra}) / list({session, limit}) / sessions() / clear(session)
store.kv.get(key, fallback) / set(key, value)                 // JSON 값
store.exportAll() -> object      store.wipe()      store.close()
```

## 3. 자료 넣기 `ingest/`

- `text.js`: `extractText(filePath) -> {ok, title, kind, text, meta, error}`. 지원: txt md csv tsv log json xml html, 메일(eml 및 설정한 확장자), docx/xlsx/pptx(내장 zlib로 ZIP을 풀어 본문만). 그 외는 `ok:false`와 친근한 안내 문구. 20MB 초과 거절. UTF-8이 깨지면 EUC-KR로 재시도.
- `mime.js`: `parseMail(buffer) -> {subject, from, to, cc, date, text, attachments:[{name,size,type}]}`. RFC2047 제목(UTF-8/EUC-KR, B/Q), base64/quoted-printable, multipart 중첩, text/plain 우선, HTML은 태그 제거. 첨부는 이름만 남기고 내용은 저장하지 않음.
- `feed.js`: `createFeeder({store, bus, getConfig})` → `addText({text,title,source,kind})`, `addFile(path)`. sha256 중복이면 기존 것을 돌려주고 `{duplicate:true}`. 원본 파일은 복사하지 않고 정제 텍스트만 저장.

## 4. 연결 `connectors/`

```js
{ id, label, description, isConfigured(config)->bool, async poll({config, store, feeder, signal}) -> {added:[feed], skipped, errors:[string]} }
```

`mailFolder`: 사용자가 고른 폴더에 저장된 메일 파일만 읽습니다(읽기 전용, 이동·삭제 없음, 하위 폴더 1단계, 한 번에 최대 50개, 최근 14일). 메신저는 자동 수집하지 않고 끌어놓기·붙여넣기만 받습니다.

## 5. 팀 공유 `team/`

공유 폴더(사내 스토리지)만 있으면 됩니다. 서버가 없습니다. 자기 폴더에만 쓰므로 동시에 써도 충돌하지 않습니다.

```
<팀폴더>/team.json                         {name, schema:1, customers:[...], categories:[...]}
<팀폴더>/issues/<authorId>/<issueId>.json   이슈 1건 = 파일 1개 (임시 파일에 쓰고 rename)
<팀폴더>/releases/latest.json               {version, notes, path}
```

```js
issue = { schema:1, id, authorId, authorName, customer, project,
  category,                         // '기술문의'|'일정'|'품질'|'요청'|'기타' (team.json에서 변경 가능)
  severity,                         // 'high'|'mid'|'low'
  status,                           // 'open'|'waiting'|'closed'
  title, summary, nextAction, due,  // title ≤80자, summary ≤600자, nextAction ≤200자, due 'YYYY-MM-DD'|null
  tags:[...], history:[{at, text}], // 상태가 바뀔 때 한 줄씩
  createdAt, updatedAt, closedAt }
```

- `schema.js`: `normalizeIssue(input, {author, now, categories}) -> {ok, issue, errors}`. 위 필드 외에는 버립니다(원문·첨부·feedId가 새어 나갈 수 없음).
- `redact.js`: `redact(text, {extraPatterns}) -> {text, hits:[{type, count}]}`. 이메일, 전화, 주민번호, 카드번호, API 키/토큰/비밀번호, 내부 URL·IP를 `[이메일]`처럼 가림. `redactIssue(issue)`도 제공.
- `store.js`: `createTeamStore({dir, author, now})` → `status()`, `config()`, `list({status,customer,severity,query,authorId})`, `get(id)`, `share(issue)`, `update(id, patch)`(본인 것만), `withdraw(id)`(본인 것만, 파일 삭제). 깨진 파일은 건너뛰고 `status().broken`에 개수 표시. `share`는 저장 뒤 다시 읽어 비교해 `{ok, verified}`.
- `report.js`: `buildOverview(issues, {now, staleDays=5}) -> {counts, byCustomer, attention:[{issue, reasons:[...]}], recentClosed, trend:[{week, opened, closed}]}`, `buildWeeklyMarkdown(issues, {now, days=7}) -> string`(보고용 격식체).
- **사람 순위, 개인별 처리량, 접속 시간은 만들지 않습니다.** 화면은 이슈와 고객 중심이고, 팀원 모두가 같은 화면을 봅니다.

## 6. LLM `llm/client.js`

OpenAI Chat Completions 호환, 스트리밍.

```js
createClient({fetch, getConfig, getApiKey}).chat({messages, tools, signal, onEvent}) -> {content, reasoning, toolCalls:[{id,name,arguments(string)}], finishReason, usage}
// onEvent: {type:'delta', text} | {type:'reasoning', text}
```

- `fetch`는 Electron `net.fetch`입니다. Windows 인증서 저장소와 사내 프록시를 그대로 씁니다(Node fetch는 사내 인증서에서 실패할 수 있음).
- `reasoning_content`와 `reasoning`, 본문에 섞인 `<think>` 태그를 모두 처리합니다. 도구 호출 턴의 추론은 다음 요청에 돌려줍니다.
- 서버가 `tools`를 거절하면(400/422) 글로 도구를 부르는 방식(```` ```tool ````)으로 자동 전환합니다.

## 7. 도구 `agent/tools/*.js`

```js
module.exports = [{
  name: 'todo_add',              // 영문 소문자_밑줄
  description: '...',            // LLM이 읽는 한국어 설명
  parameters: {type:'object', properties:{...}, required:[...]},
  risk: 'read',                  // read | personal | sensitive | write | external | control
  capability: 'todo',            // 설정에서 끌 수 있는 단위
  preview(args, ctx) { return {title, body, confirmLabel, bind} },   // sensitive 이상은 필수. async 가능
  async run(args, ctx) { return {ok, verified, summary, data} }
}];
```

**승인과 실행을 묶기**: 승인을 기다리는 동안 창, 폴더, 바로가기가 바뀔 수 있습니다. `preview`가 `bind`에 담은 대상(창 번호, 실제 경로, 정규화된 이슈)은 `run`의 `ctx.approved`로 옵니다. `run`은 지금 상태가 `ctx.approved`와 다르면 실행하지 말고 멈춥니다. `preview`에서 `throw new Error('...')`를 하면 승인 카드 없이 모델에게 이유가 돌아갑니다.

**남이 쓴 글을 읽은 뒤**: 한 번의 요청 안에서 메일, 창, 팀 글을 읽었다면 `confirmAfterReading: true`인 도구는 `personal`이어도 승인을 받습니다. 기억이나 완료 표시처럼 조용히 남는 변경에 붙입니다.

**결과 표시**: `ok && verified`만 완료 체크, `ok && !verified`는 "확인 필요"로 보입니다.

| risk | 승인 | 예 |
|---|---|---|
| read / personal | 없음 | 먹인 자료 검색, 내 할 일 추가 |
| sensitive | 매번 또는 "이번 대화 동안" | 클립보드 읽기, 지금 창 글자 읽기 |
| write / external / control | **항상 매번** | 파일 저장, 팀 공유, PC 조작 |

`ctx = {store, feeder, team, computer, getConfig, clipboard, shell, bus, now, signal, session}`. `registry.js`가 폴더의 파일을 자동으로 읽습니다. **새 기능은 파일 하나를 추가하면 됩니다.**

## 8. 이벤트와 캐릭터 `bus.js`, `petState.js`

`bus.emit(type, payload)` / `bus.on(type, fn) -> unsubscribe`

| 이벤트 | 상태 |
|---|---|
| app_ready, idle | idle |
| greeting | greet |
| listening (입력 중, 자료를 위로 끌어올 때) | listen |
| reasoning_started, approval_waiting | think |
| tool_started | work |
| guidance_started | guide |
| action_completed_verified | success (2.2초 뒤 idle) |
| task_failed | error (3초 뒤 idle) |
| rest, dnd_on | sleep |
| feed_hover (자료를 끌어올 때) | hungry |
| feed_added | munch (3.6초) |
| drag_start ~ drag_end | held |

## 9. 렌더러 API `window.cemong`

모든 함수는 Promise. 실패는 `{ok:false, error:'친근한 한국어 문장'}`로 돌아오며 throw하지 않습니다.

```js
cemong.pet.setHitRegions([{x,y,w,h}])   // 창 기준 CSS px. 이 밖은 클릭이 아래 창으로 통과
cemong.pet.dragStart() / dragEnd() / menu() / bubbleAction(id) / dragHover(bool)
cemong.chat.send({text, session}) / stop() / history(session) / clear(session) / typing(bool)
cemong.approval.respond(id, 'once'|'session'|'deny')
cemong.feed.addText({text,title,source}) / addFiles(FileList) / list({query,limit}) / get(id) / remove(id)
cemong.todo.list({status}) / add(todo) / update(id,patch) / remove(id)
cemong.memory.list() / add({text}) / remove(id)
cemong.team.status() / list(filter) / overview() / draft({text}|{feedId}) / preview(issue) / share(issue) / update(id,patch) / withdraw(id) / weekly({days})
cemong.settings.get() / set(patch) / setApiKey(key) / testLlm() / pickFolder(purpose) / policy()
cemong.app.open('chat'|'team'|'settings') / info() / exportData() / wipeData() / close() / copy(text)
cemong.on('pet:state'|'pet:layout'|'pet:look'|'chat:event'|'settings:changed'|'data:changed'|'chat:prefill', cb) -> unsubscribe
```

- `team.draft` → `{ok, issue, hits, by:'llm'|'rule'}`. `team.preview(issue)` → `{ok, issue, hits, errors}`: **실제 저장될 내용 그대로**. `team.share(issue)`는 화면에서 사람이 버튼을 눌러 부르는 것이라 별도 승인 카드가 없고, 저장 직전에 정규화와 가리기를 한 번 더 합니다.
- `team.list` → `{ok, issues, me:authorId}`, `team.overview` → `{ok, overview, me}`, `team.status` → `{ok, connected, dir, name, categories, customers, broken}`.
- 나머지 목록은 `{ok, items}`, 단건은 `{ok, item}`.

`pet:state` = `{state, bubble: null | {text, actions:[{id,label}], ttlMs}}`
`pet:layout` = `{vertical:'up'|'down', size:number, lowPower:bool}` — up이면 캐릭터가 창 아래쪽, 말풍선이 위.

`pet:look` = `null | {x, y}` — 마우스가 가까이 있을 때 바라볼 방향(-1~1)
`chat:prefill` = `{text, autoSend:bool}`

`chat:event`:

```js
{type:'start', session} {type:'reasoning'} {type:'delta', text}
{type:'tool', callId, name, label, status:'running'|'done'|'failed'|'denied', summary}
{type:'approval', id, risk, title, body, confirmLabel, allowSession} {type:'approval_closed', id, decision}
{type:'final', content} {type:'error', message} {type:'stopped'}
```

## 10. 설정 `config.js`

```js
{ user:{id, name, nickname}, persona:{speech:'banmal'|'jondaemal'}, 
  llm:{baseUrl, model, temperature, maxTokens, timeoutSec, maxContextChars, toolMode:'auto'|'native'|'text'},
  pet:{x,y,size:150, alwaysOnTop:true, lowPower:false, dnd:false, visible:true},
  proactive:{enabled:true, morning:'08:50', evening:'17:30', quietStart:'19:00', quietEnd:'08:00', maxPerHour:3},
  capabilities:{todo,memory,feed,files,clipboard,window,apps,team,computer: bool},
  files:{allowedDirs:[]}, mail:{folder:'', extensions:['.eml'], everyMin:10},
  team:{dir:''}, computer:{mode:'off'|'guide'|'background'|'drive', adapter:'windows'|'opendive', urlHosts:[]},
  app:{autostart:false, firstRunDone:false, theme:'light'|'dark'|'system'} }
```

`policy.json`(앱 폴더 옆 또는 팀 배포본)의 `defaults`는 처음 값, `locked`는 사용자가 못 바꾸는 값입니다. API 키는 여기 넣지 않고 Windows 암호화(safeStorage)로 따로 보관합니다.

## 11. PC 제어 `computer/`

OpenDive와 **같은 동작 이름과 좌표계(0~1000)**, 같은 모드 이름을 씁니다. 자세한 내용은 `docs/OPENDIVE.md`.

```js
adapter = { id, async available()->{ok, reason}, async listWindows()->[{handle,title,app}], async readActiveWindow()->{title, app, text},
            async perform(action)->{ok, verified, summary}, async stop() }
```

기본값은 `off`. `guide`는 말로 안내만, `background`는 앱 열기·창 전환까지, `drive`는 클릭·입력까지이며 동작마다 승인합니다. 입력 직전에 승인한 창이 맨 앞인지, 누를 자리가 그 창인지 다시 확인합니다. 웹 주소는 `computer.urlHosts`에 적힌 사이트만 엽니다. 알려진 제한: 본창과 제목이 같은 대화상자, 일부 앱의 별도 팝업 메뉴는 대상을 확실히 가릴 수 없어 거절합니다.
