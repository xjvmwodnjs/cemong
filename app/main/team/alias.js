'use strict';
// 팀에 보이는 이름. 실명 대신 스스로 정한 역할이나 별명이고, 정하지 않았으면 번호로만 구분한다.
const { redact } = require('./redact');
const LATIN_NAME = /^[a-z][a-z.'-]*(?:[ ,]+[a-z][a-z.'-]*){1,3}$/i;
// 이름꼴과 겹치는 영문 별명은 두 낱말 모두 아래 색·동물·역할 낱말일 때 쓸 수 있다.
const WORDS = new Set('black blue brown golden gray green orange pink purple red silver white yellow bear bird cat dog dolphin eagle fox frog lion owl panda rabbit seal tiger whale wolf design helper maker planner support team happy lucky little big sunny quiet brave swift cozy fuzzy night morning winter summer spring autumn blue sky star moon sun cloud rain snow river ocean mountain forest tree leaf apple peach lemon mint coffee cookie rocket robot chip wafer silicon'.split(' '));
const latinName = (v) => LATIN_NAME.test(v) && !v.toLowerCase().split(/[ ,]+/).every((word) => WORDS.has(word));

function aliasOf(config) {
  const alias = String(config.team?.alias || '').trim();
  const real = String(config.user?.name || '').trim();
  const code = `팀원 ${String(config.user?.id || '0000').slice(-4).toUpperCase()}`;
  if (!alias || latinName(alias) || (real.length >= 2 && alias.toLowerCase().includes(real.toLowerCase()))) return code;
  const { text } = redact(alias, { me: real });
  return /\[[^\]]+\]/.test(text) ? code : alias.slice(0, 20);
}
// 화면에서 별명을 정할 때 왜 안 되는지 알려 준다. 괜찮으면 빈 글.
function aliasProblem(config, alias) {
  const want = String(alias || '').trim();
  if (!want) return '';
  if (want.length > 20) return '별명은 20자까지 쓸 수 있어.';
  return aliasOf({ ...config, team: { ...config.team, alias: want } }) === want ? '' : '사람 이름이나 연락처처럼 보여서 쓸 수 없어. "공정 담당"처럼 역할로 적어 줘.';
}
module.exports = { aliasOf, aliasProblem };
