'use strict';
// 과제 장부의 두 규격: 저장소에 적히는 사건 한 줄(ledger-event)과, 사내 API가 지켜야 할 약속(ledger-storage).
const { STAGES, KINDS, SOURCES, LIMITS, OPS } = require('../app/main/ledger/schema');
const { VERSION } = require('../app/main/ledger/log');
const { PAGE } = require('../app/main/ledger/storage/api');
const { find, revisions } = require('./specs-source');
const { LIMITS: MAIL } = require('../app/main/peers/post');

const base = 'app/main/ledger/';
const text = (maxLength, minLength) => ({ type: 'string', ...(minLength ? { minLength } : {}), maxLength });
const date = { type: 'string', format: 'date' };
const orNull = (s) => ({ anyOf: [s, { type: 'null' }] });
const list = (items, maxItems) => ({ type: 'array', items, maxItems });
const kst = { type: 'string', format: 'date-time' };

function ledgerEventSchema() {
  const id = { type: 'string', pattern: find('app/main/team/schema.js', /&& \/(.+)\/\.test\(value\);/) };
  const print = { type: 'string', pattern: '^[\\da-f]{32}$' };
  const project = { name: text(LIMITS.name, 1), aliases: list(text(LIMITS.alias), LIMITS.aliases), customer: text(LIMITS.customer), goal: text(LIMITS.goal), stage: { enum: Object.keys(STAGES) }, due: orNull(date), tags: list(text(LIMITS.tag), LIMITS.tags) };
  const record = { project: id, kind: { enum: Object.keys(KINDS) }, title: text(LIMITS.title, 1), text: text(LIMITS.text), day: date, due: orNull(date), status: { enum: ['', 'open', 'done'] }, tags: list(text(LIMITS.tag), LIMITS.tags),
    from: { enum: SOURCES }, reply: id, mark: { type: 'string', pattern: '^[\\da-f]{16}$' }, created: kst };
  const other = { into: { type: 'string' }, why: { enum: ['privacy', ''] }, of: { ...id, description: '신고한 사람이 본 글(record.add)의 번호. 그 뒤에 고쳐 쓴 글에는 이 신고가 걸리지 않는다.' } };
  const all = { ...project, ...record, ...other };
  return {
    description: '과제 장부 저장소에 한 줄에 하나씩 쌓이는 사건의 형식을 정합니다. 파일은 <사람 번호>/<YYYY-MM>.jsonl이고(조직별로 나눠 보는 서버에서는 달 뒤에 ~<과제 번호>) 자기 파일에만 덧붙입니다.',
    type: 'object',
    required: ['v', 'id', 'clock', 'at', 'op', 'on', 'body', 'sum'],
    properties: {
      v: { const: VERSION }, id: { ...id, description: '사건 번호.' }, clock: { type: 'integer', minimum: 1, description: '지금까지 본 가장 큰 값 다음 수. 순서를 정하는 데 쓴다.' }, at: kst,
      op: { enum: Object.keys(OPS) }, on: { ...id, description: '바뀐 과제나 기록의 번호.' }, in: { ...id, description: '기록이 속한 과제 번호.' },
      by: { ...text(40), description: '올린 사람이 정한 별명. 실명은 적지 않는다.' }, set: { type: 'object', description: '바뀐 칸과 새 값.' }, salt: { type: 'string' },
      body: { ...print, description: '내용의 지문.' }, sum: { ...print, description: '앞줄과 이어지는 표시.' }, gone: { description: '내용을 지운 날. 이때 set, salt, by가 없다.', type: ['string', 'boolean'] },
      over: { anyOf: [{ const: true }, id], description: '보존 기간이나 신고 기한이 다 돼 지웠다는 표시. 신고 줄이면 그 신고의 of. 고쳐 쓰려고 옛 줄을 지웠을 때는 없다.' }
    },
    additionalProperties: false,
    oneOf: [{ required: ['set', 'salt'] }, { required: ['gone'] }],
    allOf: Object.entries(OPS).map(([op, fields]) => ({ if: { properties: { op: { const: op } } }, then: { properties: { set: { type: 'object', additionalProperties: false, properties: Object.fromEntries(fields.map((k) => [k, all[k]])) } } } })),
    $comment: '첨부, 원본 파일, 그림을 담는 칸은 없습니다. 모든 글은 app/main/ledger/service.js에서 개인정보를 뺀 뒤 적힙니다. 지문과 이어짐 표시는 실수나 변조를 알아채는 용도이며 전자 서명이 아닙니다.',
    'x-cemong-labels': { stage: STAGES, kind: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.label])) },
    'x-cemong-sources': revisions(base + 'schema.js', base + 'log.js')
  };
}

