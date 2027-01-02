# CE몽 설계 계약서

이 문서가 기준입니다. 코드와 다르면 코드를 고치거나, 이유를 적고 이 문서를 같이 고칩니다. 이름·형식·목록처럼 기계가 읽을 수 있는 규격은 `specs/`에 있고 코드에서 만들어집니다. 이 문서의 목록과 다르면 `specs/`가 맞습니다.

## 0. 절대 규칙

1. **런타임 npm 패키지 0개.** Electron 내장 기능과 Node 기본 모듈만 씁니다. 빌드 단계도 없습니다(순수 JavaScript, CommonJS). 파일을 고치고 다시 켜면 반영됩니다.
2. **외부 인터넷 0.** CDN, 웹폰트, 추적 없음. AI는 각자 PC에 로그인된 **사내 OpenCode**로만 부르고, 정책이 허용한 제공자(`opencode.allowedProviders`)가 아니면 시작하지 않습니다. OpenCode를 못 쓰는 팀이 고르는 사내 LLM API는 연결 파일에 적고 허용한 주소(또는 `netGuard`를 통과한 설정 주소) 하나만 씁니다. 렌더러는 네트워크를 전혀 못 씁니다. 로컬 LLM과 외부 AI API는 쓰지 않습니다.
3. **먹였거나 켠 것만 본다.** CE몽은 사용자가 끌어다 놓거나, 붙여넣거나, 직접 지정한 폴더와 직접 켠 자동 가져오기만 읽습니다. 메신저는 팀 정책이 허용해야 켤 수 있습니다. 화면 녹화, 키 입력 기록, 활동 시간 측정은 만들지 않습니다.
4. **나가는 일은 승인 후에.** 파일 쓰기, 팀 공유, PC 조작, 명령 실행은 실제 실행될 내용을 그대로 보여주고 승인받습니다. 승인 판단은 코드가 하며, LLM이나 자료 안의 문장으로 건너뛸 수 없습니다.
5. **확인된 것만 완료.** `success` 애니메이션과 "다 했어"는 도구가 `ok && verified`를 돌려줬을 때만 나옵니다. LLM의 말은 근거가 아닙니다.
6. 캐릭터는 `app/assets/characters/`의 자세 그림과 동작표로 움직입니다. `poses.js`는 도구가 만드는 파일이라 손으로 고치지 않습니다. 성격과 만드는 법은 [캐릭터 안내서](CHARACTER.md)에 있습니다.
7. **OpenCode의 로그인 정보를 읽거나, 복사하거나, 서버에 모으지 않습니다.** 사용자의 OpenCode 설정 파일도 고치지 않습니다. 필요한 설정은 CE몽이 띄운 프로세스에 환경 변수로만 줍니다.
8. 사내 주소, 키, 고객명, 실명은 코드·테스트·문서에 넣지 않습니다. 예시는 `고객A`, `llm.example.internal`을 씁니다.

## 1. 폴더

```
app/main/            Electron 메인 프로세스 (Node)
  main.js            시작점, 부품 조립
  windows.js tray.js ipc.js
  petKeeper.js       캐릭터가 화면에서 사라지면 까닭을 남기고 되살리기(8절)
  bus.js petState.js bubble.js bubblePress.js  이벤트 → 캐릭터 상태, 말풍선 순서와 단추
  holidays.js        우리나라 공휴일과 대체공휴일 셈
  shortcuts.js       빠른 창 단축키
  config.js secrets.js netGuard.js packs.js(업무 묶음 검사 및 조립)
  opencode/  engine.js(기본 두뇌) server.js cli.js mcpServer.js settings.js pacer.js locate.js process.js abort.js errors.js
  llm/       persona.js(말투) mock.js(연습 모드) client.js(OpenCode 대신 사내 LLM API로)
  agent/     turn.js(도구 실행) gate.js(승인) registry.js tools/*.js loop.js(연습·직접 API용 반복)
             approve.js(물어보는 정도: 카드를 건너뛰어도 되나) tools/settings.js(말로 설정 바꾸기. 바꿀 수 있는 것의 표는 care/settings-map.js)
             instant.js(AI 없이 바로 답하기. instant/에 날짜, 시차·근무일) prefetch.js(물어본 자료를 미리 붙이기)
  care/      today.js(오늘 화면) focus.js(집중) growth.js(자라기) voices.js(친구마다 다른 말투) lines.js(짧은 말) services.js(묶어서 제공)
             cozy.js(아래 것들을 잇는 자리) undo.js(되돌리기) wardrobe.js(옷장) play.js(놀이·점심·숨 고르기) postcard.js(마음 엽서) jump.js("단축키 어디서 바꿔?"에 설정 자리 열기) ipc.js
  breath.js  긴 일을 나눠 하며 숨 고르기(14절)
  store/     db.js(개인 SQLite) schema.js(표) open.js(열기·복구) backup.js keeper.js(뒤에서 확인·백업) dump.js(전체 내보내기) backupWorker.js exportWorker.js
  folder/    index.js(폴더 맡기기) place.js(맡아도 되는 자리와 파일) files.js(찾기·읽기·고치기) text.js(글자표·바뀐 줄) run.js(명령) seal.js(가렸다 되돌리기) guide.js(AGENTS.md·스킬) reach.js(허락한 폴더의 범위)
  entry/     index.js(켤 때 회사 계정으로 들어가기. 막는 것은 서버). docs/LOGIN.md 1절
  logins/    웹 로그인 기억하기: store.js(DPAPI로 잠근 파일) desk.js(언제 묻고 언제 쓰나) setup.js kit.js. docs/LOGIN.md 2절
  papers/    문서 만들고 고치기(뒤에서): index.js(엔진) desk.js(대화마다 하나) setup.js(찾기, 둘 곳) disk.js(저장) word.js sheet*.js slide*.js hangul.js look.js. docs/PAPERS.md
  memory/    index.js(개인 기억 층)
  ingest/    text.js(파일→텍스트) mime.js(메일 파서) feed.js(먹이기) digest.js(거르기) worker.js(큰 파일은 따로) glance.js(AI 없이 한눈에) practice.js(연습용 메일)
  connectors/ index.js mailFolder.js _template.js
  features/  host.js(때 맞춰 부르기, 막기) load.js(찾아 읽기, 모양 검사) box.js(기능별 저장소) ai.js(정해진 모양의 AI 답)
             card.js(카드 모양 검사) days.js speak.js index.js(앱에 잇기) — app/features/<이름>/feature.js를 돌리는 틀
  sync/      index.js(자동 수집) rules.js(sync 목록 검사) calendar.js(가져온 일정 사본)
  integrations/ index.js(관리자) schema.js(연결 파일 읽기·검사) — connections.json → 동적 도구
             mcpClient.js transport.js httpApi.js(REST) db.js dbSql.js dbWorker.js dbShape.js odbc.ps1(조회 전용 DB)
             logins.js(로그인 방식 고르기) oauth.js oauthConfig.js login.js(회사 로그인) windowsAuth.js windowsSessions.js(Windows 자동 로그인)
             tokenLogin.js tokenConfig.js(토큰 발급) webLogin.js webSessions.js webConfig.js(웹 로그인, 읽기만)
             llmCall.js llmConfig.js(대화에 쓰는 사내 LLM API, for: "llm")
             rawRead.js(수집·기능이 쓰는 읽기) tryOut.js shape.js(work.cmd try: 내용 없이 모양만) format.js
  diagnose.js log.js recovery.js — 진단(설정·doctor.cmd)·기록·비정상 복구
  proactive/ scheduler.js(먼저 말 걸기) limiter.js(지금 말해도 되나) askFeeds.js(새 자료를 봐 달라고 묻기) habits.js(되풀이하는 일 알아채기)
  team/      schema.js redact.js store.js report.js knowledge.js(팀 지식) shelf.js(팀 폴더에서 바뀐 것만 읽기) shelf-api.js(사내 서버의 게시판) shelf-view.js(둘이 함께 쓰는 내 PC 사본)
  ledger/    팀 보관함(과제 장부): service.js(모든 읽기·쓰기) setup.js(앱에 잇기) storage/(공유 폴더, 사내 API) admin.js(ledger.cmd). 5-1절
  web/       웹 대신 보기: rules.js(열어도 되나, 눌러도 되나) browser.js(엣지·크롬을 관으로 조종) tab.js reader.js(페이지 읽기) steps.js(단계 하기) route.js(해낸 길 기억) files.js say.js index.js setup.js. 11-1절
  crm/       업무 시스템에 올리고 고치기: table.js(site/crm.json) source.js(과제·이슈에서 내용 뽑기) service.js(묻기, 올리기, 되돌리기) remote.js(연결 부르기) setup.js ipc.js. 5-3절
  peers/     동료의 CE몽과 묻고 답하기: service.js(묻기, 답하기) share.js(나가는 것 고르기) allow.js(자료 하나씩의 허락, 말하지 않을 것) papers.js(답에 쓸 수 있는 내 것) offer.js(먼저 묻기) seal.js(잠그기, 서명) people.js(동료의 열쇠) history.js(묻고 답한 기록) life.js·leave.js(끌 때 멈추고 거두기) post/(우편함: 공유 폴더, 서버) setup.js(앱에 잇기). 5-2절
  update/    새 버전을 스스로 받아 갈아입기: service.js(차례) envelope.js(서명 확인) source.js(공유 폴더, 저장 서버) fetch.js(이어 받기) stage.js(옆에 만들기) helper.js(바꿔 끼우는 도우미) proof.js early.js(잘 켜졌나) health.js setup.js(앱에 잇기). 10-1절
  computer/  modes.js index.js windowsAdapter.js helper.ps1 stay.ps1(켜 두고 쓰기) elements.ps1 elements.cs desktop.cs ocr.ps1 openDiveAdapter.js
             task.js guard.js screenText.js taskHelper.js task.ps1 task.cs uia.cs   (창 하나를 맡아 여러 단계 하기)
             tables.js(표를 줄과 칸으로) pick.js(부른 이름이 화면의 무엇인가) fill.js(엑셀 여러 칸 채우기) words.js(한도와 말)
             direct.js(카드 없이 바로 해도 되는가) asks.js(그 창에 해 달라는 말인가) command.js(뜻이 하나인 화면 말은 AI 없이)
             learned.js(한 순서를 외우기) replay.js(외운 일을 다시 하기) dates.js(오늘 날짜) opener.js(프로그램 열기)
             selection.js(다른 창에서 골라 둔 글)
  josa.js    받침에 맞는 조사
  powershell.js PowerShell을 부르는 단 하나의 자리(실행 정책, 막힌 까닭)
  overlay.js 화면에 고리와 안내 글 띄우기
app/features/        비서 기능. 폴더 하나 = 기능 하나(feature.js). 만드는 법은 docs/FEATURES.md
app/packs/           앱에 동봉하는 업무 묶음과 복사용 견본
site/                회사에서 만든 것이 모이는 자리(기능, 업무 묶음, 낱말, 지시문, 파일 읽기, 사이트 이름, 업무 시스템 맞춤표, 소식). 나머지는 모두 틀. docs/SITE.md
app/preload/preload.js   window.cemong API
app/renderer/{pet,chat,quick,team,settings,entry,login,papers,overlay,shared}/  화면 (HTML/CSS/JS, 프레임워크 없음). 내용이 모양을 정하는 규칙은 docs/SCREEN.md
app/assets/characters/   친구 네 명의 그림, 동작표, 그리는 엔진
specs/               코드에서 만든 규격(JSON). work.cmd specs
work/                작업 카드: cards/(할 일) answers/(사람의 답) accept/(시험) state.json(끝난 것) lib/(도구). 12절
.opencode/           사내 OpenCode의 일꾼(worker, planner, reviewer)과 명령(/next /cards /answers /connect /idea /inspect)
scripts/landing.js   사내 착륙 점검(landing.cmd)
scripts/align.js     사내 맞춤 도구(align.cmd). align/ 폴더에 칸 정의, 맞춤표 읽기, 본보기, OpenAPI와 길 목록 읽기, 신청서. 만드는 설정은 policy.json과 connections.json뿐
scripts/scout.js     둘러보기(scout.cmd). 이 PC와 주어진 주소가 무엇인지. scout/ 폴더에 요청(GET만), 알아보기, PC 단서, 보고
scripts/practice.js  연습 회사(practice.cmd). practice/ 폴더에 가짜 서버 여섯과 저절로 해 보는 순서. 앱은 app-drive.js로 임시 폴더에 띄움
scripts/runtime.cmd  모든 .cmd가 실행기를 찾는 곳. 키트의 실행기, 없으면 PC의 Node(도구만). docs/RUNTIME.txt
scripts/work.js      작업 카드 도구(work.cmd)
scripts/speed.js     속도 재기(work.cmd speed). 무엇을 재는지는 speed/sections.js, 연습 자료는 speed/seed.js. 14절
scripts/ledger.js    팀 보관함 관리 도구(ledger.cmd)
server/              과제 저장 서버(server.cmd). 앱과 따로 돌고 앱 코드를 부르지 않는다. 약속은 specs/ledger-storage.json
                     post.js는 동료 우편함(잠근 쪽지를 맡아 둘 뿐 내용은 모름), board.js는 이슈와 팀 지식, lease.js는 서버가 한 대만 쓰게
server-flask/        같은 약속의 Flask판. entry.py는 들어올 수 있는 사람의 명단, site_login.py는 회사가 채우는 로그인. 사내 Flask 앱에 끼우거나 따로 켠다. 저장 모양은 server/와 같다. docs/FLASK.md
tests/*.test.js      node:test. Electron 없이 도는 것만
```

