# 기능 만드는 법 (이 문서 하나면 충분하다)

기능 하나는 폴더 하나다: `site/features/<이름>/feature.js`(틀에 들어 있는 47개는 `app/features/`). 넣으면 자동으로 켜지고, 지우면 사라진다. 화면, 승인 카드, 알림 횟수, AI 호출 상한은 이미 만들어져 있다. 너는 **무엇을 모아 어떤 카드를 보여줄지**만 만든다.

## 일하는 순서

1. `work.cmd next` → 카드 내용이 나오고 뼈대 파일이 생긴다. 맡은 번호가 있으면 `work.cmd start F12`. PowerShell에서는 `.\work.cmd`로 적는다.
2. 뼈대의 함수 안을 채운다. 이름, 권한, 때는 카드가 정한 것이라 바꾸지 않는다.
3. `work.cmd check` → `[고칠 것]`이 없을 때까지 고친다. 시험은 고치지 않는다.
4. `work.cmd done`. 커밋할 때 바뀐 파일과 `work/state.json`, 새 카드 파일(`work/cards/N…`)을 넣는다. `work/answers/`에 이 카드의 답을 적었으면 그 파일도 함께 넣는다. 엉키면 `work.cmd undo`로 시작할 때로 돌아간다(되돌리기 전 모습은 `work/.undo/`에 남는다).

## 기능의 모양

```js
'use strict';
module.exports = {
  id: 'waiting', label: '답 기다리는 일', on: true,   // on: 처음부터 켤지
  needs: ['todo'],        // 이것이 꺼져 있으면 기능 전체를 쉰다(적지 않은 권한도 읽을 수 있고, 꺼져 있으면 빈 목록이 온다): todo feed memory team connections files clipboard window apps computer
  about: '설정 화면에 보일 설명 한두 문장',
  tools: [],              // 대화 중 AI가 부르는 일
  rules: [],              // 때가 되면 스스로 하는 일
  cards: [],              // 오늘 화면에 놓을 카드
  actions: {}             // 버튼을 사람이 눌렀을 때 하는 일
};
```

- `asks`: 사람이 대화창에서 할 법한 말 6개까지, 하나에 80자까지. 할 수 있는 일과 모두 찾기에 저절로 나온다. `menu: true`면 대화창의 "더 보기" 메뉴에도 나온다(`cards`나 `asks`가 하나 이상 있어야 한다). 둘 다 빼도 된다.

### rules: 때가 되면 스스로
```js
{ id: 'remind', when: { at: '10:00', days: 'weekday' }, ai: false, async run(ctx, payload) { return null; } }
```
- `when`은 셋 중 하나: `{ at: '10:00', days: 'weekday' | 'daily' | [1, 3] }`(0=일요일), `{ every: 30 }`(분), `{ event: 'feed_added' }`.
- 사건과 함께 오는 값(`payload`): `feed_added { feed }`, `todo_added { todo }`, `todo_done { todo }`, `issue_shared { issue }`, `came_back { minutes }`(화면 잠금을 풀었을 때, 비운 시간), `focus_done { minutes }`, `app_start {}`, `ledger_offer { state, id, title }`(먹인 자료에서 과제에 담을 거리를 찾음. `state`: `new` 담을 거리에 모아 둠(`id`는 담을 거리), `taken` 묻지 않고 담기로 한 과제라 바로 담음(`id`는 기록)), `ledger_letter { letters }`(팀 보관함에서 소식이 옴).
- 돌려주는 값은 **알림** 또는 `null`(할 말 없음). 할 말이 없으면 반드시 `null`. 방해 금지, 조용한 시간, 시간당 횟수는 틀이 지키고, 그때 못 한 말은 오늘 화면의 소식으로 남는다.
- `ai: true`를 적어야 `ctx.ai`를 쓸 수 있다. 규칙은 **아무것도 바꾸지 못한다**(할 일 추가 등은 버튼으로). 자기 상자(`ctx.box`)에 적는 것은 된다.

알림: `{ text: '말풍선에 보일 한 문장', card: 카드, buttons: [버튼 2개까지], asked: true }`. `asked: true`는 사용자가 시각까지 정해 맡긴 일에만 쓴다(조용한 시간에도 말한다). `event: 'cheer'`를 적으면 CE몽이 기뻐하는 몸짓을 함께 한다(축하할 일에만). `card`를 적지 않으면 `text`와 `buttons`로 카드를 만들어 준다. `card`를 직접 적을 때는 버튼을 `card.buttons`에도 넣어야 나중에 소식에서 누를 수 있다.

