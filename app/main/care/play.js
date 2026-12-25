'use strict';
// 잠깐 쉬는 일들: 재주, 가위바위보, 뽑기, 점심 고르기, 같이 숨 고르기. AI를 부르지 않는다. 이긴 횟수나 논 시간은 세지 않는다.
const { josa } = require('../josa');
const LUNCH = 'lunch';
const FOODS = ['김치찌개', '된장찌개', '제육볶음', '돈가스', '비빔밥', '국밥', '칼국수', '냉면', '쌀국수', '짜장면', '초밥', '파스타', '햄버거', '샐러드', '구내식당'];
const TRICKS = [
  { id: 'dance', event: 'trick_dance', words: '춤|댄스', say: ['흔들흔들~ 나 좀 추지?', '흔들흔들~ 저 좀 추죠?'] },
  { id: 'heart', event: 'trick_heart', words: '하트|사랑해|좋아해', say: ['여기, 하트!', '여기, 하트예요!'] },
  { id: 'jump', event: 'cheer', words: '점프|뛰어|만세', say: ['폴짝! 만세!', '폴짝! 만세예요!'] },
  { id: 'song', event: 'trick_song', words: '노래|콧노래', say: ['흥흥~ 오늘도 힘내자~', '흥흥~ 오늘도 힘내요~'] },
  { id: 'turn', event: 'dressed', words: '한\\s*바퀴|포즈|자세\\s*잡아', say: ['짠! 오늘 나 어때?', '짠! 오늘 저 어때요?'] }
];
const HANDS = ['가위', '바위', '보'];
const DO = '\\s*(?:해|춰|쳐|불러|그려|날려|보여|돌아|잡아|뛰어)?\\s*(?:줘|봐|주세요|볼래|줄래|보자)?';
const trickOf = TRICKS.map((t) => [t, new RegExp(`^(?:${t.words})(?:을|를|도)?${DO}$`)]);
const menu = '점심(?:\\s*(?:메뉴|후보|목록))?';

