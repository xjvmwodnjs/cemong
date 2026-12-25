/* 동작표. 상태마다 어떤 자세 그림을 얼마 동안 보여주고 그 사이 몸을 어떻게 움직일지만 정한다. 그리는 일은 puppet.js가 한다.
   좌표는 256칸 기준이고 y는 위로 뜬 높이다. 새 동작은 여기에 한 줄 더하면 된다. */
(function (root) {
  'use strict';
  const { sin, abs, PI, max, min } = Math;
  const wave = (t, ms, shift = 0) => sin((t / ms) * PI * 2 + shift);
  const arc = (q) => 4 * q * (1 - q);              // 포물선: 뛰었다가 내려온다
  const hop = (t, ms) => arc((t % ms) / ms);
  const jump = (high) => ({ q }) => ({ y: high * arc(q), sy: 1 + 0.07 * arc(q), sx: 1 - 0.05 * arc(q) });

  /* shots: [자세, 보여줄 시간(ms), 그 순간의 움직임(선택)]
     swap: 이 동작을 시작하는 방식. pop 납작해졌다 튀어나옴 | soft 살짝 튐 | cut 바로 | fade 겹쳐 바뀜. between: 동작 안에서 자세가 바뀌는 방식
     loop: 되풀이할지. 아니면 마지막 자세에 머문다. still: 절전 때 보여줄 자세. fx: 둘레에 뜨는 소품. */
  const ACTS = {
    idle: { label: '대기', duration: 10800, message: '헤헤, 뭐 도와줄까?', still: 'idle', shots: [['idle', 10800]], loop: true,
      move: (t) => ({ sy: 1 + 0.014 * wave(t, 3000), sx: 1 - 0.01 * wave(t, 3000) }) },
    greet: { label: '인사', duration: 2400, message: '왔어?! 오늘도 같이 해보자!', still: 'wave1', shots: [['wave1', 300], ['wave2', 300]], loop: true, swap: 'soft', fx: 'sparkle',
      move: (t) => ({ y: 6 * hop(t, 300), lean: 3 * wave(t, 600) }) },
    listen: { label: '듣는 중', duration: 2400, message: '응응, 듣고 있어!', still: 'listen', shots: [['listen', 2400]], loop: true, fps: 20,
      move: (t) => ({ lean: 2.4 * wave(t, 2400), y: 2.4 * max(0, wave(t, 1200)), sy: 1 + 0.01 * wave(t, 1200) }) },
    think: { label: '생각 중', duration: 3200, message: '으음... 잠깐만 생각해 볼게!', still: 'think1', shots: [['think1', 2600], ['think2', 2600]], loop: true, swap: 'pop', fx: 'cloud',
      move: (t) => ({ lean: 3.4 * wave(t, 2600), sy: 1 + 0.012 * wave(t, 1300) }) },
    work: { label: '작업 중', duration: 2400, message: '나 열심히 하는 중이야!', still: 'work1', swap: 'cut', loop: true,
      shots: [['work1', 150], ['work2', 150], ['work1', 150], ['work2', 190], ['work1', 150], ['work2', 560]],
      move: (t, { q }) => ({ y: 1.6 * arc(min(1, q * 1.4)), sy: 1 - 0.012 * arc(q) }) },
    guide: { label: '화면 안내', duration: 2400, message: '여기야! 이쪽을 봐봐.', still: 'guide', shots: [['guide', 2400]], loop: true, fx: 'sparkle',
      move: (t) => ({ lean: 4 * max(0, wave(t, 800)), y: 3 * hop(t, 800) }) },
    success: { label: '완료', duration: 2200, message: '짜잔! 다 해냈다!', still: 'proud', swap: 'pop', fx: 'confetti',
      shots: [['crouch', 130], ['jump', 460, jump(34)], ['crouch', 110], ['proud', 1500, ({ at }) => ({ lean: 2.4 * wave(at, 900), y: 3 * hop(at, 450) })]] },
    error: { label: '막힘', duration: 3000, message: '앗, 여기서 막혔어. 다시 해볼까?', still: 'worry', shots: [['worry', 3000]], loop: true, fx: 'sweat',
      move: (t) => ({ dx: 0.9 * wave(t, 130) * max(0, wave(t, 1500)), sy: 1 + 0.012 * wave(t, 1500), sway: -2 }) },
    sleep: { label: '휴식', duration: 4200, message: '쿨쿨... 잠깐 쉬는 중', still: 'sleep1', shots: [['sleep1', 12600], ['sleep2', 4200]], loop: true, swap: 'pop', between: 'soft', fx: 'zzz', fps: 20,
      move: (t) => ({ sy: 1 + 0.045 * wave(t, 4200, -PI / 2), sx: 1 - 0.02 * wave(t, 4200, -PI / 2) }) }, // 숨을 크게 쉬고 가끔 뒤척인다
    hungry: { label: '아~', duration: 1200, message: '냠! 여기 놓으면 내가 읽어볼게', still: 'ahh', shots: [['ahh', 1200]], loop: true, fx: 'sparkle',
      move: (t) => ({ y: 5 * hop(t, 420), sy: 1 + 0.03 * wave(t, 420) }) },
    munch: { label: '냠냠', duration: 3600, message: '냠냠... 잘 먹었어!', still: 'chew1', swap: 'soft', fx: 'crumbs',
      shots: [['chew1', 230], ['chew2', 230], ['chew1', 230], ['chew2', 230], ['chew1', 230], ['chew2', 230], ['chew2', 230], ['blink', 170], ['full', 1900, ({ at }) => ({ sy: 1 + 0.02 * wave(at, 950) })]],
      move: (t, { q }) => ({ sy: 1 - 0.05 * arc(q), sx: 1 + 0.04 * arc(q) }) },
    held: { label: '대롱대롱', duration: 1600, message: '어어, 어디 가?', still: 'held', shots: [['held', 1600]], loop: true, swap: 'soft', hang: true, fast: true,
      move: (t) => ({ lean: 3 * wave(t, 1600), sy: 1 + 0.012 * wave(t, 800) }) },
    pat: { label: '쓰담쓰담', duration: 2600, message: '헤헤, 기분 좋다!', still: 'pat1', shots: [['pat1', 900], ['pat2', 850], ['pat1', 850]], loop: true, swap: 'soft', fx: 'hearts',
      move: (t) => ({ lean: 4 * wave(t, 1050), sy: 0.985 + 0.02 * wave(t, 525), sx: 1.01 - 0.012 * wave(t, 525) }) },
    cheer: { label: '축하', duration: 3000, message: '우와, 진짜 잘했어!', still: 'jump', swap: 'pop', fx: 'confetti',
      shots: [['crouch', 120], ['jump', 430, jump(32)], ['crouch', 100], ['jump', 430, jump(36)], ['crouch', 100], ['wave2', 300], ['wave1', 300], ['wave2', 300], ['proud', 920, ({ at }) => ({ y: 4 * hop(at, 460) })]] },
    focus: { label: '집중 중', duration: 8000, message: '조용히 집중하는 중!', still: 'read1', shots: [['read1', 5200], ['read2', 2800]], loop: true, swap: 'pop', between: 'fade', fps: 12,
      move: (t) => ({ sy: 1 + 0.008 * wave(t, 4000) }) }, // 일할 때 눈에 거슬리지 않게 숨만 쉰다
    yawn: { label: '하품', duration: 3400, message: '하아암... 잠깐 기지개 켤까?', still: 'yawn', swap: 'soft',
      shots: [['drowsy', 700], ['yawn', 1900, ({ q }) => ({ sy: 1 + 0.05 * arc(q), sx: 1 - 0.03 * arc(q) })], ['drowsy', 500], ['blink', 150], ['idle', 150]] },
    stretch: { label: '기지개', duration: 3200, message: '으쌰~ 쭈욱!', still: 'stretch', swap: 'soft',
      shots: [['crouch', 300], ['stretch', 2100, ({ q, at }) => ({ sy: 1 + 0.09 * arc(min(1, q * 1.1)), sx: 1 - 0.05 * arc(q), dx: 0.5 * wave(at, 90) * arc(q) })], ['wave2', 500], ['idle', 300]] },
    hum: { label: '콧노래', duration: 4200, message: '흥흥~ 오늘도 좋은 하루', still: 'hum1', shots: [['hum1', 600], ['hum2', 600]], loop: true, swap: 'soft', fx: 'notes',
      move: (t) => ({ lean: -5 * wave(t, 1200, PI / 2), y: 4 * hop(t, 600) }) },

    // 손길에 바로 반응하는 동작
    squish: { label: '말랑', duration: 900, message: '말랑말랑~', still: 'crouch', shots: [['crouch', 900]], loop: true, swap: 'cut', fast: true },
    poke: { label: '콕', duration: 1500, message: '앗, 간지러워!', still: 'poke', swap: 'soft', shots: [['poke', 1000, ({ at, q }) => ({ dx: 1.4 * wave(at, 110) * (1 - q) })], ['shy', 500]] },
    shy: { label: '부끄', duration: 2200, message: '히히, 부끄러워.', still: 'shy', swap: 'pop', fx: 'hearts', shots: [['shy', 2200, ({ at }) => ({ lean: 3 * wave(at, 1100) })]] },
    pout: { label: '뾰로통', duration: 2200, message: '흥! 삐질 거야.', still: 'pout', swap: 'pop', shots: [['pout', 2200, ({ at }) => ({ sy: 1 + 0.02 * wave(at, 700) })]] },
    fall: { label: '떨어진다', duration: 600, message: '으아아!', still: 'fall', swap: 'cut', loop: true, fast: true, shots: [['fall', 600]], move: (t) => ({ sy: 1.05, sx: 0.97, dx: 0.8 * wave(t, 90) }) },
    land: { label: '착지', duration: 1700, message: '휴, 잘 내려왔다!', still: 'oops', swap: 'cut', shots: [['splat', 240], ['crouch', 130], ['oops', 1330, ({ at }) => ({ lean: 2 * wave(at, 900) })]] },
    dizzy: { label: '어질어질', duration: 3400, message: '으아, 어지러워...', still: 'dizzy', swap: 'soft', fx: 'stars',
      shots: [['dizzy', 2500, ({ at }) => ({ lean: 9 * wave(at, 900), dx: 2.5 * wave(at, 900, PI / 2) })], ['oops', 900]] },

    // 부탁하면 하는 재주와 같이 쉬기
    show: { label: '자랑', duration: 2800, message: '짠! 어때?', still: 'proud', swap: 'pop', fx: 'sparkle',
      shots: [['left', 260], ['crouch', 110], ['right', 260], ['crouch', 110], ['proud', 2060, ({ at }) => ({ lean: 4 * wave(at, 1000), y: 4 * hop(at, 500) })]] },
    dance: { label: '춤', duration: 5600, message: '흔들흔들~', still: 'hum1', swap: 'pop', fx: 'notes', loop: true, shots: [['hum1', 350], ['wave1', 350], ['hum2', 350], ['wave2', 350]],
      move: (t) => ({ lean: 9 * wave(t, 1400), y: 9 * hop(t, 350), dx: 5 * wave(t, 1400, PI / 2), sy: 1 + 0.05 * wave(t, 350) }) },
    breathe: { label: '숨 고르기', duration: 10000, message: '커지면 들이쉬고, 작아지면 내쉬어', still: 'smile', swap: 'soft', loop: true, fps: 24, shots: [['smile', 10000]],
      move: (t) => { const at = t % 10000; const q = at < 4000 ? (1 - Math.cos((at / 4000) * PI)) / 2 : (1 + Math.cos(((at - 4000) / 6000) * PI)) / 2; return { sy: 1 + 0.13 * q, sx: 1 + 0.07 * q }; } }, // 넷 세며 들이쉬고 여섯 세며 내쉰다

    heart: { label: '고마워', duration: 2600, message: '고마워! 진짜 좋아!', still: 'heart', swap: 'pop', fx: 'hearts', shots: [['heart', 2600, ({ at }) => ({ y: at < 900 ? 7 * hop(at, 450) : 0, lean: 2.4 * wave(at, 1300) })]] },

    // 일이 생겼을 때 알려 주는 동작
    search: { label: '찾는 중', duration: 2400, message: '어디 보자... 찾아볼게!', still: 'search', swap: 'pop', loop: true, shots: [['search', 2400]],
      move: (t) => ({ lean: 6 * wave(t, 2400), y: 3 * hop(t, 600), sway: 2 * wave(t, 1200) }) },
    gift: { label: '선물', duration: 4200, message: '짜잔, 선물이야!', still: 'gift', swap: 'pop', fx: 'confetti', shots: [['gift', 4200, ({ at }) => ({ y: at < 1500 ? 9 * hop(at, 500) : 0, sy: 1 + 0.014 * wave(at, 1400) })]] },
    ask: { label: '확인 부탁', duration: 4000, message: '이거 해도 될까?', still: 'ask', swap: 'pop', loop: true, shots: [['ask', 4000]],
      move: (t) => (t % 4000 < 900 ? { y: 7 * hop(t % 4000, 450), lean: 0 } : { sy: 1 + 0.012 * wave(t, 2000) }) },
    nod: { label: '끄덕', duration: 1200, message: '응, 알겠어!', still: 'smile', swap: 'soft',
      shots: [['smile', 1200, ({ at }) => ({ sy: 1 - 0.05 * max(0, wave(at, 400)) })]] },
    mail: { label: '새 소식', duration: 5000, message: '새 소식 왔어!', still: 'mail', swap: 'pop', shots: [['mail', 5000, ({ at }) => ({ y: at < 1400 ? 8 * hop(at, 466) : 0, lean: 2 * wave(at, 1600) })]] },
    alarm: { label: '알림', duration: 5000, message: '시간 됐어!', still: 'alarm', swap: 'pop', fx: 'bang',
      shots: [['alarm', 5000, ({ at }) => (at % 1700 < 800 ? { dx: 1.8 * wave(at, 85), y: 5 * hop(at % 1700, 400) } : { lean: 2 * wave(at, 1700) })]] },
    coffee: { label: '한 모금', duration: 5200, message: '따뜻한 거 한 잔 하고 시작하자.', still: 'coffee', swap: 'pop', fx: 'steam', shots: [['coffee', 5200, ({ at }) => ({ sy: 1 + 0.014 * wave(at, 2600), lean: 1.6 * wave(at, 2600) })]] },
    drowsy: { label: '꾸벅', duration: 3600, message: '조금 졸리다...', still: 'drowsy', swap: 'soft', fps: 24, shots: [['drowsy', 3300, ({ at }) => ({ lean: 5 * wave(at, 2200), sy: 1 - 0.03 * max(0, wave(at, 2200)) })], ['idle', 300]] },
    wake: { label: '일어남', duration: 3200, message: '으응... 잘 잤다!', still: 'wake', swap: 'soft', shots: [['wake', 1100, ({ at }) => ({ lean: 2 * wave(at, 700) })], ['stretch', 1300, ({ q }) => ({ sy: 1 + 0.07 * arc(q) })], ['wave2', 500], ['idle', 300]] }
  };
  const REST = { y: 0, dx: 0, sx: 1, sy: 1, lean: 0, sway: 0 };

  // 지금 보여줄 자세와 몸의 움직임. t는 상태가 시작된 뒤 지난 시간(ms).
  function frame(state, t) {
    const act = ACTS[state] || ACTS.idle;
    const total = act.shots.reduce((sum, shot) => sum + shot[1], 0);
    let at = act.loop ? t % total : min(t, total - 0.01); let i = 0;
    while (i < act.shots.length - 1 && at >= act.shots[i][1]) { at -= act.shots[i][1]; i += 1; }
    const [pose, ms, own] = act.shots[i]; const spot = { at, q: at / ms };
    const extra = own ? own(spot) : act.move ? act.move(t, spot) : null;
    return { ...REST, ...extra, pose, shot: i };
  }
  const posesOf = (state) => (state === 'idle' ? HABIT_POSES : [...new Set((ACTS[state] || ACTS.idle).shots.map((shot) => shot[0]))]);

  /* 가만히 있을 때의 버릇. 눈 깜빡임·두리번거림·앉기를 매번 다른 간격으로 만들어 기계처럼 보이지 않게 한다.
     커서가 가까이 오면 그쪽을 보고, 바로 앞까지 오면 눈을 마주치며 웃는다. */
  function createHabits(random = Math.random) {
    let blinkAt = 1400; let blinkEnd = 0; let again = false; let turnAt = 4200; let turnEnd = 0; let side = 'left'; let twitchAt = 6000; let held = 'idle'; let heldAt = 0;
    let sitAt = 26000 + random() * 30000; let sitEnd = 0; let smileEnd = 0; let smileFrom = 0;
    return function habit(t, look) {
      let kick = 0; const near = look && Math.hypot(look.x, look.y) < 0.42;
      if (t >= blinkAt) { blinkEnd = t + 130; again = !again && random() < 0.22; blinkAt = t + (again ? 270 : 2200 + random() * 4200); }
      if (t >= turnAt) { side = random() < 0.5 ? 'left' : 'right'; turnEnd = t + 1100 + random() * 1500; turnAt = turnEnd + 3600 + random() * 6500; }
      if (t >= twitchAt) { kick = random() < 0.5 ? -1 : 1; twitchAt = t + 5000 + random() * 9000; }
      if (t >= sitAt) { sitEnd = t + 18000 + random() * 24000; sitAt = sitEnd + 40000 + random() * 50000; }
      if (near && t >= smileFrom) { smileEnd = t + 1100; smileFrom = t + 14000; }
      let want = 'idle';
      if (t < smileEnd) want = 'smile'; else if (look && abs(look.x) > 0.5) want = look.x < 0 ? 'left' : 'right';
      else if (t < sitEnd) want = 'sit'; else if (!look && t < turnEnd) want = side;
      if (want !== held && t - heldAt > 420) { held = want; heldAt = t; }
      const shut = t < blinkEnd;
      return { pose: shut && held === 'idle' ? 'blink' : shut && held === 'sit' ? 'sitblink' : held, kick };
    };
  }
  const HABIT_POSES = ['idle', 'blink', 'left', 'right', 'smile', 'sit', 'sitblink'];

  const states = Object.fromEntries(Object.entries(ACTS).map(([name, { label, duration, message }]) => [name, { label, duration, message }]));
  const stageLabels = ['새싹', '튼튼 새싹', '꽃봉오리', '꽃', '활짝 핀 꽃'];
  root.CEmong = { states, stageLabels, ACTS, HABIT_POSES, frame, posesOf, createHabits, version: 3 };
  if (typeof module === 'object' && module.exports) module.exports = root.CEmong;
})(typeof window !== 'undefined' ? window : globalThis);