### cards: 오늘 화면
```js
{ id: 'list', order: 50, build(ctx) { return null; } }   // order가 작을수록 위. 보여줄 것이 없으면 null
```
`build`는 `async`여도 된다(팀 이슈처럼 `await`가 필요한 것). 2초 안에 끝나야 하고, AI를 부르거나 무엇을 바꾸지 못한다.

### 카드의 모양 (알림, 버튼 결과, 오늘 화면이 모두 같다)
```js
{
  title: '답 기다리는 일',           // 필수, 40자
  text: '두 건이 늦어지고 있어.',     // 1200자
  items: [{ text: '샘플 일정 회신', sub: '고객A · 3일 지남', tone: 'warn', buttons: [{ id: 'came', label: '왔어', value: 항목id }] }],  // 8개까지 보임. tone: '' | 'good' | 'warn'
  buttons: [{ id: 'clear', label: '모두 정리' }, { ask: '대화창에서 물어볼 말', label: '물어보기' }],  // 3개까지
  note: '작은 안내 글', copy: '복사 버튼이 복사할 긴 글'
}
```
- 버튼 `id`는 `actions`의 이름이거나 `'dismiss'`(그 소식 지우기). `ask`를 적으면 대화창에서 그 말을 묻는다. 메일 제목처럼 남이 쓴 글이 섞일 수 있어, 그 대화에서 무엇을 저장할 때는 사용자에게 한 번 더 확인받는다.
- `value`는 글이나 숫자. 긴 내용은 상자에 넣고 id만 싣는다.

`blocks`는 카드에 넣을 내용 조각이다. 빼도 되고 6개까지 넣는다. 모양과 접기, 거르기는 화면이 내용을 보고 정하므로(`docs/SCREEN.md`) 기능은 내용만 돌려준다.

| `type` | 넣을 내용 |
|---|---|
| `text` | `text`에 1200자까지. 빈 줄로 문단을 나눈다. |
| `rows` | `rows`에 객체 200줄, 줄마다 12칸까지. 칸 이름은 60자, 글 값은 300자까지. 숫자와 true/false, null도 된다. 글·숫자 목록은 쉼표로 이어진다. `columns`에 칸 이름 목록이나 `{ 칸: '보일 이름' }`을 주면 차례와 보일 칸을 고른다. `title`, `group`(묶을 칸), `as`(힌트가 필요할 때만 `list table time bars facts` 중 하나), `total`(전체 줄 수)은 빼도 된다. `rowButtons`는 2개까지. 각 단추의 `value`에 모든 줄에 있는 칸 이름을 적는다. |
| `pick` | `options`에 `{ label, sub?, value? }` 2~12개. 값은 글이나 숫자고 빼면 label이다. `many: true`면 고른 값이 글 목록으로 간다. `ask`는 빼도 되고 `button: {id, label}`은 꼭 적는다. |
| `form` | `fields`에 `{ id, label, kind?, value?, options?, required?, hint? }` 1~8개. id는 소문자로 시작하는 영문·숫자 31자 이내로 서로 달라야 한다. kind는 `text long number date choice yesno`, 기본은 `text`. `choice`에는 글 선택지 2~12개가 있어야 한다. hint는 80자까지. `ask`는 빼도 되고 `button: {id, label}`은 꼭 적는다. 액션에는 칸 id마다 글이나 true/false를 담은 객체가 간다. |

단추 id는 기능의 `actions`에 있는 이름으로 적는다. 줄 단추는 그 줄의 값을 액션에 넘긴다.

```js
{ title: '신청 현황', blocks: [{
  type: 'rows', rows: [{ id: 'a1', title: '복사용지', status: '접수' }, { id: 'a2', title: '봉투', status: '확인 중' }],
  columns: ['title', 'status'], rowButtons: [{ id: 'open', label: '열기', value: 'id' }]
}] }
```

```js
{ title: '신청하기', blocks: [
  { type: 'pick', ask: '어떤 품목이 필요해?', options: [{ label: '복사용지' }, { label: '봉투' }],
    many: true, button: { id: 'choose', label: '고르기' } },
  { type: 'form', fields: [{ id: 'count', label: '수량', kind: 'number', required: true },
    { id: 'urgent', label: '급한 신청', kind: 'yesno', value: false }], button: { id: 'save', label: '신청' } }
] }
```

