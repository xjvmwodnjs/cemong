'use strict';

const { DEFAULTS, ENUMS, RANGES, TIMES } = require('../config');
const { CAST, WARDROBE } = require('../../assets/characters/catalog');
const { opens } = require('../folder/reach');

const valueAt = (cfg, key) => { const [group, field] = key.split('.'); return cfg[group]?.[field]; };
const never = () => false;
const on = (_from, to) => to === true;
const up = (from, to) => to > from;
const adds = (from, to) => to.some((item) => !from.includes(item));
const removes = (from, to) => adds(to, from);
const changesAllowList = (from, to) => adds(from, to) || (from.length > 0 && !to.length);
const order = (...values) => (from, to) => values.indexOf(to) > values.indexOf(from);
const target = (_from, to) => Boolean(to);
const limit = (from, to) => to === 0 || (from !== 0 && to > from);
const retention = (from, to) => to > 0 && (from === 0 || to < from);

const NOT_BY_TALK = Object.freeze({
  'user.id': '앱이 붙이는 내 번호야.',
  'pet.x': '캐릭터를 옮긴 자리를 앱이 적어 둬.',
  'pet.y': '캐릭터를 옮긴 자리를 앱이 적어 둬.',
  'update.key': '새 버전을 확인하는 팀의 배포 열쇠야.',
  'update.keys': '새 버전을 확인하는 팀의 배포 열쇠 목록이야.',
  'app.firstRunDone': '첫 안내를 마쳤는지 앱이 적어 둬.',
  'guide.seen': '이미 본 안내를 앱이 적어 둬.'
});

function item(place, key, name, { say = [], values, widens = never, effect } = {}) {
  const value = valueAt(DEFAULTS, key);
  const range = RANGES[key];
  const choices = values || (typeof value === 'boolean' ? { true: '켜기', false: '끄기' } : null)
    || (ENUMS[key] && Object.fromEntries(ENUMS[key].map((v) => [v, v])))
    || (range ? `${range[0]}부터 ${range[1]}까지` : TIMES.has(key) ? '00:00부터 23:59까지' : Array.isArray(value) ? '한 항목씩 더하거나 빼기' : '글로 적기. 비우려면 빈칸');
  return Object.freeze({ key, name, say: [name, ...say], values: choices, widens, place, effect });
}

const entries = [];
const section = (place, rows) => entries.push(...rows.map((row) => item(place, ...row)));
const enabling = { widens: on, effect: '꺼 두었던 일을 다시 할 수 있어.' };
const adding = { widens: adds, effect: '내가 볼 수 있거나 쓸 수 있는 곳이 늘어나.' };
const changing = { widens: target, effect: '새로 고른 곳이나 도구를 쓰게 돼.' };
const deleting = { widens: retention, effect: '보관 기간이 지나면 자료와 대화가 지워져. 이미 지워진 기록은 되돌릴 수 없어.' };

