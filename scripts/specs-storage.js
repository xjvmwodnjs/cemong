'use strict';

const { DatabaseSync } = require('node:sqlite');
const { find, captures, anchors } = require('./specs-source');

const main = 'app/main/main.js';
const dbFile = 'app/main/store/db.js';
const schema = 'app/main/store/schema.js';
const keeper = 'app/main/store/keeper.js';
const backup = 'app/main/store/backup.js';
const config = 'app/main/config.js';
const configFile = 'app/main/config-file.js';
const store = 'app/main/store/open.js';
const engine = 'app/main/opencode/engine.js';
const secrets = 'app/main/secrets.js';
const teamIssues = 'app/main/team/store.js';
const knowledge = 'app/main/team/knowledge.js';
const daily = 'app/main/daily.js';
const ledger = 'app/main/ledger/';
const peers = 'app/main/peers/';
const personal = (name) => find(main, new RegExp("path\\.join\\((?:data|realDataDir), '(" + name + ")'\\)"));

const tables = {
  feeds: '먹인 자료의 이름과 정제한 본문 및 메타데이터.',
  feed_search: '먹인 자료의 본문 검색 색인.',
  todos: '개인 할 일과 기한, 상태, 알림 기록.',
  memories: '개인 기억과 업무 이력.',
  memory_search: '개인 기억의 본문 검색 색인.',
  chat: '개인 세션의 대화와 부가 정보.',
  kv: '메일 확인, 알림, 집중과 캐릭터 성장 등에 쓰는 작은 상태 값.'
};