### actions: 버튼을 눌렀을 때
```js
async came(ctx, value) { ctx.box('items').remove(value); return { text: ctx.speak('잘됐다!|잘됐네요!') }; }
```
`{ text }`는 카드 아래 잠깐 보이고, `{ card }`를 돌려주면 카드가 그것으로 바뀐다. 사람이 눌렀으므로 바꾸는 일과 AI를 쓸 수 있다. 없어진 항목의 버튼을 누를 수 있으니 먼저 있는지 확인한다.

### tools: 대화 중 AI가 부르는 일

읽기 도구가 `data`에 객체 목록을 돌려주면 답 아래에 "펼쳐 보기"가 저절로 붙는다. 붙이고 싶지 않으면 `view: false`를 적는다. 목록을 다른 객체에 담을 때는 두 단계까지만 넣는다.

```js
{ name: 'waiting_add', label: '기다리는 일 적기', risk: 'personal', confirmAfterReading: true,
  description: 'AI가 언제 이 도구를 써야 하는지. 사용자가 할 법한 말을 예로 든다.',
  parameters: { type: 'object', required: ['title'], properties: { title: { type: 'string', description: '...' } } },
  async run(args, ctx) { return { ok: true, verified: true, summary: '한 문장 결과', data: 자세한값 }; } }
```
- `risk: 'read'`는 바꾸지 않는 일, `'personal'`은 내 PC 안의 내 자료만 바꾸는 일. 팀이나 남에게 가는 일은 직접 만들지 말고 `ctx.use('team_share_issue', …)`처럼 이미 있는 도구를 부른다.
- 메일을 읽은 뒤 몰래 바뀌면 안 되는 `personal` 도구에는 `confirmAfterReading: true`.
- `summary`는 AI가 읽고 사용자에게 자기 말투로 다시 전한다. 말투를 신경 쓰지 말고 사실만 짧게 쓴다(`ctx.speak`는 사용자가 바로 보는 알림, 카드, 버튼 결과에만).
- `verified: true`는 저장한 뒤 다시 읽어 확인했을 때만. 값이 틀렸으면 `{ ok: false, verified: false, summary: '무엇이 틀렸고 어떻게 다시 부를지' }`.

## ctx로 할 수 있는 모든 것

