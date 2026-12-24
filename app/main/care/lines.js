'use strict';
// AI 없이 하는 짧은 말. 문구는 voices.js에서 지금 친구의 것을 고르고, 같은 말을 잇따라 하지 않는다.
const { voiceOf, isPolite, phrase, speak } = require('./voices');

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
    todo: () => pickReaction('todo'),
    feed: () => pickReaction('feed'),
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