function database() {
  const migrations = captures(find(schema, /const migrations = \[([\s\S]+?)\n\];/), /\x60([\s\S]+?)\x60/g);
  if (!migrations.length) throw new Error(schema + '에서 SQLite 스키마를 읽지 못했어.');
  const cleared = captures(find(dbFile, /wipe\(\) \{\s*transaction\(db, \(\) => db.exec\('([^']+)'\)/), /DELETE FROM (\w+);/g);
  const db = new DatabaseSync(':memory:');
  try {
    for (const sql of migrations) db.exec(sql);
    const rows = db.prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    return {
      source: schema, version: migrations.length, versionPragma: 'user_version',
      tables: rows.map(({ name, type }) => {
        if (!tables[name]) throw new Error(name + ' 표의 설명을 scripts/specs-storage.js에 적어 줘.');
        const parent = type === 'virtual' ? find(schema, new RegExp("CREATE VIRTUAL TABLE " + name + " USING fts5\\([\\s\\S]+?content='(\\w+)'")) : undefined;
        const columns = db.prepare('SELECT name, type, "notnull", pk FROM pragma_table_info(?) ORDER BY cid').all(name)
          .map(({ name, type, notnull, pk }) => ({ name, type, notNull: Boolean(notnull), primaryKey: pk > 0 }));
        return { name, description: tables[name], kind: type, columns, ...(parent ? { indexes: parent } : {}),
          wipe: cleared.includes(parent || name) ? 'clearRows' : 'keep' };
      })
    };
  } finally { db.close(); }
}

const entry = (path, description, wipe, ...sources) => ({ path, description, wipe, sources });

function storageSpec() {
  anchors(main, ['store.wipe()', 'secrets.clearAll()', 'integrations.wipe()', 'opened.cleanArtifacts()', 'cleanConfigArtifacts(', 'log.clearAll()']);
  anchors(config, ['}.bak', '}.bak.tmp']);
  anchors(configFile, ['.broken-', "file + '.tmp'", "file + '.bak'"]);
  anchors(keeper, ['.checked']);
  anchors(store, ["'backups'", '.broken-', '.restore-', '-shm', '-wal']);
  anchors(secrets, ["file + '.connections'", "namedFile + '.tmp'", "namedFile + '.broken'"]);
  anchors(engine, ["'engine-state.json'", "'opencode'"]);
  anchors(teamIssues, ["'issues'"]);
  anchors('app/main/team/shelf.js', ["'team.json'"]);
  anchors(knowledge, ["'knowledge'"]);
  anchors(daily, ["'releases', 'latest.json'"]);
  anchors(ledger + 'setup.js', ["'ledger'"]);
  anchors(ledger + 'storage/folder.js', ["'ledger'", "'log'", "'ledger.json'"]);
  anchors(ledger + 'storage/folder-lock.js', ["'.lock'", "'wx'"]);
  anchors(peers + 'post/folder.js', ["'peers'", "'cards'", "'box'", "'shelf'"]);
  anchors(peers + 'setup.js', ["'(peers)'"]);
  const settings = personal('settings.json');
  const db = personal('cemong.db');
  const key = personal('key.bin');
  const doctor = 'app/main/diagnose.js';
  const doctorReport = find(doctor, /fileName = '([^']+)'/);
  return {
    description: 'PC와 팀 폴더에 저장하는 항목 및 내 데이터 전부 삭제의 적용 범위를 정리합니다.',
    wipeEntry: { channel: 'app:wipeData', sources: ['app/main/ipc.js', main] },
    wipeValues: {
      clearRows: '파일은 두고 데이터와 색인 행을 비웁니다.',
      remove: '파일이나 폴더를 지웁니다.',
      keep: '전체 삭제에서 그대로 둡니다.',
      partial: '대화 세션 정리를 시도하며 파일 자체에는 삭제를 보장하지 않습니다.'
    },
    personal: {
      root: '<appData>/CEmong',
      entries: [
        entry(settings, '사용자가 바꾼 설정과 개인 연결 동의.', 'keep', config, main),
        entry(settings + '.bak', '마지막으로 정상 저장한 설정 사본.', 'remove', config, configFile),
        entry(settings + '.broken-*', '깨진 설정의 조사용 사본.', 'remove', configFile),
        entry(settings + '.tmp 및 ' + settings + '.bak.tmp', '설정과 사본을 바꿔 쓰기 위한 임시 파일.', 'keep', config, configFile),
        entry(db, '업무 내용의 SQLite 저장소. 개인정보를 뺀 글만 들어가고, kv의 privacy 칸에는 뺀 곳 수와 받지 않은 자료 수만 있음.', 'clearRows', dbFile),
        entry(db + '-wal 및 ' + db + '-shm', 'SQLite가 관리하는 변경 기록과 공유 메모리 파일.', 'keep', dbFile, store),
        entry(db + '.checked', '잘 닫은 저장소의 크기, 고친 시각, 마지막 전체 확인 시각. 다음에 켤 때 전체 확인을 건너뛸지 정하는 데만 씀.', 'keep', keeper),
        entry('ledger/*.db 및 SQLite 부속 파일', '과제 장부의 사본과 담을 거리. 저장소마다 파일이 하나이고 저장소에서 다시 받을 수 있음. 팀 저장소에 올린 기록은 지워지지 않음.', 'remove', ledger + 'cache.js', ledger + 'setup.js'),
        entry('team-copy/issues.json 및 knowledge.json', '팀 폴더에서 읽은 이슈와 지식의 사본. 다음에 켰을 때 바뀐 것만 읽는 데 씀. 팀 폴더 설정을 비워도 지움.', 'remove', 'app/main/team/shelf.js', 'app/main/team/service.js'),
        entry('backups/', '날짜별 SQLite 사본과 백업용 임시 파일.', 'remove', backup, store),
        entry('cemong.broken-*.db 및 SQLite 부속 파일', '손상된 DB와 옆에 있던 파일의 조사용 사본.', 'remove', store),
        entry(db + '.restore-*.tmp', '정상 백업을 복원할 때 잠깐 쓰는 사본.', 'remove', store),
        entry(key, '직접 연결 AI의 암호화된 키.', 'remove', secrets),
        entry(key + '.connections 및 .tmp·.broken', '사내 연결과 로그인에 쓰는 암호화 값과 동료 기능의 개인 열쇠, 임시·손상 파일.', 'remove', secrets, peers + 'setup.js'),
        entry(personal('connections.json'), '개인 REST와 MCP 연결 정의.', 'keep', 'app/main/integrations/index.js', main),
        entry(personal('logs') + '/', '가림을 적용한 날짜별 진단 로그.', 'remove', 'app/main/log.js', main),
        entry('engine-state.json', '정리할 OpenCode 세션 ID와 전용 서버의 재시작 정리 정보. 전체 삭제 때 이 목록의 대화를 OpenCode 기록에서도 지웁니다.', 'partial', engine, main),
        entry('opencode/', 'OpenCode를 실행하는 작업 폴더.', 'keep', engine),
        entry(doctorReport, '실행 파일 옆에 쓸 수 없을 때 사용자 폴더에 넣는 가림 처리된 진단 보고서.', 'keep', doctor),
        entry('Electron 기본 프로필 캐시', 'Electron이 관리하는 기본 세션과 실행 캐시.', 'keep', main)
      ],
      database: database()
    },
    shared: {
      root: '<설정 team.dir>',
      configVersion: Number(find(teamIssues, /const defaults = \{ schema: (\d+),/)),
      knowledgeVersion: Number(find(knowledge, /schema: (\d+),/)),
      issueSchema: 'team-issue.schema.json',
      entries: [
        entry('team.json', '팀 이름과 고객·분류 목록.', 'keep', teamIssues),
        entry('issues/<authorId>/<issueId>.json', '작성자가 공유한 이슈 하나와 변경 기록.', 'keep', teamIssues),
        entry('knowledge/<authorId>/<id>.json', '작성자가 공유한 팀 지식 하나.', 'keep', knowledge),
        entry('ledger/ledger.json', '과제 장부의 팀 이름, 관리자, 보존 기간.', 'keep', ledger + 'storage/folder.js'),
        entry('ledger/log/<사람 번호>/<YYYY-MM>.jsonl', '과제와 기록의 변화를 한 줄씩 덧붙인 파일. 형식은 ledger-event.schema.json. 사내 API에 둘 때의 약속은 ledger-storage.json.', 'keep', ledger + 'storage/folder.js', ledger + 'log.js'),
        entry('ledger/log/<사람 번호>/<YYYY-MM>.jsonl.lock', '같은 기록 파일을 덧붙이거나 바꿔 쓸 때만 두는 잠금. 오래된 잠금은 다음에 쓸 때 치움.', 'keep', ledger + 'storage/folder-lock.js'),
        entry('peers/cards/<사람 번호>.json', '동료 기능을 켠 사람의 명함. 별명, 공개 열쇠, 미리 알려 둔 것만 있고 서명이 붙음. 기능을 끄거나 전체 삭제를 하면 거둠. 끊겨 있었으면 이어진 뒤에 거둠.', 'remove', peers + 'post/folder.js', peers + 'seal.js'),
        entry('peers/box/<받는 사람 번호>/<보낸 사람 번호>.<쪽지 번호>.json', '받는 사람만 열 수 있게 봉한 질문과 답. 읽으면 치우고, 안 읽힌 것은 2주 뒤 보낸 쪽이 거둠.', 'keep', peers + 'post/folder.js', peers + 'seal.js'),
        entry('peers/shelf/<사람 번호>.json', '"내 PC가 꺼져 있어도 답하기"를 켠 주제의 자료. 개인정보를 빼고 허락한 사람만 열 수 있게 봉함. 허락을 거두거나 기능을 끄거나 전체 삭제를 하면 거둠. 끊겨 있었으면 이어진 뒤에 거둠.', 'remove', peers + 'post/folder.js', peers + 'leave.js'),
        entry('issues 및 knowledge 아래 .*.tmp', '이슈와 지식 파일 교체에 쓰는 임시 파일.', 'keep', teamIssues, knowledge),
        entry('releases/latest.json', '최신 배포 버전, 변경 안내, 배포 경로.', 'keep', daily)
      ]
    },
    other: [
      entry('<앱 또는 실행 파일 폴더>/policy.json', '팀 기본 설정, 고정 설정과 가림 규칙.', 'keep', main),
      entry('<정책 옆>/connections.json', '팀 REST와 MCP 연결 정의.', 'keep', main),
      entry('<설치 폴더> 및 <설치 폴더>.prev', '배포 파일과 이전 버전 복원본.', 'keep', 'app/main/install.js'),
      entry('<사용자가 고른 경로>', '개인 데이터 내보내기 사본과 승인 후 도구로 저장한 문서.', 'keep', 'app/main/ipc.js', 'app/main/agent/tools/files.js'),
      entry('<임시 폴더>/cemong-demo-* 및 cemong-doctor-*', '연습 실행과 진단에 쓰며 각 실행에서 정리하는 임시 프로필.', 'keep', main, 'app/main/demo.js'),
      entry('<사용자 OpenCode 설정과 로그인 저장소>', 'OpenCode가 별도로 관리하는 설정과 로그인 정보.', 'keep', engine)
    ]
  };
}

module.exports = { storageSpec };
