'use strict';
// 대화와 설정 찾기에서 쓴 말을 정해진 설정 값으로 바꾼다.
// 적용한 칸만 기억해 두었다가 값이 그대로일 때 되돌린다.
const { nameOf, cleanName } = require('../../assets/characters/catalog');
const { isPolite } = require('./voices');
const { josa } = require('../josa');
const { SETTINGS, valueAt } = require('./settings-map');

const ALLOWED = new Set([
  'persona.speech', 'app.theme', 'app.textSize', 'app.autostart', 'shortcut.enabled',
  'pet.size', 'pet.visible', 'pet.alwaysOnTop', 'pet.lowPower', 'pet.reactions', 'pet.dnd', 'pet.name',
  'care.enabled', 'proactive.enabled', 'proactive.morning', 'proactive.evening',
  'proactive.quietStart', 'proactive.quietEnd', 'proactive.maxPerHour', 'proactive.habits', 'user.nickname', 'chat.keepPast',
  'approval.mode', 'web.logins', 'web.remember', 'web.browser'
]);

const END = /(?:\s*(?:줘(?:요)?|주세요|줄래(?:요)?))$/;
const CHANGE = /\s*(?:바꿔|해|맞춰)$/;
const TIME = '(?:(오전|오후|아침|낮|저녁|밤|새벽)\\s*)?(\\d{1,2})(?::(\\d{2})|\\s*시(?:\\s*(반|\\d{1,2}\\s*분))?)';
const GREETING = new RegExp('^(아침|퇴근)\\s*인사(?:를)?\\s*' + TIME + '\\s*(?:으로|로|에)?$');
const QUIET = new RegExp('^(?:조용한\\s*시간(?:을|은)?\\s*)?' + TIME + '\\s*부터\\s*' + TIME + '\\s*까지(?:로)?(?:\\s*(조용히))?$');
const bounded = (value, min, max) => Math.max(min, Math.min(max, value));
const change = (path, value, label, place, already) => ({ values: { [path]: value }, label, place, already });
const SWITCHES = [
  [/^항상 위(?:에 두기|에)?$/, 'pet.alwaysOnTop', '캐릭터를 항상 위에 두는 설정이', 'pet'],
  [/^저전력(?: 모드)?$/, 'pet.lowPower', '저전력 모드가', 'pet'],
  [/^(?:캐릭터 )?(?:움직임|반응)$/, 'pet.reactions', '캐릭터 반응이', 'pet'],
  [/^꽃(?: 키우기)?(?: 보이기)?$/, 'care.enabled', '꽃 보이기가', 'pet'],
  [/^(?:빠른 창 )?단축키$/, 'shortcut.enabled', '빠른 창 단축키가', 'look'],
  [/^자동 시작$/, 'app.autostart', '자동 시작이', 'look'],
  [/^방해 금지(?: 모드)?$/, 'pet.dnd', '방해 금지가', 'pet'],
  [/^(?:먼저 말 걸기|알림)$/, 'proactive.enabled', '먼저 말 걸기가', 'proactive']
];
const MANUAL = [
  [/^(?:화면 대신 하기|화면 제어|마우스 제어)$/, 'computer', '화면 대신 하기'],
  [/^(?:(?:파일|폴더) (?:읽기|권한)|폴더 맡기기|내 PC 폴더)$/i, 'folder', '내 PC 폴더'],
  [/^(?:(?:클립보드|복사한 글|창 글자) 읽기|클립보드)$/, 'capabilities', '허락한 것'],
  [/^(?:사내 연결|연결 권한|API 연결)$/, 'connections', '사내 연결'],
  [/^(?:사내 AI|모델|OpenCode|오픈코드)$/i, 'llm', '사내 AI'],
  [/^(?:팀 보관함|과제 기록|동료 권한)$/, 'team', '팀 보관함'],
  [/^(?:메일 폴더|메일 읽기)$/, 'mail', '메일 폴더'],
  [/^(?:업데이트|자동 업데이트)$/, 'update', '새 버전'],
  [/^(?:보관 기간|지난 대화|대화 저장)$/, 'data', '내 데이터']
];

function timeOf(period, digits, clockMinute, words, fallback) {
  let hour = Number(digits);
  const minute = words === '반' ? 30 : Number(clockMinute ?? words?.replace(/\s*분$/, '') ?? 0);
  if (hour > 23 || minute > 59 || (period && (hour < 1 || hour > 12))) return null;
  const half = period || (clockMinute === undefined && fallback);
  if (half && hour >= 1 && hour <= 12) {
    const late = half === '밤' ? hour > 5 && hour < 12 : half === '낮' ? hour === 12 || hour < 6 : /^(?:오후|저녁)$/.test(half); // 밤 12시와 밤 1시는 자정 뒤다
    hour = hour % 12 + (late ? 12 : 0);
  }
  return [hour, minute].map((n) => String(n).padStart(2, '0')).join(':');
}