section('approval', [
  ['approval.mode', '물어보는 정도', {
    say: ['승인', '그만 물어봐', '알아서 해', '중요한 것만', '바꿀 때마다'],
    values: { ask: '바꾸는 일마다 묻기', smart: '중요한 것만 묻기', auto: '알아서 하기' },
    widens: order('ask', 'smart', 'auto'), effect: '앞으로 내가 묻지 않고 할 수 있는 일이 늘어나.'
  }]
]);
section('profile', [
  ['user.name', '내 이름'], ['user.nickname', '나를 부를 이름', { say: ['호칭', '내 별명'] }],
  ['persona.speech', '말투', { values: { banmal: '반말', jondaemal: '존댓말' } }]
]);
section('pet', [
  ['pet.character', '캐릭터', { values: Object.fromEntries(CAST.map(({ id, kind }) => [id, kind])) }],
  ['pet.name', '캐릭터 이름'], ['pet.size', '캐릭터 크기', { say: ['캐릭터 작게', '캐릭터 크게'] }],
  ['pet.dress', '모자', { say: ['옷', '옷장'], values: { auto: '알아서 고르기', none: '안 쓰기', ...Object.fromEntries(WARDROBE.map(({ id, name }) => [id, name])) } }],
  ['pet.alwaysOnTop', '항상 위에 두기'], ['pet.lowPower', '저전력'], ['pet.dnd', '방해 금지'],
  ['pet.visible', '캐릭터 보이기'], ['pet.reactions', '캐릭터 반응'], ['care.enabled', '꽃 키우기']
]);
section('look', [
  ['shortcut.enabled', '빠른 창 단축키'], ['shortcut.quick', '빠른 창을 여는 키'],
  ['app.autostart', '컴퓨터를 켤 때 함께 시작', { say: ['자동 시작'] }],
  ['app.theme', '화면 색', { say: ['밝게', '어둡게'], values: { light: '밝게', dark: '어둡게', system: '윈도우와 같게' } }],
  ['app.textSize', '글씨 크기', { say: ['글자 크기'], values: { normal: '보통', large: '크게', xlarge: '아주 크게' } }]
]);
section('proactive', [
  ['proactive.enabled', '먼저 말 걸기'], ['proactive.morning', '아침 인사 시각'], ['proactive.evening', '퇴근 인사 시각'],
  ['proactive.quietStart', '조용한 시간 시작'], ['proactive.quietEnd', '조용한 시간 끝'],
  ['proactive.maxPerHour', '한 시간에 먼저 말 거는 횟수'],
  ['proactive.habits', '되풀이하는 일 챙기기', { say: ['되풀이하는 일 묻지 마'] }]
]);
section('llm', [
  ['engine.kind', '대답하는 도구', { ...changing, values: { opencode: '이 PC의 OpenCode', api: '연결된 AI 서버' } }],
  ['engine.level', '대답 도구에 보여 줄 기능', { ...changing, values: { auto: '알아서 맞추기', full: '모두 보여 주기', simple: '간단하게 보여 주기', text: '글로 알려 주기' } }],
  ['opencode.path', 'OpenCode 실행 파일', { widens: () => true, effect: '앞으로 실행할 프로그램을 바꿔.' }],
  ['opencode.model', 'OpenCode 대답 모델', changing], ['opencode.imageModel', 'OpenCode 그림 모델', changing],
  ['opencode.fastModel', 'OpenCode 빠른 모델', changing], ['opencode.allowedProviders', 'OpenCode에서 쓸 수 있는 곳', adding],
  ['opencode.transport', 'OpenCode 연결 방법', { ...changing, values: { auto: '알아서 고르기', server: '뒤에서 연결하기', cli: '명령으로 부르기' } }],
  ['opencode.maxCallsPerMinute', 'OpenCode를 분마다 부를 수 있는 횟수', { widens: limit, effect: '같은 시간에 더 자주 부를 수 있어.' }],
  ['opencode.timeoutSec', 'OpenCode 대답을 기다리는 시간(초)'],
  ['llm.baseUrl', 'AI 서버 주소', { widens: target, effect: '서버로 대화할 때 이 주소로 글을 보내. 연결에 쓰는 열쇠가 있으면 그 주소에 함께 보내.' }],
  ['llm.model', '서버에서 쓸 모델', changing],
  ['llm.temperature', '대답의 다양함'], ['llm.maxTokens', '대답 길이 한도', { widens: up, effect: '한 번에 더 긴 대답을 받을 수 있어.' }],
  ['llm.timeoutSec', '서버 대답을 기다리는 시간(초)'],
  ['llm.maxContextChars', '서버에 보낼 글자 수 한도', { widens: up, effect: '한 번에 서버에 보낼 수 있는 글이 늘어나.' }],
  ['llm.toolMode', '서버에서 도구를 쓰는 방법', { ...changing, values: { auto: '알아서 고르기', native: '서버의 도구 부르기', text: '글로 도구 부르기' } }],
  ['pictures.show', '이미지 모델에게도 보여 주기', { say: ['그림'], widens: on, effect: '그림에서 개인정보가 보이는 줄을 가린 뒤 이미지 모델에 보내.' }]
]);
section('capabilities', [
  ['capabilities.todo', '할 일 챙기기'], ['capabilities.memory', '나에 대한 기억'], ['capabilities.feed', '먹인 자료 읽기'],
  ['capabilities.clipboard', '복사한 글 읽기'], ['capabilities.window', '창 글자 읽기'],
  ['capabilities.apps', '앱 열기'], ['capabilities.team', '팀과 나누기'], ['capabilities.computer', '화면 대신 하기 허용'],
  ['capabilities.connections', '사내 연결 쓰기'], ['capabilities.features', '비서 기능 쓰기'], ['capabilities.peers', '동료 CE몽과 잇기'],
  ['capabilities.web', '웹 대신 보기'], ['capabilities.papers', '문서 만들고 고치기']
].map(([key, name]) => [key, name, enabling]));
section('folder', [
  ['folder.scope', '폴더를 어디까지 열지', { say: ['폴더 권한', '모든 폴더', '컴퓨터 전체'], values: { pick: '그때그때 골라 줄게', list: '정해 둔 폴더만', all: '이 PC의 모든 폴더' }, widens: order('pick', 'list', 'all'), effect: '묻지 않고 열 수 있는 폴더가 늘어나.' }],
  ['folder.places', '정해 둔 폴더', { say: ['폴더 권한', '폴더 허락', '허용 폴더', '하위 폴더', '읽기만'], values: '폴더 주소 한 줄씩. 그냥 적으면 아래 폴더까지 고칠 수 있고, 뒤에 |only를 붙이면 그 폴더만, |read를 붙이면 읽기만. 같은 폴더를 다시 더하면 바뀐다. folder.scope가 list나 all일 때 쓰인다', widens: opens, effect: '내가 열거나 고칠 수 있는 폴더가 늘어나.' }],
  ['files.allowedDirs', '전에 골라 둔 폴더', adding],
  ['capabilities.folder', '대화에서 폴더 맡기기', enabling], ['capabilities.files', '파일 찾고 읽고 저장하기', enabling],
  ['folder.run', '맡은 폴더에서 명령 돌리기', enabling], ['folder.trust', '맡은 폴더를 묻지 않고 고치게 하기', enabling]
]);
section('features', [
  ['features.off', '꺼 둔 비서 기능', { widens: removes, effect: '꺼 둔 비서 기능이 다시 켜질 수 있어.' }],
  ['features.on', '켠 비서 기능', adding],
  ['features.aiPerDay', '비서 기능에서 하루에 AI를 부를 수 있는 횟수', { widens: up, effect: '비서 기능이 AI를 더 자주 부를 수 있어.' }]
]);
section('connections', [
  ['connections.disabled', '꺼 둔 사내 연결', { widens: removes, effect: '꺼 둔 연결을 다시 쓸 수 있어.' }],
  ['connections.enabledMine', '켠 내 사내 연결', adding],
  ['connections.allowedHosts', '허용한 사내 사이트', { widens: changesAllowList, effect: '연결할 수 있는 사이트가 달라져. 목록이 비면 이 목록으로는 사이트를 가리지 않아.' }],
  ['sync.on', '저절로 가져올 자료', adding], ['sync.chat', '메신저 글 저절로 가져오기', enabling]
]);
section('packs', [['packs.enabled', '켜 둔 업무 묶음', adding]]);
section('mail', [
  ['mail.folder', '메일을 가져올 폴더', changing], ['mail.extensions', '읽을 메일 파일 종류', adding],
  ['mail.everyMin', '새 메일을 살피는 간격(분)', { widens: (a, b) => b < a, effect: '새 메일을 더 자주 살펴.' }]
]);
section('team', [
  ['team.dir', '팀 공유 폴더', changing], ['team.alias', '팀에 보이는 내 별명', changing],
  ['ledger.store', '팀 과제 기록을 두는 곳', { ...changing, values: { folder: '팀 공유 폴더', api: '팀 서버' } }],
  ['ledger.everyMin', '팀 기록을 맞추는 간격(분)', { widens: (a, b) => b < a, effect: '팀과 기록을 더 자주 맞춰.' }],
  ['ledger.collect', '팀 과제 자료 챙기기', enabling], ['ledger.auto', '묻지 않고 담을 과제', adding],
  ['peers.reply', '동료가 물었을 때', { values: { ask: '나한테 먼저 묻기', auto: '알아서 답하기' }, widens: order('ask', 'auto'), effect: '동료에게 물어보지 않고 답할 수 있어.' }],
  ['peers.awake', '동료의 부탁을 기다리기', enabling], ['peers.offer', '동료에게 물어보기 제안', enabling]
]);
section('web', [
  ['web.browser', '브라우저', { values: { auto: '알아서 고르기', edge: '엣지', chrome: '크롬', inner: '앱 안에서 열기' } }],
  ['web.remember', '웹에서 해낸 길 기억하기', enabling], ['web.logins', '웹 로그인 기억하기', enabling]
]);
section('computer', [
  ['computer.mode', '화면 대신 하는 정도', { say: ['화면 대신 하기'], values: { off: '끄기', guide: '어디를 누를지 알려 주기', background: '뒤에서 보기', drive: '대신 누르고 적기' }, widens: order('off', 'guide', 'background', 'drive'), effect: '화면에서 내가 대신 할 수 있는 일이 늘어나.' }],
  ['computer.adapter', '화면을 다루는 도구', { ...changing, values: { windows: '윈도우 기본 도구', opendive: 'OpenDive' } }],
  ['computer.urlHosts', '화면에서 열 수 있는 사이트', { widens: changesAllowList, effect: '내가 열거나 맡을 수 있는 사이트가 달라져.' }],
  ['computer.apps', '화면을 맡을 수 있는 앱', { widens: changesAllowList, effect: '내가 맡을 수 있는 앱이 달라져.' }],
  ['computer.tasks', '창 하나를 맡아 여러 단계 이어 하기', enabling], ['computer.direct', '화면을 대신 맡아 하기', enabling],
  ['computer.offer', '화면 대신 하기 제안', enabling]
]);
section('update', [['update.auto', '새 버전 저절로 받기', enabling], ['update.early', '새 버전 미리 받기', enabling]]);
section('data', [
  ['app.keepDays', '기록 보관 기간(일)', { ...deleting, values: '0일은 계속 보관. 1일부터 3650일까지' }],
  ['chat.keepPast', '지난 대화 남기기', { widens: on, effect: '새 대화를 열면 지금 대화를 지난 대화에 남겨.' }],
  ['chat.forms', '자주 쓰는 말', { widens: removes, effect: '담아 둔 말을 목록에서 지워.' }],
  ['documents.sealed', '잠긴 문서를 읽는 범위', { values: { off: '읽지 않기', mine: '이 PC에서만', team: '보통 자료처럼 다루기' }, widens: order('off', 'mine', 'team'), effect: '잠긴 문서를 읽거나 다른 곳에서 쓸 수 있는 범위가 넓어져.' }]
]);

const SETTINGS = Object.freeze(Object.fromEntries(entries.map((entry) => [entry.key, entry])));
module.exports = { SETTINGS, NOT_BY_TALK, valueAt };
