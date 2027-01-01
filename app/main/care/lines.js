'use strict';
// AI 없이 하는 짧은 말. 문구는 voices.js에서 지금 친구의 것을 고르고, 같은 말을 잇따라 하지 않는다.
const { voiceOf, isPolite, phrase, speak } = require('./voices');
const { glanceLine } = require('../ingest/glance');

function createLines({ getConfig, now = () => new Date(), random = Math.random }) {
  const last = new Map();
  const say = (kind, values) => speak(getConfig(), kind, values);
  const period = (date) => {
    const h = date.getHours();
    if (h >= 19 || h < 5) return 'night';
    if (h < 10) return 'early';
    if (h >= 11 && h < 14) return 'lunch';
    if (date.getDay() === 5) return 'friday';
    return h >= 15 ? 'late' : 'daytime';
  };
  function pick(slot, choices) {
    const available = choices.filter((line) => line !== last.get(slot));
    const line = available[Math.floor(random() * available.length)];
    last.set(slot, line);
    return phrase(getConfig(), line);
  }
  function pickReaction(kind) {
    const choices = voiceOf(getConfig()).lines[kind];
    return pick(kind, period(now()) === 'night' ? choices.slice(3) : choices);
  }
  return {
    greeting({ date = now(), title, morning = false } = {}) {
      const at = period(date); const { lines } = voiceOf(getConfig());
      const text = pick('greeting', lines[at]);
      const task = String(title || '').trim().slice(0, 60);
      return task && (morning || at === 'early') ? `${text} "${task}"${phrase(getConfig(), lines.first[0])}` : text;
    },
    welcome: () => say('welcome'), // 처음 만난 날. 아직 아무것도 없는 사람에게 "오늘 몫은 충분히 했어"라고 하지 않는다
    todo: () => pickReaction('todo'),
    feed: () => pickReaction('feed'),
    // 개인정보를 뺐으면 몇 곳인지 말해 준다. 원문과 다르다는 것을 모르면 헷갈린다.
    removed: (n = 0) => (n ? `개인정보 ${n}곳은 빼고 담았어${isPolite(getConfig()) ? '요' : ''}.` : ''),
    took: (n) => (isPolite(getConfig()) ? `할 일 ${n}개를 담았어요. 때가 되면 알려 드릴게요!` : `할 일 ${n}개를 담았어. 때가 되면 알려 줄게!`),
    glance: (g) => glanceLine(g, isPolite(getConfig())),
    sealed: (results = []) => (results.some((r) => r.feed?.meta?.sealed) ? `보안 문서는 사내 OpenCode로 열었어${isPolite(getConfig()) ? '요' : ''}.${getConfig().documents?.sealed === 'team' ? '' : ` 읽은 글은 이 PC에만 둘게${isPolite(getConfig()) ? '요' : ''}.`}` : ''),
    // 이미지 모델이 막혔으면 말해 준다. 그래프나 사진 내용이 빠진 까닭을 모르면 헷갈린다. 자세한 까닭은 자료 끝에 적혀 있다.
    unseen: (results = []) => (results.some((r) => r.looked?.modelError) ? `이미지 모델이 답을 안 줘서 그림은 글자만 읽었어${isPolite(getConfig()) ? '요' : ''}.` : ''),
    // 스스로 가져온 것. 사용자가 준 것이 아니므로 "읽었어"가 아니라 "왔어"라고 말한다.
    arrived: (feeds) => {
      const kinds = new Set(feeds.map((f) => f.kind));
      const [kind, unit] = kinds.size > 1 ? ['소식', '개'] : ({ mail: ['메일', '통'], chat: ['메신저 글', '개'] })[[...kinds][0]] || ['자료', '개'];
      return say('arrived', { 종류: kind, 수: `${feeds.length}${unit}`, 제목: String(feeds[0].title).slice(0, 40) });
    },
    focus: (minutes) => `${minutes}분 끝! ${pick('focus', voiceOf(getConfig()).lines[period(now()) === 'night' ? 'focusNight' : 'focus'])}`,
    pat: () => pickReaction('pat'),
    duplicate: (title) => say('duplicate', { 제목: title }),
    stage: (label) => say('stage', { 단계: label }),
    due: (title, others = 0) => (others ? say('dueMany', { 제목: title, 수: others }) : say('due', { 제목: title })),
    later: () => say('later'),
    approval: (title) => say('approval', { 제목: title }),
    firstRun: () => (isPolite(getConfig()) ? '안녕하세요! 같이 지낼 친구를 골라 주실래요?' : '안녕! 같이 지낼 친구를 골라 줄래?')
  };
}

module.exports = { createLines };