function timeLabel(time) {
  const [h, m] = time.split(':').map(Number);
  return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + '시' + (m ? ' ' + m + '분' : '');
}

/* "10시부터 7시까지"처럼 오전·오후를 말하지 않은 쪽은 사이가 짧아지게 고른다. 둘 다 말하지 않았으면 밤을 먼저 본다:
   10시~12시에 시작해 여섯 시간이 넘으면 밤, 아니면 낮이다. 13시가 넘거나 09:00처럼 적었으면 그대로 둔다. */
function quietTimes(a, b) {
  const open = ([period, hour, clock]) => !period && clock === undefined && Number(hour) >= 1 && Number(hour) <= 12;
  const plain = ([period, hour]) => !period && !(Number(hour) >= 1 && Number(hour) <= 12); // 22시, 0시
  const both = (t) => ['오전', '오후'].map((half) => timeOf(...t, half));
  const [start, end] = [timeOf(...a), timeOf(...b)];
  if (!start || !end || (!open(a) && !open(b))) return [start, end];
  const hour = Number(a[1]);
  const gap = (from, to) => { const m = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3)); return (m(to) - m(from) + 1440) % 1440 || 1440; };
  if (open(a) && open(b)) {
    const night = hour >= 10 && both(b).some((to) => gap(timeOf(...a, '밤'), to) >= 360 && gap(timeOf(...a, '밤'), to) < 720);
    const from = timeOf(...a, night ? '밤' : hour === 12 || hour < 7 ? '오후' : '오전');
    return [from, both(b).sort((x, y) => gap(from, x) - gap(from, y))[0]];
  }
  if (plain(a) || plain(b)) return [start, end];
  return open(a) ? [both(a).sort((x, y) => gap(x, end) - gap(y, end))[0], end] : [start, both(b).sort((x, y) => gap(start, x) - gap(start, y))[0]];
}

function parseTimes(body) {
  const greeting = body.match(GREETING);
  if (greeting) {
    const morning = greeting[1] === '아침';
    const time = timeOf(...greeting.slice(2), morning ? '오전' : Number(greeting[3]) < 12 && '오후');
    if (!time) return null;
    const label = timeLabel(time);
    return change(morning ? 'proactive.morning' : 'proactive.evening', time,
      greeting[1] + ' 인사를 ' + label + josa(label, '으로', '로'), 'proactive');
  }
  const quiet = body.match(QUIET);
  if (!quiet || (!quiet[9] && !body.startsWith('조용한'))) return null;
  const [start, end] = quietTimes(quiet.slice(1, 5), quiet.slice(5, 9));
  return start && end && {
    values: { 'proactive.quietStart': start, 'proactive.quietEnd': end },
    label: '조용한 시간을 ' + timeLabel(start) + '부터 ' + timeLabel(end) + '까지로', place: 'proactive'
  };
}

const TEXT_SIZES = ['normal', 'large', 'xlarge'];
const TEXT_LABELS = ['보통 크기로', '크게', '제일 크게'];