function ledgerStorageSpec() {
  const names = find('app/main/integrations/schema.js', /const LEDGER_TOOLS = \[(.+)\];/).match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const name = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}/\\d{4}-(?:0[1-9]|1[0-2])(?:~[A-Za-z0-9_-]{1,64})?\\.jsonl$', description: '파일 이름. <사람 번호>/<YYYY-MM>.jsonl. 조직별로 나눠 보는 서버에서만 달 뒤에 ~<과제 번호>' };
  const size = { type: 'integer', minimum: 0, description: '파일 전체의 바이트 수(UTF-8). 글자 수가 아님' };
  const tag = { type: 'string', minLength: 1, description: '내용이 바뀌면 반드시 달라지는 글(번호나 지문)' };
  const op = (description, args, required, response, rules, errors = {}) => ({ description, arguments: { type: 'object', properties: args, required }, response: { type: 'object', ...response }, rules, errors });
  const changed = { properties: { size, tag }, required: ['size', 'tag'] };
  const operations = {
    segments: op('파일 목록', { from: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: '이 달부터의 파일만' }, page: { type: 'string', description: '앞 응답의 next' } }, ['from'],
      { properties: { items: { type: 'array', items: { type: 'object', properties: { name, size, tag }, required: ['name', 'size', 'tag'] } }, next: { type: 'string', description: '다음 쪽이 있을 때만' }, org: { type: 'string', minLength: 1, description: '조직별로 나눠 볼 때만. 지금 보이는 범위의 지문' } }, required: ['items'] },
      ['모든 사람의 파일을 돌려준다. 조직별로 나눠 볼 때는 이 사람이 볼 수 있는 것만 주고 org를 함께 준다.', '파일이 없으면 items는 빈 목록이다. 오류를 빈 목록으로 바꾸지 않는다.']),
    read: op('파일을 from 바이트부터 읽기', { name, from: size, limit: { type: 'integer', minimum: 1, maximum: PAGE } }, ['name', 'from', 'limit'],
      { properties: { text: { type: 'string' }, size, tag: { ...tag, description: '목록의 tag와 같은 값. 없어도 되지만, 주면 나눠 읽는 사이에 파일이 바뀐 것을 앱이 알아보고 처음부터 다시 읽는다' } }, required: ['text', 'size'] },
      ['text는 limit 바이트를 넘지 않는다.', '글자(UTF-8) 가운데서 자르지 않는다. 잘릴 것 같으면 그 글자 앞에서 멈춘다.', 'size는 자른 길이가 아니라 파일 전체의 바이트 수다.'], { 404: '없는 파일' }),
    append: op('파일 끝에 붙이기', { name, at: size, text: { type: 'string' } }, ['name', 'at', 'text'], changed,
      ['지금 크기가 at과 같을 때만 붙인다. 확인과 붙이기는 한 번에(잠금이나 조건부 쓰기) 한다.', '없는 파일이면 at이 0일 때 새로 만든다.', '요청한 사람의 번호와 파일 이름의 번호가 같은지 서버가 확인하기를 권한다.'], { 409: '크기가 다름. 아무것도 바꾸지 않는다.' }),
    replace: op('파일을 통째로 바꾸기(내용 지우기에만 씀)', { name, tag, text: { type: 'string' } }, ['name', 'tag', 'text'], changed,
      ['지금 tag가 요청과 같을 때만 바꾼다.', '한 달치 파일을 통째로 보내므로 다른 요청보다 크다(maxReplaceBytes). 앞에 프록시가 있으면 프록시의 요청 크기 제한도 늘린다. 서버는 파일이 이 크기를 넘기 전에 append를 413으로 거절한다.', '예전 내용을 서버의 휴지통이나 이력에 남기지 않기를 권한다. 개인정보를 거두는 데 쓰기 때문이다.'], { 409: 'tag가 다름. 아무것도 바꾸지 않는다.' }),
    info: op('팀 설정 읽기', {}, [], { properties: { text: { type: 'string', description: '저장한 글 그대로. 아직 없으면 빈 글' } }, required: ['text'] }, []),
    save_info: op('팀 설정 쓰기', { text: { type: 'string', maxLength: 65536 } }, ['text'], {}, ['성공하면 2xx만 돌려주면 된다.'])
  };
  if (Object.keys(operations).join() !== names.join()) throw new Error('scripts/specs-ledger.js의 여섯 가지 일과 app/main/integrations/schema.js의 LEDGER_TOOLS가 달라.');
  // 동료 CE몽끼리 묻고 답하는 우편함. 장부의 여섯 가지와 달리 없어도 되고, 길 하나로 모두 한다.
  const person = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' };
  const letter = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}\\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\\.json$', description: '쪽지 이름. <보낸 사람 번호>.<쪽지 번호>.json' };
  const items = (of) => ({ properties: { items: { type: 'array', items: of } }, required: ['items'] });
  const sealed = { properties: { text: { type: 'string', description: '저장한 글 그대로. 없으면 빈 글' } }, required: ['text'] };
  const way = (description, args, response, rules) => ({ description, arguments: args, response: { type: 'object', ...response }, rules });
  const mail = {
    description: '동료 우편함. 동료 기능을 쓸 때만 필요하다. 요청은 {do, id, name, text} 하나이고, 쓰지 않는 값은 빈 글로 온다.',
    tool: 'mail', reference: 'server/post.js', source: base.replace('ledger', 'peers') + 'post/index.js',
    maxBytes: { card: MAIL.card, letter: MAIL.letter, shelf: MAIL.shelf },
    do: {
      cards: way('모두의 명함', { name: '앞쪽의 마지막 번호. 처음이면 빈 글' }, { properties: { items: { type: 'array', items: { type: 'object', properties: { id: person, text: { type: 'string' } }, required: ['id', 'text'] } }, next: { ...person, description: '다음 쪽이 있을 때만' } }, required: ['items'] }, ['로그인한 누구나 읽는다.', '응답이 2MB를 넘지 않게 나눠 준다.']),
      card: way('내 명함 두기', { id: person, text: 'text가 빈 글이면 거둔다' }, {}, ['id가 로그인한 본인의 번호일 때만. 관리자도 남의 것은 바꾸지 못한다.']),
      put: way('쪽지 넣기', { id: person, name: letter, text: '봉한 글' }, {}, ['name의 보낸 사람 번호가 본인일 때만.', '같은 이름이 이미 있으면 그대로 두고 성공으로 답한다.', '받는 사람의 명함이 없으면 409.', '받는 사람의 칸이 가득 차 지금 못 넣으면 423. 앱이 나중에 다시 넣는다. 요청이 너무 많다는 429와 섞지 않는다.']),
      names: way('내 칸의 쪽지 이름', { id: person }, items(letter), ['본인의 칸만.', '없으면 빈 목록이다. 오류를 빈 목록으로 바꾸지 않는다.']),
      read: way('쪽지 읽기', { id: person, name: letter }, sealed, ['본인의 칸만.']),
      drop: way('쪽지 치우기', { id: person, name: letter }, {}, ['받은 사람이나 보낸 사람만.', '이미 없어도 성공으로 답한다.']),
      shelf: way('꺼져 있을 때 볼 묶음 두기', { id: person, text: 'text가 빈 글이면 거둔다' }, {}, ['본인만.']),
      open: way('다른 사람이 맡겨 둔 묶음', { id: person }, sealed, ['로그인한 누구나 받는다. 허락받은 사람만 열 수 있게 앱이 봉해 둔다.'])
    },
    note: '글은 모두 앱이 봉한 것이라 서버는 내용을 볼 수 없습니다. 누가 누구에게 언제 물었는지도 접속 기록에 남기지 않습니다.'
  };
  // 이슈와 팀 지식을 팀 폴더 없이 서버에 두는 게시판. 팀 폴더를 쓰면 없어도 된다.
  const shelf = { enum: ['issues', 'knowledge'] };
  const note = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,64}$', description: '글 이름. <올린 사람 번호>/<글 번호>' };
  const board = {
    description: '팀 게시판. 팀 폴더 없이 이슈와 팀 지식을 서버에 둘 때 필요하다. 요청은 {do, shelf, name, text} 하나이고, 쓰지 않는 값은 빈 글로 온다.',
    tool: 'board', reference: 'server/board.js', source: base.replace('ledger', 'team') + 'shelf-api.js',
    maxBytes: { item: 256 * 1024 },
    do: {
      list: way('이름과 지문의 목록', { shelf, name: '앞쪽의 마지막 이름. 처음이면 빈 글', text: '전에 받은 mark. 없으면 빈 글' },
        { properties: { mark: { type: 'string', minLength: 1, description: '목록 전체의 지문. 글이 하나라도 바뀌면 달라진다' }, same: { type: 'boolean', description: 'text가 지금 mark와 같을 때만 true. 이때 items는 없다' }, items: { type: 'array', items: { type: 'array', description: '[글 이름, 그 글의 지문]', items: { type: 'string' }, minItems: 2, maxItems: 2 } }, next: { ...note, description: '다음 쪽이 있을 때만' } }, required: ['mark'] },
        ['로그인한 누구나 읽는다.', '이름 차례로 준다.', '없으면 빈 목록이다. 오류를 빈 목록으로 바꾸지 않는다.']),
      read: way('글 읽기', { shelf, text: '글 이름의 목록을 JSON으로 적은 글. 500개까지' },
        { properties: { items: { type: 'array', minItems: 1, items: { type: 'object', properties: { name: note, text: { type: 'string', description: '저장한 글 그대로. 없으면 빈 글' } }, required: ['name', 'text'] } } }, required: ['items'] },
        ['로그인한 누구나 읽는다.', '물은 차례대로 앞에서부터, 응답이 2MB를 넘지 않을 만큼만 준다. 적어도 하나는 준다. 나머지는 앱이 다시 묻는다.']),
      put: way('올리거나 고치기', { shelf, name: note, text: '저장할 글' }, {}, ['name의 올린 사람 번호가 본인일 때만. 관리자도 남의 것은 바꾸지 못한다.', '같은 이름이 있으면 바꾼다.']),
      drop: way('거두기', { shelf, name: note }, {}, ['본인 것만.', '이미 없어도 성공으로 답한다.']),
      about: way('서버 담당이 둔 글', {}, { properties: { team: { type: 'string', description: '팀 이름과 분류표(team.json의 글). 없으면 빈 글' }, release: { type: 'string', description: '새 버전 소식(releases/latest.json의 글). 없으면 빈 글' } }, required: ['team', 'release'] }, ['로그인한 누구나 읽는다.']),
      part: way('새 버전의 파일을 한 조각', { name: { type: 'string', pattern: '^[0-9a-f]{64}$', description: '파일의 지문. releases/files/<지문>.gz를 읽는다' }, text: { type: 'string', pattern: '^[0-9]{1,12}$', description: '몇 번째 바이트부터인지' } },
        { properties: { size: { type: 'integer', minimum: 0, description: '파일 전체의 바이트. 그런 파일이 없으면 0' }, data: { type: 'string', description: 'text 자리부터 이어지는 바이트를 base64로 적은 글. 끝이면 빈 글' } }, required: ['size', 'data'] },
        ['로그인한 누구나 읽는다.', '한 번에 700,000바이트까지 준다. 더 적게 줘도 앱이 이어서 묻는다.', '파일은 담당자가 release.cmd로 서명해 둔 것이라 서버는 고치지 않고 그대로 준다.', '누가 무엇을 받았는지 적거나 세지 않는다.', '자동 업데이트에만 쓴다. 없으면 새 버전을 스스로 받지 못할 뿐 나머지는 그대로 된다.'])
    }
  };
  // 조직별로 나눠 보기. 사내 Flask 서버에만 있다. 없으면 모두가 모두의 것을 본다.
  const list = (description) => ({ type: 'array', description, items: { type: 'object' } });
  const org = {
    description: '조직별로 나눠 보기. 요청은 {do, id, name, text} 하나이고, 쓰지 않는 값은 빈 글로 온다. 규칙은 docs/ORG.md.',
    tool: 'org', reference: 'server-flask/cemong_store/org.py', source: base + 'org.js',
    do: {
      me: way('내 자리와 조직도', { name: '지금 쓰는 별명' }, { properties: { on: { type: 'boolean', description: '조직 기능을 켰는지. false면 나머지가 없다' }, boss: { type: 'boolean', description: '중앙 담당자인지' }, units: list('조직도 [{id, name, up}]. up은 위 조직의 id이고 팀이면 빈 글'), seats: list('내 자리 [{id, unit, role}]. role은 member, lead, staff'), asks: list('내가 낸 신청. seats와 같은 모양'), leads: { type: 'array', items: person }, waiting: { type: 'integer', minimum: 0, description: '내가 답할 신청의 수' } }, required: ['on'] }, ['로그인한 누구나.']),
      ask: way('자리 신청', { text: 'JSON {unit, role, alias, word, also}' }, {}, ['로그인 이름은 답할 때까지만 둔다.']),
      cancel: way('내 신청 거두기', { id: '신청 번호' }, {}, ['본인만.']),
      asks: way('내가 답할 신청', {}, items({ type: 'object' }), ['담당자 자리는 그 위의 조직장과 중앙 담당자, 조직장과 스태프 자리는 중앙 담당자에게만.', '내 신청은 내가 답하지 못한다.']),
      answer: way('확인하거나 거절하기', { id: '신청 번호', text: { enum: ['yes', 'no'] } }, {}, ['asks와 같은 사람만.']),
      people: way('내가 거둘 수 있는 자리', {}, items({ type: 'object' }), ['asks와 같은 범위만.']),
      remove: way('자리 거두기', { id: '자리 번호' }, {}, ['people에 보이는 것과 내 자리만.']),
      units: way('조직도 고치기', { text: 'units의 JSON 전체' }, {}, ['중앙 담당자만.', '사람이나 과제가 남아 있는 조직은 지우지 못한다(409).', '팀 하나 아래로 세 층까지.']),
      scopes: way('볼 수 있는 과제와 글이 어디까지 보이는지', { name: '앞쪽의 마지막 이름. 처음이면 빈 글' }, { properties: { items: { type: 'array', items: { type: 'array', description: '[과제 번호나 글 이름, 조직의 id, 내가 바꿀 수 있는지]', minItems: 3, maxItems: 3 } }, next: { type: 'string' } }, required: ['items'] }, ['볼 수 있는 것만.']),
      scope: way('보이는 곳 바꾸기', { id: '과제 번호나 선반/사람/글 번호', name: '곧 만들 과제면 내 사람 번호', text: '조직의 id' }, {}, ['만든 사람, 그 위의 조직장, 중앙 담당자만.', '내 자리와 이어진 조직으로만.']),
      roster: way('사람 번호마다 어느 조직인지', {}, items({ type: 'array', minItems: 3, maxItems: 3 }), ['로그인한 누구나 읽는다. 별명과 로그인 이름은 없다.'])
    }
  };
  return {
    description: '과제 장부를 사내 서버에 둘 때 서버가 지켜야 할 약속입니다. 주소, 인증, 값 이름은 connections.json의 연결 하나(for: "ledger")가 정합니다.',
    transport: { encoding: 'JSON, UTF-8', maxRequestBytes: 2 * 1024 * 1024, maxReplaceBytes: 16 * 1024 * 1024 + 4096, maxResponseBytes: 2 * 1024 * 1024, auth: ['none', 'bearer', 'header', 'basic', 'oauth', 'windows'] },
    operations,
    mail,
    board,
    org,
    check: { command: 'ledger.cmd check', source: base + 'storage/contract.js', note: '빈 저장소면 약속을 하나씩 모두 확인하고, 이미 쓰는 저장소면 읽기만 확인합니다.' },
    alternatives: { folder: base + 'storage/folder.js', template: base + 'storage/_template.js' },
    sources: revisions(base + 'storage/api.js', base + 'storage/contract.js')
  };
}
module.exports = { ledgerEventSchema, ledgerStorageSpec };
