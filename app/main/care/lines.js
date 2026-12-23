'use strict';

const GREETINGS = {
  early: ['좋은 아침이야|좋은 아침이에요', '천천히 하루를 시작하자|천천히 하루를 시작해요'],
  lunch: ['점심 잘 챙겨|점심 잘 챙겨요', '한숨 돌리기 좋은 시간이야|한숨 돌리기 좋은 시간이에요'],
  late: ['오후엔 잠깐 쉬어도 좋아|오후엔 잠깐 쉬어도 좋아요', '남은 일은 하나씩 보자|남은 일은 하나씩 봐요'],
  night: ['늦었어. 무리하지 마|늦었어요. 무리하지 마세요', '아직 일하고 있구나. 쉬어 가|아직 일하고 있네요. 쉬어 가세요'],
  friday: ['금요일이야. 가볍게 마무리하자|금요일이에요. 가볍게 마무리해요', '이번 주도 수고했어|이번 주도 수고했어요'],
  daytime: ['안녕! 같이 시작하자|안녕하세요! 같이 시작해요', '왔구나. 오늘도 곁에 있을게|오셨네요. 오늘도 곁에 있을게요']
};
const LINES = {
  todo: ['하나 끝냈어|하나 끝냈어요', '할 일에 완료 표시했어|할 일에 완료 표시했어요', '이 일은 다 했어|이 일은 다 했어요',
    '할 일을 하나 덜었어|할 일을 하나 덜었어요', '하나 정리됐어|하나 정리됐어요', '이제 이 일은 내려놔도 돼|이제 이 일은 내려놔도 돼요'],
  feed: ['자료 읽었어|자료 읽었어요', '자료를 담아뒀어|자료를 담아뒀어요', '자료 챙겼어|자료 챙겼어요',
    '필요할 때 이 자료를 같이 보자|필요할 때 이 자료를 같이 봐요', '자료 넣어 뒀어|자료 넣어 뒀어요', '방금 준 자료 보관했어|방금 주신 자료 보관했어요'],
  focus: ['잠깐 쉬자|잠깐 쉬어요', '눈 좀 쉬게 해 줘|눈 좀 쉬게 해 주세요', '물 한 모금 할래?|물 한 모금 하실래요?',
    '어깨 힘을 풀어 봐|어깨 힘을 풀어 보세요', '잠깐 자리에서 일어나 봐|잠깐 자리에서 일어나 보세요', '이제 숨 좀 돌리자|이제 숨 좀 돌려요'],
  pat: ['고마워|고마워요', '포근하다|포근하네요', '기분 좋아|기분 좋아요', '간지러워|간지러워요', '손이 따뜻해|손이 따뜻해요', '살살 쓰다듬어 줬구나|살살 쓰다듬어 주셨네요']
};

function createLines({ getConfig, now = () => new Date(), random = Math.random }) {
  const last = new Map();
  const polite = () => getConfig().persona.speech === 'jondaemal';
  const speech = (pair) => pair.split('|')[Number(polite())];
  const period = (date) => {
    const h = date.getHours();
    if (h >= 19 || h < 5) return 'night';
    if (h < 10) return 'early';
    if (h >= 11 && h < 14) return 'lunch';
    if (date.getDay() === 5) return 'friday';
    return h >= 15 ? 'late' : 'daytime';
  };
  function pick(kind, choices) {
    const available = choices.filter((line) => line !== last.get(kind));
    const line = available[Math.floor(random() * available.length)];
    last.set(kind, line);
    const text = speech(line);
    return /[.!?]$/.test(text) ? text : `${text}.`;
  }
  function pickReaction(kind) {
    const choices = LINES[kind];
    const at = period(now());
    return pick(kind, at === 'night' ? choices.slice(3) : choices);
  }
  return {
    greeting({ date = now(), title, morning = false } = {}) {
      const at = period(date);
      const text = pick('greeting', GREETINGS[at]);
      const task = String(title || '').trim().slice(0, 60);
      return task && (morning || at === 'early') ? `${text} "${task}"${speech('부터 보자|부터 봐요')}.` : text;
    },
    todo: () => pickReaction('todo'),
    feed: () => pickReaction('feed'),
    focus: (minutes) => `${minutes}분 끝! ${pick('focus', period(now()) === 'night'
      ? ['무리하지 마|무리하지 마세요', '이제 푹 쉬어|이제 푹 쉬세요'] : LINES.focus)}`,
    pat: () => pickReaction('pat'),
    duplicate: (title) => `"${title}"${speech('은 이미 읽었어|은 이미 읽었어요')}.`,
    stage: (label) => `${label}${speech(' 단계가 됐어| 단계가 됐어요')}!`
  };
}

module.exports = { createLines };