function parseSize(said, cfg) {
  const body = said.replace(/ (?:원래대로|원래 크기로|기본으로|기본 크기로|처음처럼)(?: (?:되)?돌려)?$/, ' 보통으로');
  // "글씨가 작아", "글자가 잘 안 보여"처럼 불편한 점만 말해도 한 단계 바꾼다
  const trouble = body.match(/^(?:화면 )?(?:글씨|글자)(?: 크기)?(?:가|이|를|을)? (?:좀 |너무 |조금 |더 )?(작아|안 보여|잘 안 보여|키워|커|줄여)(?:요)?$/);
  if (trouble) return parseSize(/^(?:커|줄여)$/.test(trouble[1]) ? '글씨 더 작게' : '글씨 더 크게', cfg);
  const text = body.match(/^(?:글씨|글자)(?: 크기)?(?:를|는)? (?:좀 |조금 )?(더 크게|제일 크게|크게|더 작게|작게|보통(?: 크기로|으로))$/);
  if (text) {
    const current = Math.max(0, TEXT_SIZES.indexOf(cfg.app?.textSize));
    const size = text[1].startsWith('보통') ? 0 : text[1] === '제일 크게' ? 2 :
      bounded(current + (text[1].endsWith('작게') ? -1 : 1), 0, 2);
    return change('app.textSize', TEXT_SIZES[size], '글씨를 ' + TEXT_LABELS[size], 'look');
  }
  const requested = body.match(/^(.+?) (?:좀 |조금 )?(더 크게|더 작게|크게|작게|보통(?: 크기로|으로)|커져|작아져)(?:요)?$/);
  const friend = nameOf(cfg.pet);
  const calls = ['캐릭터', '너', friend];
  const big = body.match(/^(.+?)(?:이|가)? (?:좀 |너무 )(커|작아)(?:요)?$/); // "너 너무 커"
  if (big && calls.includes(big[1])) return parseSize('캐릭터 더 ' + (big[2] === '커' ? '작게' : '크게'), cfg);
  if (!requested || ![...calls, '캐릭터를', '캐릭터 크기', '캐릭터 크기를', '네 크기', friend + '아', friend + '야', friend + ','].includes(requested[1])) return null;
  const size = requested[2];
  const smaller = size === '작아져' || size.endsWith('작게');
  const value = size.startsWith('더 ') ? bounded((cfg.pet?.size ?? 150) + (smaller ? -30 : 30), 90, 220) :
    size.startsWith('보통') ? 150 : smaller ? 110 : 200;
  return change('pet.size', value, '캐릭터를 ' + (size.startsWith('더 ') ? '조금 ' + (smaller ? '작게' : '크게') :
    value === 150 ? '보통 크기로' : smaller ? '작게' : '크게'), 'pet');
}

function parseNames(text) {
  const nickname = text.match(/^나를 (.{1,60}?)(?:이라고|라고) 불러$/);
  if (nickname) {
    const value = Array.from(nickname[1].trim()).slice(0, 20).join('').trimEnd();
    return /[\p{L}\p{N}]/u.test(value) ? change('user.nickname', value, '내 호칭을 ' + value + josa(value, '으로', '로'), 'profile') : null;
  }
  const name = text.match(/^네 이름은 이제 (.{1,60}?)(?:이야|야)$/) || text.match(/^너를 (.{1,60}?)(?:이라고|라고) 부를게$/);
  const value = name && cleanName(name[1]);
  return value ? change('pet.name', value, '내 이름을 ' + value + josa(value, '으로', '로'), 'pet') : null;
}