`app/main`의 파일은 `main.js windows.js tray.js ipc.js secrets.js`를 빼고 **`electron`을 require하지 않습니다**(테스트하려면 필요). 필요한 것은 인자로 받습니다.

`packs.js`는 앱에 동봉한 `app/packs/<id>/pack.js`를 검사하고, 시작 시 `packs.enabled`에 따라 도구·지침·화면 데이터·안내 작업을 조립합니다. 정책 `locked.packs.enabled`는 사용자 선택보다 우선합니다. 묶음 오류는 진단에 표시합니다. 작성 계약과 설정 예시는 [업무 묶음](PACKS.md)을 참고합니다.

## 2. 개인 데이터 `store/db.js`

`openStore(filePath)` → 아래 객체. `':memory:'` 가능. 시각은 모두 ISO 문자열(세계 표준시), id는 `crypto.randomUUID()`. 사람이나 AI에게 보일 때는 글자를 자르지 말고 `localTime.js`를 씁니다. 자르면 아침 9시 전의 일이 전날로 보입니다.

```js
store.feeds.add({title, source, kind, text, meta}) -> feed   // kind: 'text'|'file'|'mail'|'chat'. text 최대 200,000자
store.feeds.get(id) / list({limit=50, query, brief}) / remove(id)    // brief면 본문 앞 300자만. query: 3자 이상 FTS5 trigram, 미만은 LIKE
store.feeds.hasHash(hash) -> bool                             // meta.hash로 중복 확인
store.todos.add({title, due, note, customer, feedId}) -> todo // todo: {id,title,note,due,customer,status:'open'|'done',feedId,remindedAt,createdAt,doneAt}
store.todos.get(id) / list({status}) / update(id, patch) / remove(id) / dueForReminder(nowIso)
store.memories ...                                            // 직접 쓰지 말고 아래 기억 층을 쓴다
store.chat.append({session, role, content, extra}) / list({session, limit}) / sessions() / clear(session)
store.kv.get(key, fallback) / set(key, value)                 // JSON 값
store.exportAll() -> object      store.exportTo(파일) -> Promise(다른 줄에서 적음)      store.wipe()      store.close()
```

**기억 층 `memory/index.js`** — `createMemory({store})`. AI를 부르지 않습니다.

```js
memory.save({kind, text, title}) -> {ok, updated, item}   // kind: preference(취향) style(글 스타일) fact(사실) skill(업무 절차). 비밀번호·토큰은 거절
memory.recall({text, limitChars=1500}) -> [string]        // 지금 말과 관련 있는 것만 골라 프롬프트에 넣는다
memory.logWork({text, ref})                               // 할 일 완료, 이슈 공유 때 코드가 남기는 업무 이력. 최대 1000건
memory.list / search / get / remove
```

개인 기억은 팀으로 저절로 가지 않습니다. 팀 지식은 `team_knowledge_share` 도구로 전문을 보고 승인한 것만 `<팀폴더>/knowledge/<authorId>/<id>.json`에 저장됩니다.

### 개인정보 방어선 `privacy/`

목적은 업무 내용만 글자로 쌓는 것입니다. 단계와 남는 위험은 `docs/SECURITY.md` 2-1절에 있습니다. 새 코드는 아래만 지키면 저절로 보호됩니다.

- 자료는 `feeder.addText`나 `feeder.addFile`로만 넣습니다. 저장은 `store`로만 합니다. 저장된 값은 준 값과 다를 수 있으니 **돌려받은 값**을 씁니다.
- AI에게 보내는 글은 `llm/client.js`나 `opencode/engine.js`를 지납니다. 다른 길을 만들지 않습니다.
- 도구에 들어오는 값은 저장될 모습 그대로입니다(`[이름]`). 사내 서버·클립보드·창처럼 진짜 값이 있어야 하는 도구만 되돌려 받습니다. 이 PC에서 파일을 찾는 도구는 `inPc: true`를 적습니다.
- 사람을 구분해야 하면 이름 대신 `feed.meta.from`(소속)과 `feed.meta.mine`(내가 보냄)을 봅니다.

| 파일 | 맡은 일 |
|---|---|
| `rules.js` | 번호·주소·비밀값의 모양 |
| `names.js`, `words.js` | 사람 이름 찾기, 이름처럼 생긴 업무 낱말 |
| `layout.js` | 표의 칸(머리글이 "성명"이면 그 아래 칸), 대화록의 줄머리("이름: 말") |
| `clean.js` | 글에서 빼기 `clean(text, options) -> {text, hits, names}` |
| `intake.js` | 사적인 자료인지, 보낸 사람을 소속으로, 일정 다듬기 |
| `vault.js` | AI와 주고받을 때의 번호표(메모리에만) |
| `check.js` | 자체 점검 |
| `../store/guard.js`, `../store/scrub.js` | 저장 직전의 문, 이미 쌓인 자료 청소 |

규칙을 강하게 고치면 `store/guard.js`의 `VERSION`을 하나 올립니다. 다음에 켤 때 이미 쌓인 자료도 새 규칙으로 훑습니다. 업무 낱말이 잘못 가려지면 `words.js`에 그 낱말만 더하고 `tests/fixtures/privacy-work.json`에 문장을 넣습니다. 놓친 모양은 지어낸 값으로 바꿔 `tests/fixtures/privacy-people.json`에 먼저 넣습니다.

## 3. 자료 넣기 `ingest/`

- `text.js`: `extractText(filePath) -> {ok, title, kind, text, meta, error, looks?}`. 확장자보다 안에 든 것을 먼저 봅니다. 100MB까지. 못 먹는 것은 무엇을 하면 되는지 알려 줍니다(암호와 문서 보안(DRM)은 풀지 않습니다). 문서 보안이 걸려 있으면 `sealed: true`를 붙이고, `feed.js`가 `sealed.js`를 거쳐 사내 OpenCode에게 읽어 달라고 합니다. 그렇게 읽은 자료에는 `meta.sealed`가 남습니다. `looks`가 있으면 글자가 그림 속에 있다는 뜻이고, 마저 읽는 일은 `feed.js`가 `eyes.js`에 맡깁니다.

  | 먹는 것 | 읽는 부품 |
  |---|---|
  | 워드·엑셀·파워포인트(docx xlsx pptx와 매크로 든 것, 엑셀 이진 문서 xlsb), 한글 hwpx, 비지오 vsdx, 오픈오피스 odt ods odp, 전자책 epub | `zip.js`, `office.js`, `xlsb.js` |
  | 옛 문서 doc xls ppt, 한글 hwp, 아웃룩 메일 msg | `cfb.js`(그릇), `oldOffice.js`, `hwp.js`, `msg.js` |
  | PDF(글자는 자리에 맞게, 그림뿐인 쪽은 `looks`로) | `pdf.js`, `pdfText.js` |
  | 메일 eml과 설정한 확장자, mht, 서식 있는 글 rtf | `mime.js`, `rtf.js` |
  | 그림 png jpg gif bmp webp tiff heic avif emf wmf, 스캔 PDF | `eyes.js`, `eyes.ps1` |
  | 압축 zip, gz, tar, tar.gz(속의 파일을 50개까지, 사적인 것은 그것만 뺌). 7z·rar·cab·iso 등은 이 PC의 Windows `tar.exe`가 풀 수 있을 때 | `text.js`, `zip.js`, `tar.js`, `unpack.js` |
  | SQLite 파일(읽기 전용으로 표마다 앞부분) | `sqlite.js` |
  | 시험 결과 STDF, 배치 도면 GDSII, 글로 된 도면 DXF(숫자를 요약해서) | `chip.js` |
  | 모르는 형식. 속의 글자만 건져 옴(순서와 표는 모름) | `salvage.js` |
  | 글로 된 파일이면 확장자와 상관없이(txt csv json xml html svg ipynb 로그 코드 설정) | `text.js` |

