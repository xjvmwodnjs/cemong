'use strict';
// AI에게 나가는 글의 문. 이름·메일 주소·전화번호는 [이름 1]처럼 번호표로 바꿔 보내고, 나머지 개인정보는 종류만 남긴다.
// 번호표의 원래 값은 메모리에만 있다. 파일에 쓰지 않으며 앱을 끄면 사라진다. 저장할 때는 저장소의 문(store/guard.js)이 번호까지 뗀다.
const { clean, cleanDeep, TOKEN, HAS_MASK } = require('./clean');

const KEPT = new Set(['이름', '이메일', '전화번호']); // 메일을 보낼 때처럼 사용자가 다시 써야 할 수 있는 것만
const MAX = 2000;
const NOTE = '(개인정보는 [이름 1], [이메일 2]처럼 가려져 있다. [나]는 사용자다. 원래 값을 추측하거나 되묻지 말고 가린 표시 그대로 쓸 것. 번호 없는 [이름]은 저장할 때 이름을 지운 자리라 누구인지 알 수 없다. 특정 사람으로 단정하지 말고, 사람으로 가려야 답할 수 있으면 이름은 저장하지 않는다고 짧게 알릴 것.)';

function createVault({ getOptions = () => ({}) } = {}) {
  const byValue = new Map();
  const byToken = new Map();
  let count = 0;
  let tail = '';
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
  // 도구에 준 값은 JSON 글자라, 풀어서 가린 뒤 다시 묶어야 따옴표가 깨지지 않는다.
  const hideJson = (text) => { try { return JSON.stringify(cleanDeep(JSON.parse(text), options())); } catch { return hide(text); } };
  const restore = (text) => { const { me } = getOptions(); const back = String(text).replace(TOKEN, (all) => byToken.get(all) ?? all); return me ? back.replaceAll('[나]', me) : back; };
  const walk = (value, fn) => (typeof value === 'string' ? fn(value) : Array.isArray(value) ? value.map((v) => walk(v, fn))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, fn)])) : value);
  return {
    hide, restore, NOTE,
    hideDeep: (value) => cleanDeep(value, options()),
    restoreDeep: (value) => walk(value, restore),
    plainDeep: (value) => cleanDeep(value, getOptions()),
    // 되돌리고도 가린 표시가 남아 있나. 사내 서버로 "[이름]"이라는 글자를 그대로 보내는 일을 막는다.
    masked: (value) => HAS_MASK.test(JSON.stringify(value ?? '')),
    // 화면으로 가는 소식에서만 원래 값으로 되돌린다. 저장된 대화를 다시 열면 [이름]으로 보인다.
    // 답은 토막으로 오므로 번호표가 두 토막에 걸치면("[이름" + " 1]") 닫힐 때까지 붙들어 둔다.
    reveal(e) {
      if (e.type === 'approval') return e; // 카드에는 실제로 나가거나 저장될 글이 이미 들어 있다
      // 펼쳐 보는 목록은 저장된 모습 그대로 화면에 보인다.
      if (e.type !== 'delta') { tail = ''; return e.views ? { ...walk({ ...e, views: undefined }, restore), views: e.views } : walk(e, restore); }
      const text = tail + (e.text || '');
      const cut = /\[[^\]\n]{0,14}$/.exec(text)?.index ?? text.length;
      tail = text.slice(cut);
      return { ...e, text: restore(text.slice(0, cut)) };
    },
    // 가린 것이 있으면 무슨 표시인지 한 줄로 알려 준다.
    hideText(text) { const safe = hide(text); return HAS_MASK.test(safe) ? `${NOTE}\n${safe}` : safe; },
    hideMessages(messages) {
      const safe = messages.map((m) => ({ ...m, ...(typeof m.content === 'string' && m.content ? { content: hide(m.content) } : {}), ...(m.reasoning_content ? { reasoning_content: hide(String(m.reasoning_content)) } : {}),
        ...(Array.isArray(m.tool_calls) ? { tool_calls: m.tool_calls.map((c) => ({ ...c, function: { ...c.function, arguments: hideJson(c.function?.arguments) } })) } : {}) }));
      const last = safe.findLastIndex((m) => m.role === 'user');
      if (last >= 0 && safe.some((m) => typeof m.content === 'string' && HAS_MASK.test(m.content))) safe[last] = { ...safe[last], content: `${NOTE}\n${safe[last].content}` };
      return safe;
    },
    clear() { byValue.clear(); byToken.clear(); tail = ''; }
  };
}
module.exports = { createVault, NOTE };