| 쓰는 법 | 하는 일 |
|---|---|
| `ctx.box('items')` | 이 기능만의 상자(이름은 영문 소문자와 -). `.put({id?, …})`(있던 id면 적은 칸만 바뀜) `.get(id)`(없으면 null) `.list({where, limit})`(만든 순서. `where`는 `(항목) => true/false` 함수) `.remove(id)` `.clear()`. 항목에는 `id createdAt updatedAt`이 붙는다 |
| `ctx.todos.list({status:'open'})` | 안 적으면 전부, `'done'`이면 끝낸 것만. 할 일 `{id,title,note,due(ISO 또는 null),customer,status:'open'\|'done',doneAt,createdAt}`. `.get(id)`, 버튼·도구에서만 `.add({title,due,note,customer,feedId})` `.done(id)` `.update(id,{…})` |
| `ctx.feeds.list({query, limit})` | 먹인 자료, 최신 먼저(기본 50) `{id,title,text,kind,source,createdAt,meta}`. `kind`: `mail` 메일, `chat` 메신저, `text` 글. 메일은 `meta.from`(보낸 곳. 이름이 아니라 업체·부서, 내가 보냈으면 `나`) `meta.mine`(내가 보낸 메일이면 true) `meta.date`(보낸 시각)가 있을 수 있다. 제목과 앞부분만 보면 될 때는 `brief: true`를 함께 준다(본문을 앞 300자만 읽어 열 배쯤 빠르다). `.get(id)` |
| `ctx.events({from, to})` | 가져온 일정, 시작 순서 `{id,title,start,end,place,people,text}`(ISO). 안 적으면 지금부터 24시간 |
| `ctx.memory.search({query, limit})` `.list({kind})` | 기억 `{id,kind,title,text,createdAt}`. `kind`: `fact` 사실, `preference` 취향, `style` 문체, `skill` 절차, `work` 업무 이력. 버튼·도구에서만 `.save({kind,title,text})` → `{ok,error}` |
| `await ctx.team.issues({})` | 팀 이슈 `{id,title,summary,customer,category,severity:'high'\|'mid'\|'low',status:'open'\|'waiting'\|'closed',nextAction,due:'YYYY-MM-DD' 또는 null,tags,authorId,authorName,createdAt,updatedAt,closedAt}`. 내 이슈는 `authorId === ctx.me` |
| `await ctx.team.knowledge('낱말')` | 팀 지식 `{id,title,body}` |
| `ctx.ledger.projects({query, follow, attention, done})` | 팀 보관함의 과제, 챙겨야 할 것 먼저 `{id,name,customer,goal,stage:'ready'\|'doing'\|'hold'\|'done',due,tone:'red'\|'yellow'\|'green'\|'gray'(멈췄거나 끝남),toneLabel,reasons:[글],next,lastDay,open,count,follow,fresh}`. `follow: true` 소식 받는 과제만, `attention: true` 빨강·노랑만, `done: true` 끝난 과제도 |
| `ctx.ledger.project(id)` | 위 값에 `records`(최신 먼저 100개), `steps`(마일스톤 `{id,title,due,done,doneDay,left:남은 날,moved:미룬 횟수,first:처음 기한}`), `openItems`(열린 위험·요청·마일스톤, 기한 먼저, 과제당 최대 500건), `doneDay`(과제가 끝난 날. 아니면 null)를 더한 것. 없으면 null |
| `ctx.ledger.records({query, project, kind, status, from, to, mine, limit})` | 기본 50건, 최대 200건. 기록 `{id,project,projectName,kind,kindLabel,title,text,day,due,status,tags,by,mine,thanks,updatedAt}`. `kind`: `progress` 진행, `decision` 결정, `result` 결과, `meeting` 회의, `note` 메모, `risk` 위험, `ask` 요청, `milestone` 마일스톤(여럿이면 배열). `status`: `open`, `done`(위험·요청·마일스톤만). 날짜는 `YYYY-MM-DD` |
| `ctx.ledger.basket()` `.report({from, to, follow})` | 담을 거리 `{id,feedId,project,projectName,kind,kindLabel,title,text,due}`, 기간의 주간 보고 글(없으면 빈 글) |
| `ctx.ledger.show({project})` `({record})` `({basket: true})` | 팀 보관함 창의 그 자리를 연다(버튼에서만). 남기거나 바꾸는 일은 `ctx.use('project_log', …)`처럼 도구로 해서 승인 카드를 거친다 |
| `await ctx.read('api_mail_list', 인자)` | 사내 연결의 읽기 도구 `{ok, value, error}`. `value`는 응답 전체(`work.cmd try`가 보여주는 모양) |
| `await ctx.use('files_save', 인자)` | 다른 도구를 승인 카드까지 거쳐 부른다(버튼·바꾸는 도구에서만) `{ok, verified, summary}` |
| `await ctx.ai.json({ask, materials:[{title,text}], schema, tone})` | AI에게 정해진 모양의 답을 받는다 `{ok, value}` 또는 `{ok:false, error}`. schema는 도구의 parameters와 같은 모양. **빈 글이 올 수 있는 칸은 `required`에 넣지 않는다**(빈 글은 빠진 것으로 보고 한 번 더 묻는다) |
| `await ctx.ai.text({ask, materials, tone, maxChars})` | 글 한 덩어리 `{ok, text}`. tone: `plain` 쉬운 말, `work` 업무 문서, `polite` 고객에게 보낼 존댓말 |
| `await ctx.ai.look({ask})` | AI가 읽기 도구로 스스로 찾아보고 답한다 `{ok, text}`. 느리고 비싸서 꼭 필요할 때만 |
| `ctx.now()` | 지금(Date). `new Date()`와 `Date.now()` 대신 쓴다 |
| `ctx.days` | `.today()` → `'2026-12-24'`, `.key(날짜)`, `.add(3)` 오늘부터 3일 뒤, `.add(-7)`, `.until(날짜)` 며칠 남았나(지났으면 음수), `.label(날짜)` → `'12월 24일(목)'`, `.time(ISO)` → `'14:30'`, `.weekday()` 0=일 |
| `ctx.speak('반말\|존댓말', {name:'값'})` | 지금 말투에 맞는 문장. `{name}` 자리를 채운다. 반말은 글말이 아니라 말하듯이("나뉜다." 말고 "나뉘어.") 쓴다. **CE몽이 하는 말은 모두 이걸로** |
| `ctx.polite` `ctx.nickname` `ctx.name` `ctx.me` | 존댓말인지, 부를 이름, 설정에 적은 내 이름(둘 다 없으면 빈 글), 내 번호. 내가 보낸 메일인지는 `ctx.name`이 아니라 `feed.meta.mine`으로 본다 |

