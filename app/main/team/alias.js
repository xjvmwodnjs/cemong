'use strict';
// 팀에 보이는 이름. 실명 대신 스스로 정한 역할이나 별명이고, 정하지 않았으면 번호로만 구분한다.
const { redact } = require('./redact');

function aliasOf(config) {
  const alias = String(config.team?.alias || '').trim();
  const real = String(config.user?.name || '').trim();
  const code = `팀원 ${String(config.user?.id || '0000').slice(-4).toUpperCase()}`;
  if (!alias || (real.length >= 2 && alias.includes(real))) return code;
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
