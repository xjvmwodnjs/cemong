'use strict';
// "단축키 어디서 바꿔?", "다크모드 설정 열어 줘", "동료 화면 열어 줘": 자리를 찾아 열어 준다. AI를 부르지 않고, 값은 바꾸지 않는다.
// 자리와 그 다른 이름은 화면이 쓰는 목록(renderer/shared/places.js) 하나에만 있다.
const places = require('../../renderer/shared/places');

const OPEN = '(?:좀\\s*)?(?:열어|보여|띄워)\\s*(?:줘|주세요|줄래|봐)';
const settings = new RegExp(`^(.{0,30}?)\\s*(?:환경\\s*)?설정(?:\\s*(?:창|화면))?(?:을|를)?\\s*${OPEN}$`);
const where = /^(.{1,30}?)(?:은|는|을|를)?\s*어디(?:서|에서)\s*(?:바꿔|바꾸(?:지|나요|니|는\s*거야)|바꿀\s*수\s*있어|켜|끄(?:지|나요|니)|꺼|고쳐|설정해|정해)(?:요)?$/;
const peers = new RegExp(`^동료(?:들)?(?:의)?(?:\\s*CE몽)?(?:\\s*(?:목록|화면|대화|대화방|창))?(?:을|를)?\\s*${OPEN}$`, 'i');

function createJump({ windows }) {
  const found = (word) => { const [place] = places.find(word, 1); return place ? { kind: 'openPlace', place, word } : null; };
  function match(clean) {
    if (peers.test(clean)) return { kind: 'openPeers' };
    const set = clean.match(settings);
    if (set) return /^(?:환경)?$/.test(set[1].trim()) ? { kind: 'openPlace', place: null } : found(set[1].trim());
    const ask = clean.match(where);
    return ask ? found(ask[1].trim()) : null; // 아는 자리가 아니면 AI가 답한다
  }
  function run(intent, { say }) {
    if (intent.kind === 'openPeers') { windows.openWith('team', 'peers:show', {}); return { ok: true, content: say('동료 화면을 열었어.', '동료 화면을 열었어요.') }; }
    const { place, word } = intent;
    if (!place) { windows.openPage('settings'); return { ok: true, content: say('설정을 열었어.', '설정을 열었어요.') }; }
    windows.openWith('settings', 'settings:show', { id: place.id, word });
    const at = `설정에서 "${place.label}" 자리를`;
    return { ok: true, content: say(`${at} 열었어.`, `${at} 열었어요.`) };
  }
  return { kinds: ['openPlace', 'openPeers'], match, run };
}
module.exports = { createJump };
