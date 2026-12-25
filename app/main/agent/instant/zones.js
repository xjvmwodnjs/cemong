'use strict';
// 시차와 근무일. AI가 자주 틀리는 셈이라 코드가 한다. 서머타임은 Windows가 아니라 앱에 든 시간대 표(Intl)로 맞춘다.
const { dateTimePattern, dayPattern, parseAt, parseDay, shiftDay, midnight, serialDay, dateLabel, timeLabel } = require('./dates');
const { josa } = require('../../josa');
const calendar = require('../../holidays');

// 시간대: 부르는 말들. 맨 앞이 사람에게 보여 줄 이름이 아니라, 사용자가 쓴 말을 그대로 되돌려 보여 준다.
const PLACES = {
  'Asia/Seoul': '한국 서울 우리나라',
  'America/Los_Angeles': '미국서부 서부 캘리포니아 샌디에이고 새너제이 산호세 실리콘밸리 마운틴뷰 쿠퍼티노 산타클라라 샌프란시스코 로스앤젤레스 엘에이 la 시애틀 pt pst pdt',
  'America/Denver': '덴버 콜로라도 미국산악 mt mst mdt',
  'America/Phoenix': '피닉스 애리조나 챈들러',
  'America/Chicago': '미국중부 텍사스 오스틴 댈러스 휴스턴 테일러 시카고 ct cst cdt',
  'America/New_York': '미국동부 동부 뉴욕 보스턴 워싱턴 애틀랜타 토론토 et est edt',
  'America/Vancouver': '밴쿠버', 'America/Sao_Paulo': '상파울루 브라질',
  'Europe/London': '영국 런던 케임브리지', 'Europe/Dublin': '아일랜드 더블린', 'Europe/Paris': '프랑스 파리', 'Europe/Berlin': '독일 베를린 뮌헨 드레스덴',
  'Europe/Amsterdam': '네덜란드 암스테르담 에인트호번', 'Europe/Brussels': '벨기에 브뤼셀 루벤', 'Europe/Madrid': '스페인 마드리드', 'Europe/Rome': '이탈리아 로마 밀라노',
  'Europe/Zurich': '스위스 취리히', 'Europe/Stockholm': '스웨덴 스톡홀름', 'Europe/Helsinki': '핀란드 헬싱키', 'Europe/Warsaw': '폴란드 바르샤바', 'Europe/Istanbul': '튀르키예 터키 이스탄불',
  'Asia/Jerusalem': '이스라엘 텔아비브', 'Asia/Dubai': '두바이 아랍에미리트', 'Asia/Kolkata': '인도 벵갈루루 방갈로르 하이데라바드 뭄바이 델리 노이다',
  'Asia/Shanghai': '중국 베이징 북경 상하이 상해 선전 심천 시안 우시 쑤저우', 'Asia/Taipei': '대만 타이완 타이베이 신주 타이난', 'Asia/Hong_Kong': '홍콩',
  'Asia/Tokyo': '일본 도쿄 동경 오사카 요코하마', 'Asia/Singapore': '싱가포르', 'Asia/Ho_Chi_Minh': '베트남 하노이 호찌민 호치민 박닌', 'Asia/Bangkok': '태국 방콕',
  'Asia/Jakarta': '자카르타', 'Asia/Kuala_Lumpur': '말레이시아 쿠알라룸푸르 페낭', 'Asia/Manila': '필리핀 마닐라', 'Australia/Sydney': '호주 시드니', 'Pacific/Auckland': '뉴질랜드 오클랜드',
  UTC: 'utc gmt 협정세계시'
};
const XMAS = /^(?:America|Australia|Pacific|Europe\/(?!Istanbul))|Hong_Kong|Singapore|Manila|Kuala|Jakarta/; // 성탄절에 쉬는 곳
const KEY = 'zones.places';
const squash = (v) => String(v).replace(/\s+/g, '').toLowerCase();
const KNOWN = new Map(Object.entries(PLACES).flatMap(([zone, words]) => words.split(' ').map((w) => [w, zone])));
const longest = (words) => [...words].sort((a, b) => b.length - a.length).map((w) => [...w].map((ch) => ch.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('\\s*')).join('|');

// 한 순간을 그곳의 시계로 읽는다. 돌려주는 Date는 '칸'(연월일시분)만 그곳 값이고, 순간으로 쓰지 않는다.
const formats = new Map();
function wall(at, zone) {
  let format = formats.get(zone);
  if (!format) formats.set(zone, format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute);
}
const cells = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
// 그곳 시계로 d의 칸을 가리키는 순간. 서머타임이 바뀌는 날에도 맞도록 두 번 맞춘다. 건너뛴 시각(없는 시각)이면 null.
function instantOf(d, zone) {
  const want = cells(d); let at = new Date(want);
  for (let i = 0; i < 3; i += 1) at = new Date(at.getTime() + want - cells(wall(at, zone)));
  return cells(wall(at, zone)) === want ? at : null;
}
const gapHours = (at, zone, home) => (cells(wall(at, zone)) - cells(wall(at, home))) / 3600000;

function gapText(hours, say) {
  if (!hours) return say('우리와 시각이 같아', '우리와 시각이 같아요');
  const h = Math.floor(Math.abs(hours)); const m = Math.round((Math.abs(hours) - h) * 60);
  const size = `${h}시간${m ? ` ${m}분` : ''}`;
  return hours < 0 ? say(`우리보다 ${size} 늦어`, `우리보다 ${size} 늦어요`) : say(`우리보다 ${size} 빨라`, `우리보다 ${size} 빨라요`);
}
const enTime = (at, zone, withZone) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', ...(withZone ? { timeZoneName: 'short' } : {}) }).format(at).replace(/\u202f/g, ' ');
const enDay = (at, zone) => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(at);
const enSpan = (from, to, zone) => `${enDay(from, zone)}, ${enTime(from, zone)} - ${enTime(to, zone, true).replace('GMT+9', 'KST')}`;

function createZones({ store, home = 'Asia/Seoul', site = () => require('../../site').words() }) {
  let there = null; // "거기"가 가리키는 곳 { zone, place }. 방금 물어본 곳이다
  const own = () => { const v = store.kv.get(KEY, []); return Array.isArray(v) ? v : []; };
  const holidays = () => site().holidays ?? new Set();
  function table() {
    const map = new Map(KNOWN);
    for (const [word, place] of site().places ?? []) { const zone = KNOWN.get(squash(place)); if (zone) map.set(squash(word), zone); }
    for (const { word, zone } of own()) if (Object.hasOwn(PLACES, zone)) map.set(squash(word), zone);
    if (there) for (const w of ['거기', '그쪽', '저쪽']) map.set(w, there.zone);
    return map;
  }
  const isWork = (d) => calendar.isWorkday(d, holidays());

  function match(clean, now) {
    if (clean.length > 60) return null;
    const count = clean.match(/^(?:(?:영업일|근무일|평일)(?:\s*기준)?(?:으?로)?\s*(\d{1,3})\s*일|(\d{1,3})\s*(?:영업일|근무일))\s*(뒤|후|전)(?:가|는|은|에)?\s*(?:며칠|언제|날짜)(?:이야|야|이에요|예요|인가요|이지|지)?(?:\s*알려\s*줘)?$/);
    if (count) return { kind: 'workday', days: Number(count[1] ?? count[2]) * (count[3] === '전' ? -1 : 1) };
    const left = clean.match(new RegExp(`^(${dayPattern})까지\\s*(?:영업일|근무일|평일)(?:\\s*기준)?(?:으?로|이|은)?\\s*(?:며칠|얼마나)\\s*남았(?:어|나요|어요|지)$`));
    if (left) { const date = parseDay(left[1], now); return date && date >= midnight(now) ? { kind: 'workleft', date } : null; }
    if (/^(?:다음|가까운|이번|앞으로)?\s*(?:공휴일|쉬는\s*날|노는\s*날|빨간\s*날|연휴)(?:은|는|이|가)?\s*(?:언제(?:야|예요|지)?|며칠\s*남았(?:어|나요|어요)|알려\s*(?:줘|주세요)|보여\s*(?:줘|주세요))?$/.test(clean) && !/^(?:공휴일|연휴)$/.test(clean)) return { kind: 'dayoff' };
    if (!/시|때|언제/.test(clean)) return null;

    const name = clean.match(/^([가-힣A-Za-z0-9][가-힣A-Za-z0-9 ]{0,19}?)(?:의)?\s*(?:시간대|시차)(?:은|는)\s*(.{1,20}?)(?:이야|야|이에요|예요|입니다|(?:으)?로\s*(?:알아\s*둬|기억해\s*(?:줘|주세요)|해\s*(?:줘|주세요)))?$/);
    if (name) { const zone = KNOWN.get(squash(name[2])); if (zone && !KNOWN.has(squash(name[1]))) return { kind: 'zoneName', word: name[1].trim(), zone, place: name[2].trim() }; }

    const map = table(); const P = `(${longest(map.keys())})`; const zoneOf = (w) => map.get(squash(w));
    const ask = '몇\\s*시(?:야|이야|예요|이에요|인가요|지|이지|니|인지\\s*알려\\s*줘|쯤이야|쯤)?';
    const home1 = '(?:우리|여기|한국)(?:나라|\\s*쪽)?(?:\\s*(?:시간|시각))?(?:으?로|은|는|에서는|에선)?';
    let m = clean.match(new RegExp(`^${P}(?:은|는|에서는|의)?\\s*(?:지금|현재)?\\s*(?:${ask}|(?:시간|시각)(?:\\s*(?:알려\\s*(?:줘|주세요)|은|이))?)$`, 'i')) || clean.match(new RegExp(`^(?:지금|현재)\\s*${P}(?:은|는|에서는|의)?\\s*(?:${ask}|시간|시각)$`, 'i'));
    if (m && !(/시각$|시간$/.test(clean) && !/지금|현재/.test(clean) && zoneOf(m[1]) === home)) return { kind: 'zoneNow', zone: zoneOf(m[1]), place: m[1] };
    m = clean.match(new RegExp(`^${P}(?:\\s*(?:시간|시각))?(?:으로|에서|에서는|은|는)?\\s*(${dateTimePattern})(?:에|이면|면|은|는|이|가)?\\s*${home1}\\s*${ask}$`, 'i'));
    if (m) return { kind: 'zoneTo', zone: zoneOf(m[1]), place: m[1], when: m[2], from: 'there' };
    m = clean.match(new RegExp(`^(?:${home1}\\s*)?(${dateTimePattern})(?:에|이면|면|은|는|이|가)?\\s*${P}(?:\\s*(?:시간|시각))?(?:으로|로|은|는|에서는|에선|에서)?\\s*${ask}$`, 'i'));
    if (m) return { kind: 'zoneTo', zone: zoneOf(m[2]), place: m[2], when: m[1], from: 'here' };
    m = clean.match(new RegExp(`^${P}(?:이랑|랑|하고|와|과)?\\s*(?:회의|미팅|통화|콜|화상\\s*회의)(?:하기|할)?\\s*(?:좋은|되는|가능한|편한|만한)?\\s*(?:시간|시각|때)(?:은|는|이|대)?\\s*(?:언제(?:야|예요|가\\s*좋아|가\\s*좋을까)?|알려\\s*(?:줘|주세요)|찾아\\s*(?:줘|주세요)|추천해\\s*(?:줘|주세요)|골라\\s*(?:줘|주세요)|있어|뭐야)?$`, 'i'));
    if (m && zoneOf(m[1]) !== home) return { kind: 'zoneMeet', zone: zoneOf(m[1]), place: m[1] };
    return null;
  }

  // 다른 나라의 공휴일은 모른다(답에서 그렇게 말한다). 새해 첫날과 성탄절만 뺀다.
  const isAwake = (d, zone) => d.getDay() >= 1 && d.getDay() <= 5 && !(d.getMonth() === 0 && d.getDate() === 1 && zone !== 'Asia/Jerusalem') && !(d.getMonth() === 11 && d.getDate() === 25 && XMAS.test(zone));
  // 다음 근무 시간이 언제 시작하는지. 이미 근무 시간이면 null.
  function opens(at, zone) {
    const local = wall(at, zone); const h = local.getHours();
    if (isAwake(local, zone) && h >= 9 && h < 18) return null;
    const day = midnight(local); if (h >= 9) day.setDate(day.getDate() + 1);
    while (!isAwake(day, zone)) day.setDate(day.getDate() + 1);
    day.setHours(9); return instantOf(day, zone);
  }

  // 둘 다 근무 시간인 때를 30분 단위로 훑는다. 없으면 이른 아침과 늦은 저녁까지 넓힌다.
  function meet(zone, now) {
    for (const [open, close, wide] of [[9, 18, false], [7, 21, true]]) {
      const spans = [];
      for (let d = 0, days = 0; d < 14 && days < 3; d += 1) {
        const day = shiftDay(midnight(wall(now, home)), d); if (!isWork(day)) continue;
        let from = null; let found = false;
        for (let slot = open * 2; slot <= close * 2; slot += 1) {
          const local = new Date(day); local.setHours(0, slot * 30); const at = instantOf(local, home); const far = at && wall(at, zone); const end = far && far.getHours() * 60 + far.getMinutes();
          const good = at && slot < close * 2 && at >= now && isAwake(far, zone) && end >= open * 60 && end + 30 <= close * 60;
          if (good && !from) from = at;
          if (!good && from) { if (at - from >= 3600000 || (at - from >= 1800000 && wide)) { spans.push([from, at]); found = true; } from = null; }
        }
        if (found) days += 1;
      }
      if (spans.length) return { spans: spans.slice(0, 4), wide };
    }
    return { spans: [], wide: true };
  }

  const clock = (d) => timeLabel(d).replace('오전 12:', '오전 0:').replace('오후 12:', '낮 12:'); // "오전 12:00"은 밤인지 낮인지 헷갈린다
  const stamp = (at, zone) => { const d = wall(at, zone); return `${dateLabel(d)} ${clock(d)}`; };
  function span(from, to, zone) { const [a, b] = [wall(from, zone), wall(to, zone)]; return `${dateLabel(a)} ${clock(a)}~${serialDay(a) === serialDay(b) ? '' : `${dateLabel(b)} `}${clock(b)}`; }
  // 겹치는 때 가운데 어느 쪽도 너무 이르거나 늦지 않은 한 시간
  function easiest([from, to], zone) {
    const strain = (at, z) => { const a = wall(at, z); const h = a.getHours() + a.getMinutes() / 60; return Math.max(0, 9 - h, h + 1 - 18); };
    let best = from; let least = Infinity;
    for (let t = +from; t + 3600000 <= +to; t += 1800000) { const at = new Date(t); const s = Math.max(strain(at, zone), strain(at, home)); if (s < least) { least = s; best = at; } }
    return [best, new Date(Math.min(+to, +best + 3600000))];
  }

  function run(intent, { say, now }) {
    const { kind, zone } = intent; const place = there && /^(?:거기|그쪽|저쪽)$/.test(intent.place) ? there.place : intent.place;
    const noHoliday = holidays().size ? '' : say('\n주말과 공휴일은 뺐어. 임시 공휴일이나 회사가 따로 쉬는 날은 몰라.', '\n주말과 공휴일은 뺐어요. 임시 공휴일이나 회사가 따로 쉬는 날은 몰라요.');
    if (kind === 'dayoff') {
      const [first, ...rest] = calendar.upcoming(now, 4, holidays()); const left = (x) => serialDay(x.date) - serialDay(now);
      return { content: `다음 쉬는 날은 **${dateLabel(first.date)} ${first.name}**${say('이야. ', '이에요. ')}${left(first) === 1 ? say('바로 내일이야!', '바로 내일이에요!') : say(`${left(first)}일 남았어.`, `${left(first)}일 남았어요.`)}\n\n${rest.map((x) => `- ${dateLabel(x.date)} ${x.name}`).join('\n')}` };
    }
    if (kind === 'workday') {
      let day = midnight(now); let n = Math.abs(intent.days); const step = Math.sign(intent.days);
      while (n > 0) { day = shiftDay(day, step); if (isWork(day)) n -= 1; }
      return { content: `${dateLabel(day)}${say('이야.', '이에요.')} ${say('오늘은 빼고 셌어.', '오늘은 빼고 셌어요.')}${noHoliday}` };
    }
    if (kind === 'workleft') {
      let n = 0; for (let day = shiftDay(midnight(now), 1); day <= intent.date; day = shiftDay(day, 1)) if (isWork(day)) n += 1;
      return { content: `${dateLabel(intent.date)} · ${say(`근무일로 ${n}일 남았어.`, `근무일로 ${n}일 남았어요.`)} ${say('오늘은 빼고 셌어.', '오늘은 빼고 셌어요.')}${noHoliday}` };
    }
    if (kind === 'zoneName') {
      const all = own().filter((x) => squash(x.word) !== squash(intent.word)); all.push({ word: intent.word, zone });
      store.kv.set(KEY, all.slice(-40));
      if (own().at(-1)?.word !== intent.word) { store.kv.set(KEY, all.slice(0, -1)); return { ok: false, content: say('사람 이름처럼 보여서 적어 두지 않았어. 회사나 도시 이름으로 불러 줘.', '사람 이름처럼 보여서 적어 두지 않았어요. 회사나 도시 이름으로 불러 주세요.') }; }
      there = { zone, place: intent.word };
      return { ok: true, content: `${intent.word}${josa(intent.word, '은', '는')} ${intent.place} ${say('시간으로 알아 둘게.', '시간으로 알아 둘게요.')} ${say(`이제 "${intent.word} 지금 몇 시야?"라고 물어봐도 돼.`, `이제 "${intent.word} 지금 몇 시야?"라고 물어보셔도 돼요.`)}`,
        more: { chips: [{ label: '지금 몇 시', say: `${intent.word} 지금 몇 시야?` }, { label: '회의하기 좋은 때', say: `${intent.word}랑 회의하기 좋은 시간` }] } };
    }
    there = { zone, place };
    if (kind === 'zoneNow') {
      const start = opens(now, zone); const gap = gapHours(now, zone, home);
      const desk = zone === home ? '' : start ? say(`\n지금은 근무 시간이 아닐 거야. 그쪽 다음 근무일 오전 9시는 우리 시각으로 ${stamp(start, home)}이야.`, `\n지금은 근무 시간이 아닐 거예요. 그쪽 다음 근무일 오전 9시는 우리 시각으로 ${stamp(start, home)}이에요.`)
        : say('\n지금 근무 시간이라 바로 연락해도 될 거야.', '\n지금 근무 시간이라 바로 연락하셔도 될 거예요.');
      return { content: `${place}${josa(place, '은', '는')} 지금 ${stamp(now, zone)}${say('이야', '이에요')}. ${gapText(gap, say)}.${desk}`,
        more: zone === home ? undefined : { chips: [{ label: '회의하기 좋은 때', say: `${place}랑 회의하기 좋은 시간` }] } };
    }
    if (kind === 'zoneTo') {
      const [src, dst] = intent.from === 'there' ? [zone, home] : [home, zone];
      // "3시간 뒤"는 시계의 칸이 아니라 흐른 시간이다. 서머타임이 바뀌는 밤에는 둘이 다르다.
      const later = intent.when.trim().match(/^(\d{1,4})\s*(분|시간)\s*뒤에?$/); const local = later ? null : parseAt(intent.when, wall(now, src));
      const at = later ? (Number(later[1]) ? new Date(+now + Number(later[1]) * (later[2] === '시간' ? 3600000 : 60000)) : null) : local && instantOf(local, src);
      if (!at) return { ok: false, content: say('그 시각은 없거나 내가 못 알아들었어. "내일 오전 9시"처럼 말해 줘.', '그 시각은 없거나 제가 못 알아들었어요. "내일 오전 9시"처럼 말씀해 주세요.') };
      const [a, b] = intent.from === 'there' ? [place, '우리'] : ['우리', place];
      const late = wall(at, dst).getHours(); const note = dst === home || (late >= 8 && late < 19 && isAwake(wall(at, dst), dst)) ? '' : say(` 그쪽은 ${isAwake(wall(at, dst), dst) ? '근무 시간이' : '근무일이'} 아니야.`, ` 그쪽은 ${isAwake(wall(at, dst), dst) ? '근무 시간이' : '근무일이'} 아니에요.`);
      return { content: `${a} ${stamp(at, src)} → ${b} **${stamp(at, dst)}**${say('이야', '이에요')}.${note}` };
    }
    const { spans, wide } = meet(zone, now);
    if (!spans.length) return { ok: false, content: say('앞으로 2주 안에는 둘 다 깨어 있을 만한 근무일이 없어.', '앞으로 2주 안에는 둘 다 깨어 있을 만한 근무일이 없어요.') };
    const [from, until] = easiest(spans[0], zone);
    const english = `Would ${enSpan(from, until, zone)} (${enSpan(from, until, home)}) work for you?`;
    return { content: [wide ? say('둘 다 근무 시간인 때는 없어서, 아침 7시부터 밤 9시까지로 넓혀 봤어.', '둘 다 근무 시간인 때는 없어서, 아침 7시부터 밤 9시까지로 넓혀 봤어요.') : say('둘 다 근무 시간(오전 9시~오후 6시)인 때야.', '둘 다 근무 시간(오전 9시~오후 6시)인 때예요.'), '',
      ...spans.map(([a, b]) => `- 우리 ${span(a, b, home)} = ${place} ${span(a, b, zone)}`), '', say('메일에 붙일 말:', '메일에 붙일 말:'), `> ${english}`, '',
      say('우리 공휴일은 뺐는데 그쪽 공휴일은 몰라. 보내기 전에 한 번 봐 줘.', '우리 공휴일은 뺐는데 그쪽 공휴일은 몰라요. 보내기 전에 한 번 봐 주세요.')].join('\n'),
    more: { chips: [{ label: '영어 문장 복사', copy: english }] } };
  }
  return { kinds: ['dayoff', 'workday', 'workleft', 'zoneName', 'zoneNow', 'zoneTo', 'zoneMeet'], match, run, places: () => own().map((x) => x.word) };
}

module.exports = { createZones, PLACES, wall, instantOf };