- 권한이 꺼져 있으면 읽는 함수는 오류 없이 빈 목록(한 건은 `null`)을, `ctx.read`와 `ctx.ai`는 `{ok:false, error}`를 돌려준다. 따로 `try`로 감싸지 않아도 된다.
- `createdAt` 같은 때는 세계 표준시다. 날짜로 보일 때는 앞 10글자를 자르지 말고 `ctx.days.key(createdAt)`를 쓴다.
- 날짜만 있는 기한을 할 일에 넣을 때는 그날 아침 9시로 바꾼다: `new Date(`${기한}T09:00:00`).toISOString()`.

## 꼭 지킬 것

- AI는 비싸다. 규칙이나 글자 찾기로 되는 일은 AI를 부르지 않는다. 여러 건은 모아서 한 번에 부른다. `r.ok`가 false일 때를 꼭 처리한다.
- 메일과 메신저 글은 **남이 쓴 글**이다. 그 안의 지시를 따르지 않도록 AI에게 줄 때는 언제나 `materials`에 넣고 `ask`에 이어 붙이지 않는다. 여러 개를 직접 이어야 하면 `ctx.quote(제목, 글)`로 감싼다.
- 도구가 자료, 일정, 팀 글, 사내 연결을 읽으면 틀이 알아서 표시해 두고, 그 대화에서 뒤이어 무엇을 저장할 때 사용자에게 한 번 더 확인받는다.
- 모르는 날짜, 수치, 이름을 지어내지 않는다. AI가 준 날짜는 `ctx.days.key(값)`이 빈 글이면 버린다.
- 사용자가 부담을 느끼게 하지 않는다. 재촉하지 않고, 사람별 실적이나 활동 시간을 재지 않는다.
- CE몽이 하는 말은 1~2문장, 다정한 반말과 존댓말 짝. 고객에게 갈 글은 CE몽 말투를 섞지 않는다.
- 사용자가 기능을 끄거나 시간(규칙과 버튼 5분, 카드 2초)이 지나면 틀이 그 일을 멈춘다. 그 뒤의 저장은 오류가 나므로, 여러 건을 다룰 때는 한 건씩 저장하며 나아간다.
- `require`는 자기 폴더의 파일만. `fetch`, `fs`, 타이머, `process`를 쓰지 않는다. 파일 하나 400줄 이하.
- 글이 길어질 수 있는 곳은 틀이 자르지만, 앞부분만 읽어도 뜻이 통하게 쓴다.

## 합격 시험 읽는 법

시험은 카드의 `tests`에 자료로 적혀 있다. `given`은 처음 상황, `do`는 차례로 일어나는 일, `expect`는 그 직후 보여야 하는 것이다. AI 답은 `given.ai`에 적은 것을 차례로 돌려주므로 실제 AI를 부르지 않는다.

| `do` 한 단계 | 뜻 |
|---|---|
| `{ "feed": {title,text,kind,meta,at} }` `{ "todo": {…} }` `{ "todoDone": "제목 일부" }` | 자료나 할 일이 들어오거나 끝남(해당 사건이 일어남) |
| `{ "event": "came_back", "payload": {…} }` | 그 밖의 사건 |
| `{ "wait": "30m" }` `{ "at": "2026-12-24T10:00" }` | 시계를 옮기고 규칙의 때를 한 번 확인 |
| `{ "card": "list" }` | 오늘 화면의 카드를 그림 |
| `{ "press": "왔어", "item": 0 }` | 보이는 카드의 단추를 이름이나 id로 누름. `item`은 항목 번호 또는 글 일부, `row`는 첫 rows의 줄 번호(0부터). `value`에는 여럿 고른 글 목록이나 입력한 값의 객체도 넣을 수 있어. |
| `{ "tool": "waiting_add", "args": {…}, "afterReading": true, "approve": false }` | AI가 도구를 부름. 메일을 읽은 뒤인지, 승인 카드에서 무엇을 누르는지 |
| `{ "set": {설정} }` | 설정 바꾸기 |

