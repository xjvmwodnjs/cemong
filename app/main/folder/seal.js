'use strict';
// 파일과 명령 결과를 AI에게 보이기 전에 비밀번호·토큰·번호를 [비밀번호 1]로 바꾸고, 고친 글이 돌아오면 원래 값으로 되돌린다.
// 이름·메일·전화는 privacy/vault.js가 같은 방식으로 한다. 원래 값은 메모리에만 있고, 폴더를 그만 맡기거나 앱을 끄면 사라진다.
const { clean, HAS_MASK } = require('../privacy/clean');
const VAULT = new Set(['이름', '이메일', '전화번호']); // 이 셋은 원래 글자 그대로 두고 vault에 맡긴다

// vault: 이름·메일·전화를 가렸다가 되돌리는 문(privacy/vault.js). 그것까지 지나도 한 글자도 안 바뀌는 글인지 볼 때 쓴다.
function createSeal({ getOptions = () => ({}), vault = { hide: (t) => t, restore: (t) => t } } = {}) {
  const byValue = new Map(); const byToken = new Map();
  const token = (type, _value, piece) => {
    if (VAULT.has(type) || piece === undefined) return piece;
    const key = `${type}\n${piece}`;
    if (!byValue.has(key)) { const made = `[${type} ${byValue.size + 1}]`; byValue.set(key, made); byToken.set(made, piece); }
    return byValue.get(key);
  };
  const ANY = /\[[^\[\]\n]{1,20} \d{1,6}\]/g;
  const hide = (text) => clean(text, { ...getOptions(), me: '', token }).text;
  const show = (text) => String(text).replace(ANY, (all) => byToken.get(all) ?? all);
  // 되돌리지 못한 표시. 그대로 쓰면 원래 값이 지워진다. 원래 파일에 있던 글자면 괜찮다.
  const lost = (text, original = '') => [...String(text).matchAll(new RegExp(HAS_MASK.source, 'g'))].map((m) => m[0]).find((m) => !original.includes(m)) || '';
  return { hide, show, lost, exact: (text) => show(vault.restore(vault.hide(hide(text)))) === text, clear() { byValue.clear(); byToken.clear(); } };
}
module.exports = { createSeal };