function createPlay({ store, random = Math.random, now = Date.now, breathe = () => false }) {
  let game = 0; // 가위바위보를 걸어 둔 시각. "보"처럼 짧은 말은 이때만 알아듣는다
  const pick = (items) => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
  const lunch = () => { const v = store.kv.get(LUNCH, null); return { foods: Array.isArray(v?.foods) && v.foods.length ? v.foods : [...FOODS], recent: Array.isArray(v?.recent) ? v.recent : [] }; };

  function match(clean) {
    if (game && now() - game < 180000 && HANDS.includes(clean)) return { kind: 'hand', hand: clean };
    if (clean.length > 60) return null;
    for (const [t, shape] of trickOf) if (shape.test(clean)) return { kind: 'trick', id: t.id };
    if (/^(?:재주|재롱|개인기)(?:를|을|좀)?\s*(?:부려|해|보여)?\s*(?:줘|봐|주세요|볼래)?$/.test(clean)) return { kind: 'trick', id: '' };
    if (/^가위\s*바위\s*보(?:\s*(?:하자|할래|한\s*판|하실래요|해요|해))?$/.test(clean)) return { kind: 'hands' };
    if (/^동전(?:을|\s*좀)?\s*(?:던져|던지기|뒤집어)\s*(?:줘|봐|주세요)?$/.test(clean)) return { kind: 'coin' };
    if (/^주사위(?:를|\s*좀)?\s*(?:굴려|굴리기|던져)\s*(?:줘|봐|주세요)?$/.test(clean)) return { kind: 'dice' };
    const n = clean.match(/^(\d{1,3})\s*(?:명|개|번|팀)\s*중(?:에서?|에)?\s*(?:(한|두|세|네|\d{1,2})\s*(?:명|개|팀)(?:을|만)?\s*)?(?:뽑아|골라|찍어)\s*(?:줘|봐|주세요)$/);
    if (n) { const many = { 한: 1, 두: 2, 세: 3, 네: 4 }[n[2]] ?? Number(n[2] ?? 1); const all = Number(n[1]); return all >= 2 && many >= 1 && many < all ? { kind: 'draw', all, many } : null; }
    // "A안, B안 중에 골라 줘"는 까닭을 묻는 말일 수 있다. 아무거나 뽑으라고 했을 때만 뽑는다.
    const from = clean.match(/^(.{3,50}?)\s*중(?:에서?|에)?\s*(?:하나(?:만|를)?\s*)?(?:아무거나\s*(?:하나\s*)?(?:골라|뽑아)|뽑아|랜덤으로\s*(?:골라|뽑아))\s*(?:줘|봐|주세요)$/);
    if (from) { const items = from[1].split(/\s*(?:,|\/|랑|이랑|하고)\s*/).map((s) => s.trim()).filter(Boolean); return items.length >= 2 && items.length <= 20 ? { kind: 'draw', items } : null; }
    if (/^(?:오늘\s*)?점심(?:은|으로|에|메뉴)?\s*(?:메뉴\s*)?(?:뭐\s*(?:먹지|먹을까|먹을까요|먹을래|먹죠|좋을까)|추천해\s*(?:줘|주세요)|골라\s*(?:줘|주세요)|추천)$/.test(clean)) return { kind: 'lunch' };
    if (/^다른\s*(?:거|메뉴)\s*(?:추천해\s*(?:줘|주세요)|골라\s*(?:줘|주세요)|먹을래)$/.test(clean) && lunch().recent.length) return { kind: 'lunch', again: true };
    if (new RegExp(`^${menu}\\s*(?:보여\\s*(?:줘|주세요)|뭐뭐?\\s*있어)$`).test(clean) && /메뉴|후보|목록/.test(clean)) return { kind: 'lunchList' };
    const edit = clean.match(new RegExp(`^점심\\s*(?:메뉴|후보|목록)(에서|에)\\s*(.{1,20}?)(?:을|를|도|은|는)?\\s*(넣어|추가해|추가|빼|지워|빼고)\\s*(?:줘|주세요)?$`));
    if (edit) return { kind: 'lunchEdit', food: edit[2].trim(), add: /넣|추가/.test(edit[3]) };
    if (/^(?:같이\s*(?:좀\s*)?쉬자|숨\s*(?:좀\s*)?(?:고르자|고르기|쉬자|돌리자)|(?:1분|잠깐)만?\s*(?:같이\s*)?쉬자|심호흡(?:하자|\s*하자|\s*해\s*줘)?|(?:나\s*)?(?:너무\s*)?(?:긴장돼|떨려))$/.test(clean)) return { kind: 'breathe' };
    return null;
  }

  function run(intent, { say }) {
    const { kind } = intent; const again = (label, text) => ({ chips: [{ label, say: text }] });
    if (kind === 'trick') {
      const t = TRICKS.find((x) => x.id === intent.id) || pick(TRICKS);
      return { ok: true, event: t.event, content: say(...t.say), more: { chips: TRICKS.filter((x) => x !== t).slice(0, 3).map((x) => ({ label: { dance: '춤춰 줘', heart: '하트', jump: '점프', song: '노래', turn: '한 바퀴' }[x.id], say: { dance: '춤춰 줘', heart: '하트 해 줘', jump: '점프해 봐', song: '노래 불러 줘', turn: '한 바퀴 돌아 봐' }[x.id] })) } };
    }
    if (kind === 'hands') { game = now(); return { ok: true, content: say('좋아! 안 내면 진다, 가위바위...', '좋아요! 안 내면 진다, 가위바위...'), event: 'greeting', more: { chips: HANDS.map((h) => ({ label: h, say: h })) } }; }
    if (kind === 'hand') {
      const mine = pick(HANDS); game = 0; const gap = (HANDS.indexOf(intent.hand) - HANDS.indexOf(mine) + 3) % 3;
      const end = gap === 0 ? say('비겼다! 우리 통했네.', '비겼어요! 우리 통했네요.') : gap === 1 ? say('네가 이겼어! 멋지다.', '이기셨어요! 멋져요.') : say('내가 이겼다! 한 판 더 할래?', '제가 이겼어요! 한 판 더 하실래요?');
      if (gap === 0) game = now();
      return { ok: true, event: gap === 2 ? 'cheer' : gap === 1 ? 'dressed' : 'greeting', content: `${say('나는', '저는')} ${mine}! ${end}`, more: gap === 0 ? { chips: HANDS.map((h) => ({ label: h, say: h })) } : again('한 판 더', '가위바위보') };
    }
    if (kind === 'coin') { const side = pick(['앞면', '뒷면']); return { ok: true, content: say(`휙~ **${side}**이야!`, `휙~ **${side}**이에요!`), more: again('한 번 더', '동전 던져 줘') }; }
    if (kind === 'dice') { const n = 1 + Math.floor(random() * 6); return { ok: true, content: `${say('데굴데굴...', '데굴데굴...')} **${n}**!`, more: again('한 번 더', '주사위 굴려 줘') }; }
    if (kind === 'draw') {
      const left = intent.items ? [...intent.items] : Array.from({ length: intent.all }, (_x, i) => i + 1); const got = [];
      for (let i = 0; i < (intent.many ?? 1); i += 1) got.push(left.splice(Math.min(left.length - 1, Math.floor(random() * left.length)), 1)[0]);
      if (!intent.items) got.sort((a, b) => a - b);
      return { ok: true, content: `${say('두구두구...', '두구두구...')} **${got.map((x) => (intent.items ? x : `${x}번`)).join(', ')}**! ${say('눈 감고 골랐어.', '눈 감고 골랐어요.')}` };
    }
    if (kind === 'breathe') return breathe() ? { ok: true, silent: true, content: say('좋아, 1분만 같이 쉬자. 내가 커지면 들이쉬고, 작아지면 내쉬어.', '좋아요, 1분만 같이 쉬어요. 제가 커지면 들이쉬고, 작아지면 내쉬세요.') }
      : { ok: true, content: say('좋아, 1분만 같이 쉬자. 넷을 세며 들이쉬고, 여섯을 세며 천천히 내쉬어. 여섯 번만 하면 돼.', '좋아요, 1분만 같이 쉬어요. 넷을 세며 들이쉬고, 여섯을 세며 천천히 내쉬세요. 여섯 번만 하면 돼요.') };
    const { foods, recent } = lunch();
    if (kind === 'lunch') {
      const pool = foods.filter((f) => !recent.includes(f)); const food = pick(pool.length ? pool : foods);
      store.kv.set(LUNCH, { foods, recent: [...recent.filter((f) => f !== food), food].slice(-Math.min(3, foods.length - 1)) });
      return { ok: true, event: 'feed_added', content: intent.again ? say(`그럼 **${food}** 어때?`, `그럼 **${food}** 어때요?`) : say(`오늘은 **${food}** 어때?`, `오늘은 **${food}** 어때요?`), more: { chips: [{ label: '다른 거', say: '다른 거 추천해 줘' }, { label: '후보 보기', say: '점심 메뉴 보여 줘' }] } };
    }
    if (kind === 'lunchList') return { ok: true, content: `${foods.join(', ')}\n\n${say('"점심 메뉴에 마라탕 넣어 줘"나 "점심 메뉴에서 냉면 빼 줘"라고 하면 바꿀게.', '"점심 메뉴에 마라탕 넣어 줘"나 "점심 메뉴에서 냉면 빼 줘"라고 하시면 바꿀게요.')}`, more: again('하나 골라 줘', '점심 뭐 먹지?') };
    const { food, add } = intent; const has = foods.includes(food);
    if (add ? has : !has) return { ok: false, content: `${food}${josa(food, '은', '는')} ${add ? say('이미 들어 있어.', '이미 들어 있어요.') : say('원래 없었어.', '원래 없었어요.')}` };
    const next = add ? [...foods, food].slice(-40) : foods.filter((f) => f !== food);
    if (!next.length) return { ok: false, content: say('하나는 남겨 두자. 다 빼면 고를 게 없어!', '하나는 남겨 두어요. 다 빼면 고를 게 없어요!') };
    store.kv.set(LUNCH, { foods: next, recent: recent.filter((f) => next.includes(f)) });
    return { ok: true, content: `${food}${josa(food, '을', '를')} ${add ? say('넣었어. 맛있겠다!', '넣었어요. 맛있겠어요!') : say('뺐어.', '뺐어요.')}`, more: again('하나 골라 줘', '점심 뭐 먹지?') };
  }
  return { kinds: ['trick', 'hands', 'hand', 'coin', 'dice', 'draw', 'lunch', 'lunchList', 'lunchEdit', 'breathe'], match, run };
}
module.exports = { createPlay, TRICKS, FOODS };