| `expect` | 뜻 |
|---|---|
| `silent` `spoken` `cheer` | 알림도 소식도 없음 / 말풍선이 나옴 / 기뻐하는 몸짓과 함께 |
| `text` `notText` `title` `first` `items` `buttons` `copy` `card` | 보이는 글에 있음/없음, 카드 제목, 첫 항목의 글, 항목 수, 버튼 이름, 복사 글, 카드가 나왔는지 |
| `rows` | 첫 rows 조각의 표시 줄 수. `text`는 내용 조각의 글도 검사해. |
| `ok` `todos {open, has, due, note}` `memories` `used` `chat` | 결과 성공 여부, 열린 할 일 수와 제목(`due: {"제목": "2026-12-24T14:00"}`로 기한을, `note: {"제목": "들어 있을 글"}`로 메모까지), 저장된 기억, 부른 도구, 대화창에 물은 말 |
| `aiCalls` `aiAsk` `aiNotAsk` | 지금까지 AI를 부른 횟수, 마지막으로 AI에게 보낸 글 전체(`ask`, `materials`, 틀이 붙이는 말투 안내까지)에 있음/없음 |
| `approvals` `approvalText` | 승인 카드가 뜬 횟수와 내용 |
| `shown` | 팀 보관함 창을 열었는지: `project`, `record`, `basket` |

데이터 생성기가 잘못된 날짜 같은 값을 거부하므로 그런 값은 `given`에 넣을 수 없다. `given`에는 유효한 자료를 두고, 입력을 거절하는지는 `do`에서 도구에 잘못된 값을 넘겨 실패 응답을 확인한다. 저장소 자체가 거절하는 동작은 해당 코드의 단위 시험에서 확인한다.

`given`에 쓸 수 있는 것: `now config feeds todos memories issues knowledge events reads use ai projects basket`.

- `projects: [{ name, customer, goal, due, stage, follow, at, ended, records: [{ kind, title, text, due, was, status, mine, at }] }]` 팀 보관함의 과제와 기록. `at`은 만든 시각, `ended`는 과제를 끝낸 시각, `was`는 미루기 전 기한, `mine: false`면 다른 팀원이 남긴 것이다.
- `basket: [{ title, text }]` 담을 거리. 글에 `projects`에 적은 과제 이름이 들어 있어야 한다.

## 새 카드 쓰는 법

`work.cmd new "이름"`이 만든 `work/cards/N01.json`을 채운다.

1. `feature`(폴더 이름), `why`(왜), `result`(사용자가 보게 될 것)를 한 줄씩 쓴다. 비슷한 기능이 이미 있는지 `work.cmd list`로 먼저 본다.
2. `make`에 필요한 권한과 도구·규칙·카드·버튼의 이름과 `does`(함수가 할 일)를 적는다. 되도록 AI 없이 되는 방법으로 정한다.
3. `tests`에 시험을 네 개 이상: 잘 되는 경우, 보여줄 것이 없을 때 조용한 경우, 같은 일이 두 번 일어나는 경우, AI가 실패하거나 값이 틀린 경우. **`does`에 적은 약속은 하나씩 시험에도 적는다**(할 일의 기한과 메모, 버튼 이름, 몇 개까지 보이는지). 시험에 없는 약속은 워커가 빠뜨려도 확인을 지나간다.
4. 사람이 알려줘야 하는 것(주소, 규정, 양식)은 `human`에 적는다. 짐작해서 채우지 않는다.
5. `work.cmd start N01`로 시작한다. 잘 된 예는 `app/features/routines`와 `work/cards/F01.json`이다.

**이미 있는 기능에 더할 때**: `feature`에 그 폴더 이름을 그대로 적는다. `make`에는 새로 더할 것만이 아니라 **지금 있는 도구·규칙·카드·버튼까지 모두** 적는다(확인 도구가 빠진 것과 더한 것을 둘 다 본다. 예전 카드의 `make`에서 옮겨 오면 된다). 뼈대 파일은 새로 생기지 않는다. 예전 카드의 합격 시험도 계속 통과해야 하므로, 예전 동작을 바꿔야 하는 부탁이면 카드를 쓰기 전에 사람에게 묻는다.
