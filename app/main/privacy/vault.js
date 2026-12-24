'use strict';
// AI에게 나가는 글의 문. 이름·메일 주소·전화번호는 [이름 1]처럼 번호표로 바꿔 보내고, 나머지 개인정보는 종류만 남긴다.
// 번호표의 원래 값은 메모리에만 있다. 파일에 쓰지 않으며 앱을 끄면 사라진다. 저장할 때는 저장소의 문(store/guard.js)이 번호까지 뗀다.
const { clean, cleanDeep, TOKEN, HAS_MASK } = require('./clean');

const KEPT = new Set(['이름', '이메일', '전화번호']); // 메일을 보낼 때처럼 사용자가 다시 써야 할 수 있는 것만
const MAX = 2000;
const NOTE = '(개인정보는 [이름 1], [이메일 2]처럼 가려져 있다. [나]는 사용자다. 원래 값을 추측하거나 되묻지 말고 가린 표시 그대로 쓸 것.)';

function createVault({ getOptions = () => ({}) } = {}) {
  const byValue = new Map();
  const byToken = new Map();
  let count = 0;
  function token(type, value) {
    if (!KEPT.has(type)) return '';
    const key = `${type}\n${value}`;
    if (!byValue.has(key)) {
      const made = `[${type} ${count += 1}]`;
      byValue.set(key, made); byToken.set(made, value);
      if (byValue.size > MAX) { const [old, gone] = byValue.entries().next().value; byValue.delete(old); byToken.delete(gone); }
    }
    return byValue.get(key);
  }
  const options = () => ({ ...getOptions(), token, known: [...byValue.keys()].filter((k) => k.startsWith('이름\n')).slice(-200).map((k) => k.slice(3)) });
  const hide = (text) => clean(text, options()).text;
  const restore = (text) => { const { me } = getOptions(); const back = String(text).replace(TOKEN, (all) => byToken.get(all) ?? all); return me ? back.replaceAll('[나]', me) : back; };
  const walk = (value, fn) => (typeof value === 'string' ? fn(value) : Array.isArray(value) ? value.map((v) => walk(v, fn))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, fn)])) : value);
  return {
    hide, restore, NOTE,
    hideDeep: (value) => cleanDeep(value, options()),
    restoreDeep: (value) => walk(value, restore),
    // 되돌리고도 가린 표시가 남아 있나. 사내 서버로 "[이름]"이라는 글자를 그대로 보내는 일을 막는다.
    masked: (value) => HAS_MASK.test(JSON.stringify(value ?? '')),
    // 화면에 보일 답에서만 원래 값으로 되돌린다. 저장된 대화를 다시 열면 [이름]으로 보인다.
    reveal: (e) => (e.type === 'final' ? { ...e, content: restore(e.content) } : e),
    // 가린 것이 있으면 무슨 표시인지 한 줄로 알려 준다.
    hideText(text) { const safe = hide(text); return HAS_MASK.test(safe) ? `${NOTE}\n${safe}` : safe; },
    hideMessages(messages) {
      const safe = messages.map((m) => (typeof m.content === 'string' && m.content ? { ...m, content: hide(m.content) } : m));
      const last = safe.findLastIndex((m) => m.role === 'user');
      if (last >= 0 && safe.some((m) => typeof m.content === 'string' && HAS_MASK.test(m.content))) safe[last] = { ...safe[last], content: `${NOTE}\n${safe[last].content}` };
      return safe;
    },
    clear() { byValue.clear(); byToken.clear(); }
  };
}
module.exports = { createVault, NOTE };