function parse(text, cfg, loose) {
  const clean = typeof text === 'string' && text.length <= 80 ? text.normalize('NFC').trim().replace(/[.!?。！？]+$/, '').replace(/\s+/g, ' ') : '';
  if (!clean) return null;
  const asked = clean.replace(END, '');
  const body = asked.replace(CHANGE, '');
  if (/^(?:바꾸는 일마다|바꿀 때마다|매번) (?:물어\s*봐|묻기)$/.test(asked)) {
    return change('approval.mode', 'ask', '물어보는 정도를 바꾸는 일마다 묻기로', 'approval');
  }
  if (/^(?:웹 )?로그인(?:을)? (?:기억하지 마|기억하기 꺼)$/.test(asked)) return change('web.logins', false, '웹 로그인 기억하기 끄기', 'web');
  if (/^지난 대화(?:를)? (?:남기지 마|저장하지 마)$/.test(asked)) return change('chat.keepPast', false, '지난 대화 남기기 끄기', 'data');
  if (/^(?:웹에서 )?해낸 길(?:을)? (?:기억하지 마|기억하기 꺼)$/.test(asked)) return change('web.remember', false, '해낸 길 기억하기 끄기', 'web');
  const browser = asked.match(/^(?:웹 브라우저(?:를)? )?(엣지|크롬)(?:로|으로) (?:열어|바꿔)$/);
  if (browser) return change('web.browser', browser[1] === '엣지' ? 'edge' : 'chrome', '브라우저를 ' + browser[1] + '로', 'web');
  const speech = asked.match(/^(?:말투(?:를|는)? )?(반말|존댓말)(?:로)?(?: (말해|써|바꿔|해))?$/);
  const speechCommand = speech && (loose || (asked.startsWith('말투') && speech[2]) || /^(?:말해|써)$/.test(speech[2]));
  if (speechCommand || /^말 (?:편하게 해|놔)$/.test(asked)) {
    const formal = speech?.[1] === '존댓말';
    return change('persona.speech', formal ? 'jondaemal' : 'banmal', '말투를 ' + (formal ? '존댓말로' : '반말로'), 'profile',
      ['이미 반말로 말하고 있어.', '이미 존댓말로 말하고 있어요.']);
  }
  const dark = /^(?:화면(?:을|은)? )?어둡게$/.test(body) || /^다크 ?모드(?:를)? 켜$/.test(asked);
  // 불편한 점만 말해도 된다: "화면이 너무 밝아", "눈부셔"
  const glare = clean.match(/^(?:화면(?:이)? )?(?:너무 |좀 )?(눈부셔|밝아|어두워)(?:요)?$/);
  if (glare && (glare[1] === '눈부셔' || clean.startsWith('화면'))) return parse(glare[1] === '어두워' ? '화면 밝게 해 줘' : '화면 어둡게 해 줘', cfg, loose);
  const light = /^(?:화면(?:을|은)? )?밝게$/.test(body) || /^다크 ?모드(?:를)? (?:꺼|끄기)$/.test(asked);
  if ((asked !== body || loose || / (?:켜|꺼)$/.test(asked)) && (dark || light || loose && /^다크 ?모드$/.test(body))) {
    return change('app.theme', light ? 'light' : 'dark', '화면을 ' + (light ? '밝게' : '어둡게'), 'look',
      ['이미 ' + (light ? '밝게' : '어둡게') + ' 보고 있어.', '이미 ' + (light ? '밝게' : '어둡게') + ' 보고 있어요.']);
  }
  if ((loose || asked !== body) && /^화면 색(?:은|을)? 윈도우(?:를)? 따라가게$/.test(body)) return change('app.theme', 'system', '화면 색을 윈도우와 같게', 'look');

  if (/^(?:캐릭터(?:를)? 숨겨|숨어)$/.test(asked)) return change('pet.visible', false, '캐릭터 숨기기', 'pet');
  if (/^(?:캐릭터(?:를)? 보여|다시 나와)$/.test(asked)) return change('pet.visible', true, '캐릭터 보이기', 'pet');
  if (asked !== body && body === '조용히') return change('pet.dnd', true, '방해 금지 켜기', 'pet');
  if (asked === '이제 말 걸어도 돼') return change('pet.dnd', false, '방해 금지 끄기', 'pet');
  if (/^(?:이제 )?말 (?:좀 )?그만 걸어$/.test(asked)) return parse('먼저 말 걸지 마', cfg, loose);
  if (/^먼저 말 걸(?:어|지 마)$/.test(asked)) return change('proactive.enabled', asked.endsWith('걸어'), '먼저 말 걸기 ' + (asked.endsWith('걸어') ? '켜기' : '끄기'), 'proactive');
  if (/^(?:윈도우|컴퓨터|PC)(?:를|가)? (?:켤 때|켜면|켜질 때)(?:마다)? (?:같이|자동으로|저절로) (?:켜져|켜|시작해)$/i.test(asked)) return change('app.autostart', true, '자동 시작 켜기', 'look');
  if (/^되풀이하는 일(?:을)? (?:묻지 마|물어봐)$/.test(asked)) return change('proactive.habits', asked.endsWith('물어봐'), '되풀이하는 일 묻기 ' + (asked.endsWith('물어봐') ? '켜기' : '끄기'), 'proactive');
  const freq = body.match(/^먼저 말 거는 (?:거|것)(?:는|을)? (가끔만|보통으로|자주)$/);
  if (freq) return change('proactive.maxPerHour', { 가끔만: 1, 보통으로: 3, 자주: 6 }[freq[1]], '먼저 말을 ' + freq[1] + ' 걸도록', 'proactive');

  const sw = asked.match(/^(.+?)(?:을|를)? (켜|꺼|켜기|끄기)$/);
  if (sw && (loose || sw[2].length === 1)) {
    const item = SWITCHES.find(([pattern]) => pattern.test(sw[1]));
    if (item) {
      const [, path, noun, place] = item;
      const on = sw[2].startsWith('켜');
      const label = noun.slice(0, -1) + (on ? ' 켜기' : ' 끄기');
      const state = noun + (on ? ' 이미 켜져 있어' : ' 이미 꺼져 있어');
      return change(path, on, label, place, [state + '.', state + '요.']);
    }
  }

  const names = parseNames(asked);
  if (names) return names;
  const size = parseSize(loose && /^(?:더 크게|더 작게)$/.test(body) ? '캐릭터 ' + body : body, cfg);
  if (size) return size;
  if (loose || asked !== body || /^(?:아침|퇴근)\s*인사.*(?:으)?로$/.test(body)) {
    const timing = parseTimes(body);
    if (timing) return timing;
  }
  if (loose) {
    const item = MANUAL.find(([pattern]) => pattern.test(sw?.[1] || body.replace(/ (?:허용|활성화)$/, '')));
    if (item) return { manual: true, label: item[2], place: item[1] };
  }
  return null;
}