- `eyes.js`: `createEyes({look}) -> {read({looks, title, options, signal}), sample, close}`. 순서가 방어선입니다. ① 이 PC의 Windows 글자 인식으로 읽기 ② 사적인 서류면 끝 ③ 개인정보가 보이는 줄을 까맣게 칠하기 ④ 이미지 모델에 보이기 ⑤ 글로 잇기. 글자를 못 읽거나 그림이 기울어 가릴 자리가 확실하지 않으면 ④를 하지 않습니다. 그림은 메모리에서만 다룹니다. 파일 하나에 20쪽, 이미지 모델에는 8장까지.
- 이미지 모델은 `../llm/vision.js`가 고르고 부릅니다(`docs/INTEGRATIONS.md`의 "이미지 모델"). `../sight.js`가 둘을 잇습니다.
- `mime.js`: `parseMail(buffer) -> {subject, from, to, cc, date, text, attachments:[{name,size,type}]}`. RFC2047 제목(UTF-8/EUC-KR, B/Q), base64/quoted-printable, multipart 중첩, text/plain 우선, HTML은 태그 제거. 사람이 직접 먹인 메일이면 첨부 문서의 글도 읽어 본문 뒤에 잇습니다. 메일 폴더를 훑을 때는 첨부를 열지 않습니다. 첨부는 개수만 남기고 이름과 원본은 저장하지 않음.
- `glance.js`: `glance(feed, {now, customers, have}) -> {kind, label, facts, todos, taken, asks}`. 막 먹인 자료를 규칙으로만 읽습니다. 확실하지 않으면 적지 않습니다. 화면은 `docs/SCREEN.md` 4-1절.
- `practice.js`: 지어낸 연습용 메일. `meta.practice`가 붙어 팀, 동료, 업무 시스템으로 나가지 않습니다(`sealed.js`의 `staysHere`).
- `feed.js`: `createFeeder({store, bus, getConfig})` → `addText({text,title,source,kind})`, `addFile(path)`, `addPicture({bytes,title})`(붙여넣은 캡처). sha256 중복이면 기존 것을 돌려주고 `{duplicate:true}`. 큰 파일과 글은 `worker.js`에서 거르므로 Promise로 답합니다. **늘 `await`합니다.** 자동 수집 자료는 원본 번호까지 같아야 중복입니다(같은 글의 회신 두 통을 하나로 합치지 않게). 원본 파일은 복사하지 않고 정제 텍스트만 저장.

## 4. 연결 `connectors/`

```js
{ id, label, description, isConfigured(config)->bool, async poll({config, store, feeder, signal}) -> {added:[feed], skipped, errors:[string]} }
```

`mailFolder`: 사용자가 고른 폴더에 저장된 메일 파일만 읽습니다(읽기 전용, 이동·삭제 없음, 하위 폴더 1단계, 한 번에 최대 50개, 최근 14일). 메신저 파일은 끌어놓기·붙여넣기로만 받습니다.

### 자동 수집 `sync/`

`connections.json`의 `sync` 목록이 "어느 읽기 도구를, 몇 분마다, 어느 칸을 어디로"를 정하고, `sync/index.js`가 그대로 부릅니다. 코드 없이 메일·일정·메신저·글을 붙입니다. 적는 법은 [연결 안내서](INTEGRATIONS.md)의 "자동으로 가져오기"에 있습니다.

- **켜는 것은 사용자**입니다(`config.sync.on`). 메신저(`kind: 'chat'`)는 팀 정책 `locked.sync.chat: true`가 있어야 켤 수 있고, 메신저 도구를 다른 `kind`로 적으면 거절합니다.
- 읽기(`read`) 도구만 부릅니다. 도구의 `pick`과 상관없이 응답 전체를 받아 `items`·`map`·`page`로 찾습니다.
- 지난번보다 10분 겹쳐 읽고, 이미 넣은 원본 번호(최근 2,000개)는 거릅니다. 쪽은 최대 30쪽까지 읽고, 다 못 넣은 것은 다음 차례에 이어서 넣습니다. 도중에 실패하면 넣은 것까지만 기억합니다.
- 메일·메신저·글은 `feeds`로, 일정은 `calendar`(사본, 매번 통째로 바꿈)로 갑니다. 기능은 `ctx.feeds`와 `ctx.events`로 읽습니다.

## 5. 팀 공유 `team/`

공유 폴더(사내 스토리지)만 있으면 됩니다. 서버가 없습니다. 자기 폴더에만 쓰므로 동시에 써도 충돌하지 않습니다.

팀 보관함을 사내 서버에 두고 팀 폴더를 비워 둔 팀은 이슈와 팀 지식도 그 서버에 둡니다(`specs/ledger-storage.json`의 `board`). 서버 안의 폴더 모양은 아래와 같습니다. 어디에 둘지는 `service.js`의 `placeOf` 한 곳에서 정합니다: 팀 폴더가 적혀 있으면 폴더, 비어 있고 저장하는 곳이 사내 서버면 서버. 서버에서 온 새 버전 소식은 글만 보여 주고 폴더를 여는 단추를 두지 않습니다.