function createTune({ getConfig, isLocked, applySettings, undo, windows }) {
  const speak = (pair) => pair[Number(isPolite(getConfig()))];
  const failed = ['설정을 바꾸지 못했어.', '설정을 바꾸지 못했어요.'];
  const locked = ['팀에서 정해 둔 값이라 못 바꿔.', '팀에서 정해 둔 값이라 못 바꿔요.'];
  const status = (intent, cfg) => ({
    label: intent.label, place: intent.place, manual: Boolean(intent.manual),
    done: Boolean(intent.values && Object.entries(intent.values).every(([key, value]) => valueAt(cfg, key) === value)),
    locked: Boolean(intent.values && Object.keys(intent.values).some((key) => isLocked(key)))
  });

  function write(entries) {
    if (!entries.length || !entries.every(([path, value]) => ALLOWED.has(path) && ['string', 'number', 'boolean'].includes(typeof value))) return;
    const patch = {};
    for (const [path, value] of entries) {
      const [box, key] = path.split('.');
      (patch[box] ||= {})[key] = value;
    }
    applySettings(patch);
  }

  function back(path, before, after) {
    if (isLocked(path)) return { skipped: '팀에서 잠근 설정은 그대로 뒀어' };
    if (valueAt(getConfig(), path) !== after) return { skipped: '그 뒤에 또 바뀐 설정은 그대로 뒀어' };
    try { write([[path, before]]); } catch { /* 저장된 값을 확인한다 */ }
    return valueAt(getConfig(), path) === before ? { did: '설정을 원래대로 돌렸어' } : { skipped: '설정을 되돌리지 못했어' };
  }

  function update(intent) {
    if (!intent) return { ok: false, pair: ['어떤 설정을 바꿀지 모르겠어.', '어떤 설정을 바꿀지 모르겠어요.'] };
    const cfg = getConfig();
    const state = status(intent, cfg);
    const { place, label } = state;
    if (state.manual) return { ok: false, place, pair: ['이건 직접 눌러서 켜 줘.', '이건 직접 눌러서 켜 줘.'] };
    if (state.locked) return { ok: false, place, pair: locked };
    if (state.done) return { ok: true, pair: intent.already || ['이미 그렇게 되어 있어.', '이미 그렇게 되어 있어요.'] };
    const entries = Object.entries(intent.values);
    if (!entries.every(([path, value]) => ALLOWED.has(path) && !SETTINGS[path].widens(valueAt(cfg, path), value))) return { ok: false, place, pair: failed };
    const before = entries.map(([path]) => valueAt(cfg, path));
    try { write(entries.filter(([, value], i) => before[i] !== value)); } catch { /* 일부만 바뀌었는지도 확인한다 */ }
    const next = getConfig();
    for (const [i, [path]] of entries.entries()) {
      const after = valueAt(next, path);
      if (ALLOWED.has(path) && after !== before[i]) undo.add({ kind: 'setting', back: () => back(path, before[i], after) });
    }
    if (!entries.every(([path, value]) => valueAt(next, path) === value)) return { ok: false, place, pair: failed };
    const sentence = label.endsWith('켜기') ? label.slice(0, -2) + '켰' : label.endsWith('끄기') ? label.slice(0, -2) + '껐' :
      label === '캐릭터 숨기기' ? '캐릭터를 숨겼' : label === '캐릭터 보이기' ? '캐릭터가 다시 보이게 했' : label + ' 바꿨';
    return { ok: true, pair: [sentence + '어.', sentence + '어요.'] };
  }

  function match(clean) {
    const intent = parse(clean, getConfig(), false);
    return intent ? { kind: 'tune', text: clean } : null;
  }
  function run(intent, { say }) {
    const cfg = getConfig();
    const wasPolite = isPolite(cfg);
    const target = parse(intent.text, cfg, false);
    const r = update(target);
    if (!r.ok && r.place) windows?.openWith?.('settings', 'settings:show', { id: r.place, word: '' });
    const content = wasPolite !== isPolite(getConfig()) ? speak(r.pair) : say(...r.pair);
    return { ok: r.ok, content };
  }
  function peek(text) {
    const cfg = getConfig();
    const intent = parse(text, cfg, true);
    return intent ? status(intent, cfg) : null;
  }
  function apply(text) {
    const { result, undo: id } = undo.during(() => update(parse(text, getConfig(), true)));
    const message = speak(result.pair);
    return { ok: result.ok, text: message, ...(id && { undo: id }), ...(!result.ok && { error: message, ...(result.place && { place: result.place }) }) };
  }
  return { kinds: ['tune'], match, run, peek, apply };
}

module.exports = { createTune };