```
<팀폴더>/team.json                         {name, schema:1, customers:[...], categories:[...]}
<팀폴더>/issues/<authorId>/<issueId>.json   이슈 1건 = 파일 1개 (임시 파일에 쓰고 rename)
<팀폴더>/releases/latest.json               {version, notes, path, sealed, sign}   sealed부터는 release.cmd가 붙임(10-1절)
<팀폴더>/releases/files/<sha256>.gz         새 버전의 파일. 이름이 내용의 지문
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

### 5-1. 팀 보관함 `ledger/`

과제 하나에 기록이 쌓이는 장부입니다. 쓰는 법과 저장 형식, 운영은 [팀 보관함 안내서](LEDGER.md)에 있습니다. 여기에는 코드가 지키는 약속만 적습니다.

- **사건만 덧붙입니다.** 모든 변화는 `ledger/log/<사람 번호>/<달>.jsonl`에 한 줄로 남고(`log.js`), 지금 모습은 읽을 때 접어서 만듭니다(`fold.js`). 어느 순서로 받아도 결과가 같습니다. 누가 무엇을 바꿀 수 있는지도 접을 때 확인합니다.
- **쓰기는 `service.js` 하나를 지납니다.** 여기서 개인정보를 빼고 사적인 글을 막습니다. 화면의 미리보기와 저장되는 글이 같습니다.
- **내 PC 사본이 먼저입니다.** `cache.js`(SQLite)에 적고 `sync.js`가 저장소와 맞춥니다. 올린 뒤 다시 읽어 같을 때만 `verified`입니다. 끊겨 있으면 `waiting`으로 남고 나중에 보냅니다.
- **저장소는 갈아 끼웁니다.** `storage/index.js`의 일곱 함수를 채우면 붙고 `storage/contract.js`가 합격 시험입니다. 사내 API의 도구(`for: "ledger"`)는 AI에게 보이지 않습니다.
- **담을 거리**(`basket.js`)는 규칙으로 고르고, 사용자가 고르기 전에는 내 PC에만 있습니다. 긴 글을 여러 기록으로 나누는 일만 사용자가 "나눠 줘"를 눌렀을 때 AI를 한 번 부릅니다.
- 판단(신호등, 이력, 보고서)은 `track.js`의 규칙이 하고 AI를 부르지 않습니다.

### 5-2. 동료 우편함 `peers/`

동료 PC의 CE몽에게 묻고 답을 받습니다. 쓰는 법과 보이는 것은 [동료 안내서](PEERS.md)에 있습니다. 여기에는 코드가 지키는 약속만 적습니다.

- **PC끼리 직접 잇지 않습니다.** 팀 보관함이 쓰는 곳(공유 폴더의 `peers/` 또는 서버의 `mail`)에 쪽지를 두고 10초마다 봅니다. 우편함은 `post/index.js`의 함수들(`cards` `putCard` `put` `names` `read` `drop` `putShelf` `shelf`)만 채우면 갈아 끼울 수 있습니다.
- **나가는 글은 `share.js`를 지납니다.** 주제나 자료가 열려 있는지(`allow.js`), 묻는 사람이 받는 사람인지, 말하지 않기로 한 것은 아닌지 보고, 자료를 고르고, 팀용 개인정보 빼기를 다시 합니다. 허락하지 않은 자료는 있다는 것도 알리지 않습니다.
- **과제 기록과 따로입니다.** 기록은 서버가 조직으로 나누고(`docs/ORG.md`), 여기서는 내가 먹인 자료와 내가 적은 기록만 씁니다(`papers.js`).
- **먼저 묻기**(`offer.js`)는 새로 들어온 글이 모두가 알아도 될 공지나 안내로 보이는지 낱말로 보고 주인에게 묻기만 합니다. 여는 것은 주인의 대답입니다.
- **답하는 쪽은 AI를 부르지 않습니다.** 질문은 남이 쓴 글이라 낱말로만 찾습니다. 묻는 쪽에서 AI가 답을 읽을 때는 남이 쓴 글을 읽은 것으로 칩니다(7절).
- **쪽지는 봉합니다.** `seal.js`가 받는 사람의 열쇠로 잠그고 보낸 사람이 서명합니다. 개인 열쇠는 이 PC의 비밀값 보관소에만 있습니다. 열쇠가 바뀐 동료와는 사람이 확인할 때까지 주고받지 않습니다.
- **꺼진 PC의 답**은 주인이 허락한 주제를 받는 사람마다 잠가 둔 묶음에서 묻는 쪽이 직접 찾습니다. 자료나 허락이 바뀌면 묶음을 새로 만듭니다.
- **허락은 보내는 순간의 것을 씁니다.** 대신 찾은 답은 적어 두지 않고 보내기 바로 앞에서 다시 찾습니다. 묶음을 쓰는 사이에 허락이 바뀌면 바로 다시 씁니다.
- **끄면 그 순간 멈춥니다.** 하던 일이 남아 있어도 우편함과 저장소에 더 적지 않습니다(`life.js`). 끊겨서 못 거둔 명함과 묶음은 어디에 두었는지 적어 두고 이어질 때까지 다시 거둡니다(`leave.js`).
- 접속 상태와 마지막으로 켠 때는 만들지 않습니다. 사람별 질문 수는 하루 상한에만 쓰고 내보내지 않습니다.

### 5-3. 업무 시스템 `crm/`

과제와 VOC를 회사의 업무 시스템에 올리고 고칩니다. 맞추는 법은 [업무 시스템 안내서](CRM.md)에 있습니다. 코드가 지키는 약속은 이렇습니다.

- **칸은 `site/crm.json`이 정합니다.** 코드에 시스템의 이름이나 칸을 적지 않습니다. 연결이 없으면 같은 화면이 "복사하고 옮겨 적기"가 됩니다.
- **묻는 것과 올리는 것이 다릅니다.** 바뀐 것을 보고 묻는 일은 규칙이 하고, 올리는 것은 사용자가 카드에서 누른 내용 그대로입니다. AI가 부르는 `crm_save`도 `external`이라 매번 카드를 띄웁니다.
- **고치기 전에 지금 값을 읽습니다.** 그 사이 누가 업무 시스템에서 바꿨으면 덮지 않고 보여 줍니다. 올린 뒤에는 다시 읽어 확인하고, 전 값은 되돌리기에 씁니다.
- 어느 과제가 어느 번호인지(`kv`의 `crm.links`)는 내 PC와 팀 기록의 꼬리에만 있습니다. 지우는 기능은 만들지 않습니다.

## 6. 두뇌: OpenCode `opencode/`

팀원 120명이 공용 API 하나를 나눠 쓰면 분당 호출 제한에 걸립니다. 그래서 **각자 PC의 사내 OpenCode**가 AI를 부르고, CE몽은 캐릭터·도구·승인·기억을 맡습니다.

```
대화창 → engine.js → OpenCode(사용자 로그인으로 AI 호출) → 도구가 필요하면 → mcpServer.js(127.0.0.1)
                                                         → turn.js → gate.js(승인) → tools/*.js
```

- **도구는 CE몽 것만.** OpenCode의 명령 실행, 파일 수정, 웹 접속은 권한 설정으로 모두 끕니다. 같은 일은 CE몽의 폴더 도구(`folder/`, `docs/FOLDER.md`)가 승인과 가림을 거쳐 합니다. OpenCode의 도구를 켜서 해결하지 않습니다. CE몽 도구는 전부 `turn.js`와 `gate.js`를 지납니다. OpenCode 쪽 자동 승인 설정과 상관없이 CE몽 승인 카드가 뜹니다.
- **연결 방식**(`opencode.transport`): `auto`는 2.x면 전용 로컬 서버(글자가 실시간으로 옴), 1.x거나 서버가 안 뜨면 `opencode run --format json`(답이 한꺼번에 옴). 사용자가 켜 둔 OpenCode와는 따로 돕니다.
- **확인한 버전**: 1.19.6(명령줄), 2.2.7과 2.3.2(서버, 명령줄). 공개 배포판으로 확인했고 사내 배포판은 확인하지 못했습니다. 다른 버전이나 사내 배포판은 `landing.cmd`가 같은 항목을 그 자리에서 확인합니다.
- **AI를 부르지 않는 답**: 인사, 날짜·시각, 시차, 근무일과 공휴일, 사칙연산, 할 일 추가·목록, 되돌리기, 옷장, 엽서, 점심 고르기, 설정 자리 열기, 도움말, 자란 정도는 `agent/instant.js`가 바로 답합니다. 묶음 하나는 `{kinds, match(말, 지금), run(뜻, {say, now})}` 모양이고 `care/cozy.js`의 `kits`에 더합니다. 뜻이 조금이라도 애매하면 AI에게 넘깁니다. 자료 이름을 말하거나 "방금 준 자료"라고 하면 `prefetch.js`가 본문을 처음부터 붙여 도구 왕복을 줄입니다. 이때도 자료는 남이 쓴 글로 취급합니다.
- **호출 아끼기**: 말 한 번에 AI를 1번, 도구를 쓰면 도구 단계마다 1번씩 더 부릅니다(최대 8단계, 도구 16회. 폴더를 맡은 동안은 60회). 제목 자동 생성은 막아 두었습니다. `maxCallsPerMinute`를 정하면 넘치기 전에 기다리고, 한도에 걸리면 60초 동안 아예 부르지 않습니다.
- **세션**: 대화를 이어 쓰다가 20번마다 새로 만들고, 다 쓴 것과 멈춘 것은 OpenCode 기록에서 지웁니다. 대화 원본은 CE몽 DB에 있습니다.
- **모델 고르기와 바꾸기**: 이름은 코드에 적지 않고 `opencode models`가 준 목록에서만 고릅니다(`models.js`, `choices.js`). 첫 글자가 늦으면 기다리는 말을, 오류나 무응답이면 "다른 모델로 바꿔서 이어 할까?"를 보냅니다(`patience.js`, `errors.js`). 바꾸면 하던 말을 그 모델로 이어 합니다.
- **파일 이름 주의**: 앱 데이터 폴더에 `opencode.json`을 만들지 않습니다. OpenCode가 자기 설정으로 읽습니다.
- 다른 두뇌를 붙이려면 `engine.js`가 돌려주는 모양(`run chat stop busy forget inspect models test stats close`)을 맞춥니다.

### 사내 LLM API `llm/client.js` (`engine.kind: 'api'`)

OpenCode를 못 쓰는 팀이 고릅니다. OpenAI Chat Completions 호환, 스트리밍. 주소와 로그인은 두 곳 가운데 하나에서 옵니다.

- **연결 파일의 `for: "llm"`**(권장): `integrations/llmCall.js`의 `link()`가 주소, 모델, 로그인, 1분 횟수를 갖고 요청을 보냅니다. 다른 연결과 같은 허용 주소, 비밀 칸, 로그인 갱신을 씁니다. 켜 둔 연결이 있으면 이것이 먼저입니다.
- **설정의 AI 주소와 키**: 연결이 없을 때. `netGuard`가 그 주소만 허용합니다.

```js
createClient({fetch, getConfig, getApiKey}).chat({messages, tools, signal, onEvent}) -> {content, reasoning, toolCalls:[{id,name,arguments(string)}], finishReason, usage}
// onEvent: {type:'delta', text} | {type:'reasoning', text}
```

- `fetch`는 Electron `net.fetch`입니다. Windows 인증서 저장소와 사내 프록시를 그대로 씁니다(Node fetch는 사내 인증서에서 실패할 수 있음).
- `reasoning_content`와 `reasoning`, 본문에 섞인 `<think>` 태그를 모두 처리합니다. 도구 호출 턴의 추론은 다음 요청에 돌려줍니다.
- 서버가 `tools`를 거절하면(400/422) 글로 도구를 부르는 방식(```` ```tool ````)으로 자동 전환합니다.

### 모델에 맞추기 `agent/fit.js`, `agent/repair.js`, `agent/toolbox.js`

프론티어가 아닌 모델은 도구가 많거나 지시가 길면 헷갈립니다. 그래서 연결을 확인한 뒤 짧은 부탁 다섯 개로 실력을 재고 세 가지 가운데 하나로 맞춥니다. 재는 동안 진짜 도구는 하나도 실행하지 않습니다.

| 정도 | 도구 | 지시 | 언제 |
|---|---|---|---|
| `full` | 켜진 도구 모두 | 그대로 | 다섯 부탁을 모두 해냄. 재기 전에도 이것 |
| `simple` | 자주 쓰는 것(`core`)과 사내 연결 도구 12개, 나머지는 `tool_find`로 찾아 `tool_use`로 씀 | 짧은 순서와 본보기 | 도구는 부르지만 자주 놓침 |
| `text` | `simple`과 같음. 도구를 글로 적어 부름(`llm/textTools.js`) | 짧은 순서와 본보기 | 서버나 모델이 도구 부르기를 못 함. OpenCode여도 CE몽이 직접 돌림 |

- 정한 결과는 이 PC에 모델별로 남고, 모델을 바꾸면 다시 잽니다. 한 사람이 잰 값을 팀 정책의 `engine.level`에 적어 두면 다른 사람은 재지 않습니다. 120명이 저마다 재느라 호출 한도를 쓰지 않습니다.
- `tool_use`로 부른 도구도 그 도구의 승인과 검사를 똑같이 지납니다(`repair.js`의 `readCall`).
- 도구 결과에 적힌 지시를 따라간 모델은 `careful`로 적어 두고, 남의 글을 읽은 뒤에는 읽는 일이 아닌 도구를 모두 묻습니다(`gate.js`).
- 인자의 흔한 실수(코드 울타리, 끝 쉼표, 감싼 껍데기, 칸 이름을 비슷한 말로 바꿔 적기 등)는 어느 정도에서나 `repair.js`가 고칩니다. 뜻이 하나로 정해지지 않으면 고치지 않고 모델에게 되돌려 보냅니다. 고친 값이 승인 카드에 보이고 그대로 실행됩니다.

## 7. 도구 `agent/tools/*.js`

```js
module.exports = [{
  name: 'todo_add',              // 영문 소문자_밑줄
  description: '...',            // LLM이 읽는 한국어 설명
  parameters: {type:'object', properties:{...}, required:[...]},
  risk: 'read',                  // read | personal | sensitive | write | external | control
  capability: 'todo',            // 설정에서 끌 수 있는 단위
  askEveryTime: true,            // 선택. sensitive여도 "이번 대화 동안"을 허용하지 않음
  core: true,                    // 선택. 간단히 모드에서도 늘 보이는 도구
  brief: '...',                  // 선택. 간단히 모드에서 쓸 짧은 설명(없으면 description의 첫 문장)
  preview(args, ctx) { return {title, body, confirmLabel, bind} },   // sensitive 이상은 필수. async 가능
  async run(args, ctx) { return {ok, verified, summary, data} }
}];
```

**승인과 실행을 묶기**: 승인을 기다리는 동안 창, 폴더, 바로가기가 바뀔 수 있습니다. `preview`가 `bind`에 담은 대상(창 번호, 실제 경로, 정규화된 이슈)은 `run`의 `ctx.approved`로 옵니다. `run`은 지금 상태가 `ctx.approved`와 다르면 실행하지 말고 멈춥니다. `preview`에서 `throw new Error('...')`를 하면 승인 카드 없이 모델에게 이유가 돌아갑니다.

**남이 쓴 글을 읽은 뒤**: 한 번의 요청 안에서 메일, 창, 팀 글을 읽었다면 `confirmAfterReading: true`인 도구는 `personal`이어도 승인을 받습니다. 기억이나 완료 표시처럼 조용히 남는 변경에 붙입니다.

**사내 연결의 조회 도구**도 남이 쓴 글을 읽은 뒤에는 승인을 묻습니다. 메일 속 지시에 속아 내 기억이나 다른 자료를 서버로 보내는 것을 막기 위해서입니다. 다만 넘기는 값이 모두 **사용자가 한 말, 그 서버가 이 대화에서 준 글, 도구가 정해 둔 값**(고를 수 있는 값, 설명 속 낱말 하나) 가운데 하나에서 왔으면 새로 나갈 정보가 없으므로 묻지 않습니다(`agent/known.js`). 작은 수와 날짜는 질문 하나에 열두 번까지만 그냥 넘어갑니다. 그래서 "메일 목록 → 그중 한 통의 본문"은 그냥 이어지고, "메일에서 본 고객 이름으로 이슈 서버 찾기"는 한 번 묻습니다. 예약처럼 볼 사람이 없는 대화(`unattended`)에서는 묻는 대신 거절하고, AI에게 지금까지 찾은 것으로 답하라고 알려 줍니다.

**결과 표시**: `ok && verified`만 완료 체크, `ok && !verified`는 "확인 필요"로 보입니다.

| risk | 승인 | 예 |
|---|---|---|
| read / personal | 없음 | 먹인 자료 검색, 내 할 일 추가 |
| sensitive | 매번 또는 "이번 대화 동안" | 클립보드 읽기, 지금 창 글자 읽기 |
| write / external / control | **항상 매번**. 맡은 폴더의 고치기만 "묻지 않고"를 고를 수 있음 | 파일 저장, 팀 공유, PC 조작, 명령 돌리기 |

`ctx = {store, memory, knowledge, overlay, feeder, team, computer, getConfig, clipboard, shell, bus, now, signal, session}`. `now`는 값이 아니라 함수입니다(`now()` → `Date`). `registry.js`가 폴더의 파일을 자동으로 읽습니다. **새 기능은 파일 하나를 추가하면 됩니다.**

**동적 도구(사내 연결)**: `connections.json`(팀: policy.json 옆 / 개인: 앱 데이터 폴더, 둘 다 선택)에 적은 사내 API·MCP가 `integrations/`에서 도구로 등록됩니다. 이름은 `<kind>_<id>_<tool>`(최대 40개). `risk`는 파일에 적은 대로 `read|write|external|off`이며, 분류 안 된 MCP 도구는 서버 힌트와 무관하게 `external`, 분류 안 된 API 도구는 `read`를 명시해야만 읽기입니다. `off`는 도구를 숨깁니다. 승인 카드에는 연결 이름, 대상 주소(또는 명령 전체), 도구 이름, 인자 전체를 보여줍니다. 비밀값은 파일에 `{secret}`로만 적고 실제 값은 설정 화면의 비밀 칸(암호화 저장소)에만 넣습니다. 개인 연결은 대상을 보여주고 동의한 뒤에만 켭니다. 연결 방법은 `docs/INTEGRATIONS.md`, 파일 예시는 `connections.example.json`.

## 8. 이벤트와 캐릭터 `bus.js`, `petState.js`

`bus.emit(type, payload)` / `bus.on(type, fn) -> unsubscribe`. 전체 목록은 `specs/events.json`에 있습니다.

| 이벤트 | 상태 |
|---|---|
| app_ready, idle | idle |
| greeting | greet |
| listening (입력 중, 자료를 위로 끌어올 때) | listen |
| reasoning_started | think |
| approval_waiting | ask (승인할 때까지) |
| tool_started / search_started | work / search |
| guidance_started | guide |
| action_completed_verified | success (2.2초 뒤 idle) |
| task_failed | error (3초 뒤 idle) |
| rest, dnd_on | sleep (dnd_off면 wake) |
| focus:changed | focus |
| reminder, news, morning, gift | alarm, mail, coffee, gift |
| feed_hover (자료를 끌어올 때) | hungry |
| feed_added | munch (3.6초) |
| todo_added (할 일을 넣었을 때) | nod (1.2초. 집중 시간·방해 금지 중에는 보내도 바꾸지 않는다) |
| dressed / trick_dance / trick_heart / trick_song | show / dance / heart / hum (잠깐 뒤 idle) |
| breathe → breathe_end 또는 breathed | breathe (1분) → 그만두면 idle, 다 하면 stretch |
| drag_start → falling → dropped / shaken | held → fall → land / dizzy |
| petted, cheer | pat, cheer |

일하는 상태(think, work, search, ask)일 때 쓰다듬거나 옮기면 반응을 보인 뒤 원래 상태로 돌아옵니다. 가만히 있을 때의 깜빡임과 혼자 놀기는 화면이 스스로 하며 사건을 보내지 않습니다.

**캐릭터 창은 사라지지 않습니다.** `petKeeper.js`가 "보여야 하는데 안 보이는" 때를 찾아 되살립니다(까닭과 방법은 `docs/CHARACTER.md` 3절). 고칠 때 지킬 것:

- 캐릭터 창은 `type:'toolbar'`에 `pop-up-menu` 높이입니다. 보통 창이면 가상 데스크톱 하나에 묶이고, `floating` 높이면 전체 화면 창이 있을 때 다른 창들 뒤로 내려갑니다. 말풍선·빠른 창·맡은 창 테두리도 같은 높이를 씁니다.
- 그림은 캔버스가 아니라 `ImageBitmap`으로 들고 있습니다. 그래픽 장치가 다시 시작되면 캔버스에 담아 둔 그림은 비고 돌아오지 않습니다.
- `hide()`를 새로 부르는 곳을 만들면 `wanted()`도 함께 고칩니다. 아니면 지킴이가 2초 뒤에 다시 보이게 합니다.

## 9. 렌더러 API `window.cemong`

전체 목록과 통로 이름은 `specs/bridge.json`에 있습니다. 모든 함수는 Promise. 실패는 `{ok:false, error:'친근한 한국어 문장'}`로 돌아오며 throw하지 않습니다.

```js
cemong.pet.ready()                      // 화면이 준비됐다고 알리면 크기와 지금 상태를 보내 줌
cemong.pet.setHitRegions([{x,y,w,h}])   // 창 기준 CSS px. 이 밖은 클릭이 아래 창으로 통과
cemong.pet.chat()                       // 캐릭터를 눌렀을 때. 대화창을 열거나, 보이는 중이면 접거나, 가려졌으면 앞으로
cemong.pet.dragStart() / dragEnd({vx,vy,shaken}) / menu() / bubbleAction(id) / dragHover(bool)
cemong.chat.send({text, session}) / stop() / history(session) / clear(session) / typing(bool)
cemong.chat.prepare() / resume()        // 창을 열 때 OpenCode를 미리 깨움 / 다시 연 창에 답변 중 여부와 기다리는 승인 카드를 돌려줌
cemong.approval.respond(id, 'once'|'session'|'deny')
cemong.feed.addText({text,title,source}) / addFiles(FileList) / list({query,limit}) / get(id) / remove(id)
cemong.feed.glance(id) / practice()      // 막 먹인 자료를 한눈에(AI 없음), 연습용 메일 하나 먹이기
cemong.todo.list({status}) / add(todo) / update(id,patch) / remove(id)
cemong.memory.list() / add({text, kind}) / remove(id)
cemong.opencode.inspect() / models() / stats() / pick()   // 설치 확인, 모델 목록, 호출 횟수. AI를 부르지 않음
cemong.today.get() / focus.get() / start({minutes,label}) / stop() / care.get() / pat()   // 오늘 화면, 집중, 자란 정도와 쓰다듬기
cemong.chat.suggest()                   // 이어 쓰기 추천의 재료(외운 일, 자주 하는 말, 이름 붙인 시간대)
cemong.folder.status() / pick() / close() / ask() / openCode()   // 폴더 맡기기: 지금 상태, 고르기, 그만두기, 다시 묻기, OpenCode 창으로 열기
cemong.undo.run(id) / wardrobe.get() / wear(id) / postcard.art({character,pose,props}) / copy(그림) / save(그림)
cemong.quick.open() / close() / resize(height) / clipboard() / picked()   // 빠른 창(단축키). 뒤의 둘은 사람이 단추를 누른 직후에만 됨
cemong.team.status() / list(filter) / overview() / draft({text}|{feedId}) / preview(issue) / share(issue) / update(id,patch) / withdraw(id) / weekly({days})
cemong.ledger.status() / projects(filter) / open(id) / search(filter) / preview(item) / add(items) / set(id,patch) / rewrite(id,patch) / erase(id) / report(id)   // 팀 보관함
cemong.ledger.complete(글) / parse(줄) / addLine(줄) / basket() / take(items) / brief(id) / weekly({from,to}) / exportFile(o) / mine() / eraseMine() …           // 빠른 창의 #, 담을 거리, 보고
cemong.peers.status() / all({fresh}) / prepare({text}) / ask({to,text,direct}) / answer({id,said,feeds,peek}) / decline(id) / putNote(p) / putTopic(p) / preview({words}) / accept(id, number) / trial() …   // 동료와 묻고 답하기
cemong.org.view() / ask(p) / asks() / answer(id, yes) / people() / units(목록) / place(과제 id) …   // 조직별로 나눠 보기(docs/ORG.md)
cemong.lead.peek(코드) / join(p) / code(p) / admins() / admin(p) / handover(p) / state() / log() / key(p) …   // 초대, 관리자, 넘기기
cemong.crm.status() / list() / view(key) / edit(key, 값) / send(p) / byHand(p) / add(p) / link(종류, id) / later(key) / skip(key) …   // 업무 시스템
cemong.web.state() / show() / hide() / resume() / stop() / list() / forget(p) / test(주소)   // 웹 대신 보기. 주소를 여는 통로는 없다(사람의 말로만)
cemong.models.list(다시) / use(id)      // 사내 OpenCode의 모델 목록, 바꾸기
cemong.settings.get() / set(patch) / defaults() / setApiKey(key) / testLlm() / pickFolder(purpose) / policy()   // defaults: 팀 정책까지 반영한 처음 값
cemong.tune.peek(text) / apply(text)   // 적은 말로 설정 바꾸기(care/tune.js). peek → {ok, item:null|{label,place,done,locked,manual}}, apply → {ok, text, undo?, error?, place?}
cemong.guide.seen(id)                  // 안내를 봤다고 적기: 'tour:chat', 'first:on', 'ready:team'
cemong.connections.list() / setEnabled(id, on) / setSecret(id, value) / test(id) / login(id, confirm) / logout(id) / openFile() / reload() / syncList() / setSync(id, on)
cemong.features.list() / setEnabled(id, on) / cards() / news() / press({feature,button,value,news}) / seen(id)   // 비서 기능: 목록, 오늘 화면 카드, 소식, 버튼
cemong.app.open('chat'|'team'|'settings') / warm(같은 이름)  // 곧 열 창을 보이지 않게 미리 만듦 / info() / exportData() / wipeData() / close() / copy(text)
cemong.app.diagnose() / openLogs()
cemong.update.status() / check() / now()   // 새 버전: 지금 어디까지 왔나, 지금 보기, 지금 갈아입기
cemong.update.news({all}) / newsSeen(ids) / tryNote(text)   // 새로 바뀐 것: 안 본 것과 지난 것, 봤다고 적기, 입력칸에 넣기
cemong.on('pet:state'|'pet:layout'|'pet:look'|'chat:event'|'settings:changed'|'data:changed'|'chat:prefill'|'chat:tidy'|'tour:start', cb) -> unsubscribe
```

- `team.draft` → `{ok, issue, hits, by:'llm'|'rule'}`. `team.preview(issue)` → `{ok, issue, hits, errors}`: **실제 저장될 내용 그대로**. `team.share(issue)`는 화면에서 사람이 버튼을 눌러 부르는 것이라 별도 승인 카드가 없고, 저장 직전에 정규화와 가리기를 한 번 더 합니다.
- `team.list` → `{ok, issues, me:authorId}`, `team.overview` → `{ok, overview, me}`, `team.status` → `{ok, connected, dir, name, categories, customers, broken}`.
- `settings.get()`과 `settings.set(patch)` 응답의 `packs`는 `{active, terms, categories, starters, items, issues}`입니다. `active`와 화면용 값은 이번 실행에 적용된 묶음에서 오며, `item.packs.enabled`는 다시 켤 때 적용할 선택입니다.
- `connections.list` → `{ok, items, errors:[string], file}`. 항목은 `{id, label, kind:'mcp'|'api', source:'team'|'mine', target, enabled, needsSecret, hasSecret, status:'off'|'checking'|'ok'|'error', error, tools:[{name,label,description,risk,classified}]}`. 연결 상태나 도구가 바뀌면 `data:changed`에 `{kind:'connections'}`를 보냅니다. `connections.test(id)` → `{ok, message|error, toolCount}`.
- `app.diagnose` → `{ok, items:[{id,label,status:'ok'|'warn'|'fail'|'skip',detail,fix}], text}`. `text`는 가림을 마친 공유용 보고서입니다.
- 나머지 목록은 `{ok, items}`, 단건은 `{ok, item}`.

`pet:state` = `{state, bubble: null | {text, actions:[{id,label}], ttlMs}}`
`pet:layout` = `{vertical:'up'|'down', size:number, lowPower:bool}` — up이면 캐릭터가 창 아래쪽, 말풍선이 위.

`pet:look` = `null | {x, y}` — 마우스가 가까이 있을 때 바라볼 방향(-1~1)
`chat:prefill` = `{text, autoSend:bool}`

`chat:event`:

```js
{type:'start', session} {type:'reasoning'} {type:'delta', text}
{type:'tool', callId, name, label, status:'running'|'done'|'failed'|'denied', summary}
{type:'approval', id, risk, title, body, confirmLabel, allowSession, offer?, look?:'code'} {type:'approval_closed', id, decision}
{type:'waiting', message}            // 호출 한도 때문에 기다리는 중
{type:'final', content, instant?, practice?}   // instant: AI 없이 바로 답함, practice: 연습 모드의 정해진 답
{type:'error', message} {type:'stopped'}
```

## 10. 설정 `config.js`

```js
{ user:{id, name, nickname}, persona:{speech:'banmal'|'jondaemal'}, 
  engine:{kind:'opencode'|'api'},
  opencode:{path, model:'제공자/모델', allowedProviders:[], imageModel:'', transport:'auto'|'server'|'cli', maxCallsPerMinute:0, timeoutSec:180},
  llm:{baseUrl, model, temperature, maxTokens, timeoutSec, maxContextChars, toolMode:'auto'|'native'|'text'},
  pet:{character:'sprout'|'cat'|'bear'|'bot', name:'', dress:'auto', x,y,size:150, alwaysOnTop:true, lowPower:false, dnd:false, visible:true, reactions:true},
  shortcut:{enabled:true, quick:'Control+Alt+M'}, care:{enabled:true}, packs:{enabled:['ce']},
  proactive:{enabled:true, morning:'08:50', evening:'17:30', quietStart:'19:00', quietEnd:'08:00', maxPerHour:3, habits:true},
  chat:{keepPast:true, forms:[]},          // 지난 대화 남기기, 내가 자주 쓰는 말
  capabilities:{todo,memory,feed,files,clipboard,window,apps,team,connections,folder,computer,web: bool},
  web:{browser:'auto'|'edge'|'chrome'|'inner', remember:true},   // 웹 대신 보기: 어느 브라우저로, 해낸 길을 기억할지
  pictures:{show:true},                    // 그림을 이미지 모델에도 보여 줄지. 꺼도 글자는 이 PC에서 읽음
  files:{allowedDirs:[]}, mail:{folder:'', extensions:['.eml'], everyMin:10},
  team:{dir:'', alias:''},                 // 팀 폴더, 팀에 보이는 별명
  ledger:{store:'folder'|'api', everyMin:3, collect:true, auto:[]},   // 저장하는 곳, 맞추는 간격, 담을 거리 찾기, 묻지 않고 담을 과제
  peers:{reply:'auto'|'ask', awake:false, offer:true},   // 연 것에 저절로 답할지 늘 나에게 먼저 물을지, PC가 잠들지 않게 할지, 모두가 알아도 될 자료를 보면 먼저 물어볼지. 켜기는 capabilities.peers
  folder:{run:true, trust:true},           // 폴더 맡기기: 명령 돌리기, "묻지 않고 고치기"를 고를 수 있게. 맡은 폴더는 저장하지 않음
  computer:{mode:'off'|'guide'|'background'|'drive', adapter:'windows'|'opendive', urlHosts:[], apps:[], tasks:true},
  connections:{disabled:[], enabledMine:[], allowedHosts:[]},
  features:{off:[], on:[], aiPerDay:30},   // 끈 기능, 처음엔 꺼져 있지만 켠 기능, 하루 AI 호출 상한
  update:{auto:true, early:false, key:''}, // 새 버전 스스로 받기, 먼저 받기. key는 정책의 locked에 적힌 것만 믿음
  sync:{on:[], chat:false},                // 켠 자동 수집, 메신저 허용(정책으로만)
  app:{autostart:false, firstRunDone:false, theme:'light'|'dark'|'system', keepDays:0} }   // keepDays: 내 PC 자료를 둘 날 수. 0이면 지우지 않음
```

항목별 형식과 범위는 `specs/policy.schema.json`에 있습니다. `policy.json`(앱 폴더 옆 또는 팀 배포본)의 `defaults`는 처음 값, `locked`는 사용자가 못 바꾸는 값입니다. API 키는 여기 넣지 않고 Windows 암호화(safeStorage)로 따로 보관합니다. 사내 연결은 `connections.json`에서 읽습니다(팀: policy.json 옆, 개인: 앱 데이터 폴더, 둘 다 선택). `connections.disabled`은 팀 연결 중 끈 것, `enabledMine`은 동의하고 켠 내 연결, `allowedHosts`는 정책으로 허용 주소를 고정할 때 씁니다. 이 파일에도 키·비밀을 넣지 않습니다.

### 10-1. 새 버전 스스로 받기 `update/`, `scripts/release/`

담당자 안내서는 `docs/UPDATE.md`입니다. 여기는 고칠 때 지킬 것입니다.

1. 담당자의 `release.cmd go`가 배포본을 만들어 파일마다 줄이고, 안내문의 알맹이 `{schema, turn, release, version, list:{sha256,size}, share, over, hold, bad, notes}`에 서명해 `latest.json`의 `sealed`와 `sign`에 넣습니다. `version` `notes` `path`를 겉에 그대로 두어 0.17.0까지의 앱도 읽습니다.
2. 앱은 한 시간마다 `sources()`(팀 폴더, 저장 서버의 `board`)에서 안내문을 읽고 `policy().locked.update.key`로 확인합니다. 내 설정의 값은 보지 않습니다. `turn`이 전보다 작으면 버립니다.
3. 몫과 때는 이 PC가 뽑은 번호로 스스로 정합니다. 서버는 누가 받았는지 모릅니다.
4. 다른 파일만 받아 `CEmong.next`에 통째로 만들고, 쓰지 않을 때 그 안의 실행 파일로 도우미를 띄웁니다. 도우미가 베끼고 확인한 뒤 `READY`라고 하면 앱이 `GO`라고 답하고 꺼집니다. **도우미가 못 뜨면 앱은 꺼지지 않습니다.**
5. 바꿔 끼우는 것은 `install.js`의 `installAtomic` 하나입니다. 손으로 설치할 때와 같은 길입니다.
6. 새 앱은 `--updated`로 켜지고, 캐릭터가 뜬 뒤 12초 동안 탈이 없으면 `proof.json`을 남깁니다. 없으면 도우미가 `rollbackAtomic`으로 되돌립니다. 그동안 앱은 오류 창을 띄우거나 스스로 다시 켜지 않습니다(`early.js`, `recovery.js`). 띄우면 도우미가 멈춘 줄 알고 3분을 기다립니다.

지킬 것: 서명 확인을 건너뛰는 길을 만들지 않습니다. 버전을 서버에 알리지 않습니다. 정책에 열쇠가 없으면 아무것도 하지 않습니다. 저장 서버의 `part`가 없는 옛 서버와, 서명이 없는 손으로 쓴 `latest.json`에서는 전처럼 말풍선으로만 알립니다.

## 11. PC 제어 `computer/`

OpenDive와 **같은 동작 이름과 좌표계(0~1000)**, 같은 모드 이름을 씁니다. 자세한 내용은 `docs/OPENDIVE.md`.

```js
adapter = { id, async available()->{ok, reason}, async listWindows()->[{handle,title,app}], async readActiveWindow()->{title, app, text},
            async findElements({handle,title,signal})->[{name,type,enabled,x,y,box}],
            async perform(action)->{ok, verified, summary}, async stop() }
```

한 동작씩 하는 도구는 셋입니다. `ui_find`(승인한 창 하나에서 버튼·입력칸 찾기) → `screen_guide`(그 자리에 고리와 글 띄우기, 클릭하지 않음) → `computer_action`(승인 후 한 동작). `computer_action`의 `expect`에 적은 글자가 **입력 뒤 같은 창에 새로** 나타나야 `verified`입니다. 기본은 Windows 접근성 정보의 이름과 위치만 읽으며, 암호칸 안쪽은 읽지 않습니다.

`computer_action`은 카드에 누를 요소의 이름을 보여 줍니다. 클릭, 두 번 클릭, 오른쪽 클릭, 끌기 끝점은 승인 카드 전과 입력 직전에 같은 창의 그 자리만 읽습니다. 마지막 단추는 `refusePress`로 막고, 두 번 클릭은 `refuseOpen`도 확인합니다. 요소 이름이 바뀌면 멈춥니다. 읽을 수 없는 자리는 카드로 알리고 매번 승인받습니다. 단축키와 줄바꿈이 든 글 입력은 초점의 요소를 보고 `refuseKeys`로 확인합니다. 초점을 읽지 못하면 Enter나 Delete처럼 실행이나 삭제로 이어질 수 있는 키는 사용자에게 맡깁니다.

접근성으로 글자가 안 나오는 창(원격 화면, 그림, 스캔 문서)은 `screen_read` 도구가 승인받은 창 **하나**를 그 순간 **한 번만** 메모리에서 찍어 이 PC의 Windows 내장 OCR(`Windows.Media.Ocr`, `computer/ocr.ps1`)로 글자만 뽑습니다. 그림은 파일·클립보드·로그에 남기지 않고 프로세스가 끝나면 사라지며, 자동·연속 촬영은 없습니다. 한국어 우선, 없으면 사용자 언어입니다. 최소화된 창은 거절하고, 승인할 때 본 창 제목과 번호가 같은지 찍기 직전에 확인합니다. CE몽 자기 창과 비밀번호 관리 프로그램으로 보이는 창은 거절합니다.

기본값은 `off`. `guide`는 말로 안내만, `background`는 앱 열기·창 전환까지, `drive`는 클릭·입력까지이며 동작마다 승인합니다. 입력 직전에 승인한 창이 맨 앞인지, 누를 자리가 그 창인지 다시 확인합니다. 웹 주소는 `computer.urlHosts`에 적힌 사이트만 엽니다. 알려진 제한: 본창과 제목이 같은 대화상자, 일부 앱의 별도 팝업 메뉴는 대상을 확실히 가릴 수 없어 거절합니다.

### 창 하나를 맡아 여러 단계 하기

"이 창에 이렇게 적어 줘"처럼 대신 해 달라는 부탁은 이 길로 합니다. 도구는 둘입니다(`agent/tools/screen.js`).

1. `screen_start` — 어느 창에서 무엇을 어떤 순서로 할지 카드 한 장으로 승인받고, 그 창의 단추·칸·글을 번호와 함께 읽어 옵니다.
2. `screen_do` — 맡은 동안에는 카드 없이 한 번에 8단계까지 합니다(`click double type add choose check uncheck key scroll wait`). 끝나면 **바뀐 것만** 알려 줍니다.

```
AI → tools/screen.js → computer/task.js(허락의 범위, 찾기, 확인) → guard.js(해도 되는지)
                              └ taskHelper.js ⇄ helper.ps1 → task.ps1 + task.cs + uia.cs (한 줄에 명령 하나, 한 줄로 답)
```

- **바로 하기**(`computer.direct`, 처음 값 꺼짐): 켜면 채팅으로 시킨 말이 곧 허락이라 카드 없이 시작합니다. 다음을 AI가 아니라 `direct.js`가 봅니다. 예약한 일이나 다른 사람의 말로 시작한 일은 안 됩니다. 메일·웹 화면처럼 남이 쓴 글을 읽은 뒤에는, 사용자의 말에 나온 창이거나 읽기 전에 정해 둔 창만 됩니다. 아니면 카드로 묻습니다. 여러 창을 오갈 수 있고 닫혀 있는 아는 프로그램은 열지만, 창을 바꿔도 말 한 번에 모두 합쳐 100단계, 10분입니다. 아래의 누르지 않는 것과 맡지 않는 창은 그대로입니다.
- **AI 없이 하는 화면 말**(`command.js`): "메모장 열어 줘", "'제목' 칸에 '회의록' 적고 저장해 줘"처럼 문장 전부의 뜻이 하나일 때만 AI를 부르지 않고 바로 합니다. "경비 시스템 창에서 '조회' 눌러 줘"처럼 창이라고 말하면 열려 있는 창의 제목에서 찾고, 맞는 창이 꼭 하나일 때만 합니다. 하나라도 모르면 아무것도 하지 않고 AI에게 넘깁니다.
- **외운 일**(`learned.js`, `replay.js`): 화면에서 두 단계 넘게 한 뒤 이름을 붙이면 순서를 외우고(`kv`의 `screen:learned`), 이름을 부르면 AI 없이 다시 합니다. 외우는 것은 창 제목, 칸과 단추의 이름, 사용자가 **직접 말한** 값입니다. AI가 찾아 적은 값과 다른 날의 날짜는 할 때마다 묻고(전에 적은 값은 카드에 "지난번" 단추로만 보임), 개인정보와 긴 글은 외우지 않습니다. 이름이 없거나 똑같은 이름이 여럿인 자리를 쓴 순서는 외우지 않습니다. 틀린 곳에 조용히 적을 수 있기 때문입니다. 다시 할 때는 창이 모두 있는지 먼저 보고, 하나라도 없거나 여럿이면 시작하지 않습니다. 칸과 단추는 이름이 똑같은 것만 고르고, 외울 때 없던 새 창이 열리면 원래 창을 다시 찾아 잇습니다. 하다가 하나라도 어긋나면 거기서 멈춥니다. 단계마다 `guard.js`를 똑같이 지나고, 사람이 눌러야 하는 단추는 자리만 짚습니다. "물어보고 하기"이거나 창 제목의 숫자가 달라졌으면 카드로 묻습니다. "주간 신청인데 수량만 7로 해 줘"처럼 바꿔 달라는 말은 외운 순서를 함께 주고 AI가 합니다. 팀이 넣은 것은 `site/learned.json`에서 읽습니다.
- **허락의 범위**(카드로 허락했을 때): 창 하나, 이번 대화 한 번, 5분, 40단계. 답이 끝나거나, 멈추기·Esc를 누르거나, 화면이 잠기거나, 창이 닫히거나, 브라우저가 다른 사이트로 넘어가면(`computer.urlHosts`에 있는 사이트는 괜찮음), 설정에서 화면 대신 하기를 낮추면 바로 끝나고 도우미 프로세스도 끕니다. `gate.js`는 도구의 `granted()`가 `true`일 때만 카드를 건너뛰고, `granted`는 `control` 도구에만 둘 수 있습니다(`registry.js`).
- **누르지 않는 것**(`guard.js`): 보내기·결재·승인·제출·등록·삭제·결제·공유 같은 마지막 단추, 그런 물음에 답하는 "확인"(둘레 글을 못 읽어도), 이름이 없는 단추, 비밀번호·인증번호 칸, 정해 두지 않은 키, 글 칸에서의 Enter(검색 칸은 됨), 탐색기에서 파일 열기, 바깥으로 연결하는 수식, 브라우저가 페이지 밖에 스스로 띄운 창(권한·확장 프로그램·파일 고르기). 그 자리에 "여기는 직접 해 줘!" 고리를 띄우고 멈춥니다. 사내 화면에서 쓰는 다른 말은 `FINAL_KO`에 더합니다.
- **맡지 않는 창**: 명령창, 시스템 설정, 작업 관리자, 비밀번호 관리 프로그램, CE몽 자신. `computer.apps`와 `computer.urlHosts`를 적어 두면 그 프로그램과 사이트만 맡습니다.
- **누르는 방법**: 먼저 접근성 명령(누르기, 값 넣기, 고르기)을 씁니다. 마우스가 움직이지 않고 보던 창도 바뀌지 않습니다. 안 통할 때만 그 창을 앞으로 가져와 마우스·키보드를 쓰며, 사람이 입력하는 중이면 손을 뗄 때까지 기다립니다.
- **하기 직전에 한 번 더**: 규칙에 물어본 뒤로 단추의 이름이나 종류가 바뀌었으면 누르지 않습니다. 마우스는 그 순간의 자리를 다시 재고, 같은 창 안의 다른 것이나 다른 프로그램이 덮고 있으면 누르지 않습니다. 한 줄 칸에는 줄바꿈 키를 보내지 않습니다(양식이 제출될 수 있음).
- **확인**: 적은 글과 고른 값은 다시 읽어 비교하면 "확인함", 누른 뒤에는 바뀐 것까지만 보고 "화면이 바뀐 것을 봄"이라고 적습니다. 확인하지 못한 단계가 있으면 `verified`가 `false`입니다. 200자가 넘는 글이 이미 있는 칸은 덮어쓰지 않습니다.
- `uia.cs`는 Windows UI Automation(COM)의 선언입니다. 관리형 도구(`System.Windows.Automation`)는 누를 때마다 창을 앞으로 가져오려고 해서(끌 수 없음) 쓰지 않습니다.
- 좌표는 화면 배율과 상관없는 진짜 점입니다(`UsePhysicalPixels`). 실제 마우스·키보드와 자리는 `input-check.cmd`로 확인합니다.
- 알려진 제한: 글자가 접근성으로 안 나오는 창(원격 화면, 그림)에서는 못 합니다. 새로 열린 별도 창은 다시 맡아야 합니다. 오른쪽 단추와 끌기는 `computer_action`으로만 합니다.

### 11-1. 웹 대신 보기 `web/`

쓰는 법은 [웹 안내서](WEB.md), 막는 것은 [보안 설명서](SECURITY.md) 2-3절에 있습니다.

- **정하는 것은 AI, 손은 CE몽.** AI는 `web_open`, `web_do`, `web_again`, `web_show` 네 도구로 무엇을 할지만 말합니다. 어느 주소를 열고 무엇을 눌러도 되는지는 `rules.js`가 정합니다. 누르기는 go(바로), ask(카드), hand(사람) 셋으로 갈립니다.
- **창은 화면 밖에 있습니다.** 창이 없는 방식(headless)은 "보기"에서 하던 페이지를 그대로 꺼낼 수 없어 쓰지 않습니다. 브라우저와는 포트가 아니라 관으로 말합니다.
- **길 기억**(`route.js`): 답이 끝나고 제대로 됐을 때만 적습니다. 말 속의 값과 같은 글은 빈칸이 되고, 다른 날의 날짜와 개인정보는 그때마다 묻습니다. 같은 부탁이면 AI를 부르기 전에 미리 다녀와(`agent/webAhead.js`) 읽은 것을 함께 줍니다. 안 맞으면 거기서 멈추고 AI가 이어 찾습니다.
- **읽는 글**(`reader.js`, `say.js`): 페이지를 번호가 붙은 줄로 바꿉니다. 사적인 서류면 통째로, 섞여 있으면 그 줄만 뺍니다. 읽은 뒤에는 남이 쓴 글을 읽은 것으로 칩니다.
- 진짜 브라우저 시험은 `CEMONG_BROWSER_TEST=1 node --test tests/web-browser.test.js`.

## 12. 비서 기능 틀 `features/`

기능은 `app/features/<이름>/feature.js` 하나이고, 앱의 나머지는 고치지 않습니다. 기능이 할 수 있는 일은 `ctx`가 전부입니다. 모양과 `ctx`의 목록은 [기능 만드는 법](FEATURES.md)에, 지금 있는 기능의 규격은 `specs/features/*.json`에 있습니다.

```
때(시각·간격·사건) → rules.run ─┐
오늘 화면을 열 때 → cards.build ─┤→ 카드·알림 → 말풍선 / 오늘 화면 / 소식
대화 중 AI가 부를 때 → tools.run ─┤
사람이 버튼을 누를 때 → actions ─┘
```

| 자리 | 바꿀 수 있나 | AI | 시간 |
|---|---|---|---|
| rules (스스로) | 자기 상자만 | `ai: true`일 때, 하루 상한(`features.aiPerDay`) 안에서 | 5분 |
| cards (화면) | 못 바꿈 | 못 부름 | 2초 |
| tools (대화) | 위험 분류대로 승인 | 부를 수 있음 | 대화와 같음 |
| actions (버튼) | 할 일·기억 가능, 그 밖은 `ctx.use`로 승인 카드를 거침 | 부를 수 있음 | 5분 |

틀이 지키는 것:
- **한 기능의 고장이 번지지 않습니다.** 오류, 시간 초과, 모양이 틀린 카드는 그 기능의 문제로만 기록하고 앱과 다른 기능은 계속 돕니다. 끄거나 시간이 지난 일이 늦게 돌아와도 저장하거나 말하지 못합니다.
- **말할 때.** 방해 금지, 조용한 시간, 집중, 대화 중, 시간당 횟수를 `proactive/limiter.js` 하나가 정하고, 그때 못 한 말은 오늘 화면의 소식(최근 20개)으로 남깁니다.
- **남이 쓴 글.** 기능이 자료·일정·팀 글·사내 연결을 읽으면 그 대화는 오염된 것으로 표시되어 뒤이은 저장에 승인이 붙습니다. 버튼의 `ask`로 대화창에 넘어간 말도 처음부터 그렇게 다룹니다.
- **찾아보기(`ctx.ai.look`)**는 대화창과 다른 세션에서 읽기 도구만으로 돌고, 사용자가 말을 걸면 물러났다가 나중에 다시 합니다.

## 13. 작업 카드 `work/`

사내 AI가 이어서 개발하는 방법입니다. 사람이 보는 안내는 [일을 맡기는 법](WORKER.md), 사내 AI가 읽는 안내는 [개발 지침](GLM_GUIDE.md)입니다.

- 카드 한 장(`work/cards/F12.json`)에 왜·결과·고칠 수 있는 파일·지킬 것·합격 시험·사람에게 물을 것이 모두 들어 있습니다. 종류는 기능(F), 사내 연결(C), 다듬기(I), 새 카드(N)입니다.
- `work.cmd start`가 지금 모습을 `work/.snapshot/`에 떠 두고, `check`가 그것과 견주어 **카드에 적힌 파일만 바뀌었는지**부터 봅니다. 그다음 문법, 기능 규칙(`ctx` 밖의 통로·지금 시각·말투), 카드의 약속, 합격 시험, 규격, 전체 시험을 차례로 봅니다. 하나라도 막히면 `done`이 되지 않습니다.
- 합격 시험은 카드에 자료로 적혀 있고 `work/lib/scenario.js`가 가짜 시계·가짜 AI로 실제 틀을 돌려 확인합니다. `tests/features.test.js`가 끝난 카드의 시험을 앱 시험에도 넣습니다.
- `work.cmd try`는 앱을 잠깐 켜서 사내 연결의 읽기 도구를 한 번 부르고 **칸 이름과 종류만** 보여 줍니다. 내용은 나오지 않습니다.

## 14. 속도

기준은 하나입니다. **캐릭터와 창은 절대 멈추지 않고, 누른 것은 바로 보인다.** 본체(main)와 화면은 한 줄로 돌기 때문에, 한 곳에서 100ms를 붙잡으면 캐릭터가 그만큼 굳습니다. `work.cmd speed`가 오래 쓴 사람의 자료(자료 3,000건, 팀 이슈 5,000건, 과제 기록 18,000줄)를 임시로 만들어 기능마다 걸린 시간과 **멈춘 시간**을 잽니다. AI는 부르지 않습니다.

| 하는 일 | 어떻게 빠르게 하나 | 어디 |
|---|---|---|
| 켜기 | 캐릭터 창을 먼저 띄우고 자료를 엽니다. 지난번에 잘 닫은 파일이면 전체 검사를 건너뛰고, 검사와 오늘 백업은 20초 뒤 다른 줄에서 합니다 | `main.js`, `store/keeper.js` |
| 창 열기 | 곧 열 창을 보이지 않게 미리 만듭니다. 마우스가 캐릭터에 닿으면 대화창, 단추에 닿으면 그 창. 열지 않으면 1~3분 뒤 버립니다. 절전 모드에서는 하지 않습니다 | `windows.js`의 `warm`, `cool` |
| 첫 질문 | OpenCode가 뜨자마자 작업 폴더를 한 번 물어 준비를 끝내 둡니다. AI를 부르지 않는 읽기 주소입니다 | `opencode/server.js`의 `warm` |
| 답이 길 때 | 다 쓴 문단은 두고 마지막 문단만 다시 그립니다 | `renderer/chat/chat-stream.js` |
| 자료 목록·찾기 | 목록만 필요하면 `brief: true`(본문 앞 300자). 세 글자부터는 색인으로 찾습니다 | `store/db.js` |
| 팀 폴더 | 폴더의 고친 시각이 그대로면 그 안을 읽지 않고, 읽은 것은 내 PC에 사본을 둡니다. 놓친 것이 없는지 10분마다 뒤에서 전부 확인합니다 | `team/shelf.js` |
| 큰 파일 먹이기, 전체 내보내기, 백업 | 다른 줄(worker)에서 합니다 | `ingest/worker.js`, `store/exportWorker.js`, `store/backupWorker.js` |
| 보관함 받기, 주간 보고, 엑셀 내보내기 | 10ms쯤 일하고 쉬기를 되풀이합니다 | `ledger/sync.js`, `ledger/service.js`의 `weeklyCalm`, `breath.js` |
| 규칙이 새로워진 날 내 기록 다시 보기 | 먼저 나눠서 봐 두고, 고치는 일만 한 묶음으로 합니다. 같은 글은 한 번만 봅니다 | `ledger/keep.js`의 `ready` |
| 창 읽기, 글자 인식 | 도우미 프로그램을 켜 두고 다시 씁니다. 창 도움을 켠 사람만이고 5분 쉬면 끕니다 | `computer/windowsAdapter.js`, `stay.ps1` |
| 진단 | 서로 기다릴 일이 없는 점검은 함께 돌립니다 | `diagnose.js` |

새로 만들 때 지킬 것:

- **50ms 넘게 걸릴 수 있으면 나누거나 따로 돌립니다.** 나누기는 `createBreath()`(`rest.due()`면 `await rest()`), 따로 돌리기는 `ingest/worker.js`를 본보기로 합니다. 크기가 아니라 **걸린 시간**으로 끊습니다. PC마다 빠르기가 다릅니다.
- **기다릴 일이 여럿이면 함께 기다립니다.** 공유 폴더는 왕복이 느려서, 파일 100개를 하나씩 읽으면 100배 걸립니다. 한 번에 16개까지만 합니다.
- **미리 하는 일은 사용자 몰래 무언가를 보거나 보내지 않습니다.** 창을 미리 만들어도 내용은 읽지 않은 것으로 두고, 도우미를 미리 켜도 창을 보지 않고, 두뇌를 데워도 AI를 부르지 않습니다.
- **빠르게 하려고 개인정보 거르기, 승인, 저장한 뒤 다시 읽어 확인하기를 줄이지 않습니다.**
- 새 기능을 만들면 `scripts/speed/sections.js`에 한 줄을 더하고 `work.cmd speed`로 봅니다. `work.cmd speed --save`로 고치기 전 숫자를 남겨 두면 다음에 나란히 보입니다. `tests/speed.test.js`는 작은 자료로 모든 줄이 오류 없이 도는지만 봅니다(진짜 숫자는 PC마다 다릅니다).
