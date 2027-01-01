'use strict';
// "단축키 어디서 바꿔?", "다크모드 설정 열어 줘", "동료 화면 열어 줘", "사용법 알려 줘": 자리를 찾아 열어 준다. AI를 부르지 않고, 값은 바꾸지 않는다.
// 자리와 그 다른 이름은 화면이 쓰는 목록(renderer/shared/places.js) 하나에만 있다.
const places = require('../../renderer/shared/places');
const { table } = require('../crm/table');

const OPEN = '(?:좀\\s*)?(?:열어|보여|띄워)\\s*(?:줘|주세요|줄래|봐)';
const settings = new RegExp(`^(.{0,30}?)\\s*(?:환경\\s*)?설정(?:\\s*(?:창|화면))?(?:을|를)?\\s*${OPEN}$`);
const where = /^(.{1,30}?)(?:은|는|을|를)?\s*어디(?:서|에서)\s*(?:바꿔|바꾸(?:지|나요|니|는\s*거야)|바꿀\s*수\s*있어|켜|끄(?:지|나요|니)|꺼|고쳐|설정해|정해)(?:요)?$/;
const peers = new RegExp(`^동료(?:들)?(?:의)?(?:\\s*CE몽)?(?:\\s*(?:목록|화면|대화|대화방|창))?(?:을|를)?\\s*${OPEN}$`, 'i');

const team = new RegExp(`^(팀\\s*보관함|조직도?|관리(?=\\s*(?:탭|화면|창)))(?:의)?(?:\\s*(?:탭|화면|창))?(?:을|를)?\\s*${OPEN}$`);
const work = new RegExp(`^(.{1,20}?)(?:에)?\\s*(?:올릴\\s*(?:것|거)|탭|화면|목록)?(?:을|를)?\\s*${OPEN}$`); // 업무 시스템은 회사가 정한 이름으로 부른다(site/crm.json)
const named = (v) => v.toLowerCase().replace(/\s+/g, '');
const ROOMS = { 조직: [{ org: true }, '조직 화면'], 관리: [{ manage: true }, '관리 화면'] };

// 처음 쓰는 사람의 말. "이 화면 설명해 줘"는 보고 있는 다른 창 이야기일 수 있어서 AI에게 넘긴다
const tour = /^(?:(?:CE몽|너|널|이거|이건|이걸|이\s*앱|대화창|화면)(?:은|는|을|를)?\s*)?(?:(?:사용법|사용\s*방법|쓰는\s*(?:법|방법)|둘러보기)(?:을|를|이|은)?(?:\s*(?:좀\s*)?(?:알려|보여|설명해|가르쳐)\s*(?:줘|주세요|줄래)|\s*(?:뭐야|뭐예요|시작))?|어떻게\s*(?:써|쓰는\s*거야|쓰면\s*돼|사용해)(?:요)?|처음인데\s*(?:뭐부터|어떻게|뭘)\s*(?:해|하면\s*돼)(?:요)?)$/i;

function createJump({ windows }) {
  const found = (word) => { const [place] = places.find(word, 1); return place ? { kind: 'openPlace', place, word } : null; };
  function match(clean) {
    if (peers.test(clean)) return { kind: 'openPeers' };
    const room = clean.match(team);
    if (room) return { kind: 'openTeam', room: room[1].slice(0, 2) };
    const crm = table().on && clean.match(work);
    if (crm && named(crm[1]) === named(table().name)) return { kind: 'openTeam', room: 'crm' };
    if (tour.test(clean)) return { kind: 'openTour' };
    const set = clean.match(settings);
    if (set) return /^(?:환경)?$/.test(set[1].trim()) ? { kind: 'openPlace', place: null } : found(set[1].trim());
    const ask = clean.match(where);
    return ask ? found(ask[1].trim()) : null; // 아는 자리가 아니면 AI가 답한다
  }
  function run(intent, { say }) {
    if (intent.kind === 'openPeers') { windows.openWith('team', 'peers:show', {}); return { ok: true, content: say('동료 화면을 열었어.', '동료 화면을 열었어요.') }; }
    if (intent.kind === 'openTeam') {
      const [at, name] = intent.room === 'crm' ? [{ crm: true }, `${table().name} 화면`] : ROOMS[intent.room] || [null, '팀 보관함'];
      if (at) windows.openWith('team', 'ledger:show', at); else windows.openPage('team');
      return { ok: true, content: say(`${name}을 열었어.`, `${name}을 열었어요.`) };
    }
    if (intent.kind === 'openTour') { windows.openWith('chat', 'tour:start', {}); return { ok: true, content: say('어디에 무엇이 있는지 하나씩 짚어 줄게. 더 궁금하면 "뭐 할 수 있어?"라고 물어봐.', '어디에 무엇이 있는지 하나씩 짚어 드릴게요. 더 궁금하면 "뭐 할 수 있어?"라고 물어봐 주세요.') }; }
    const { place, word } = intent;
    if (!place) { windows.openPage('settings'); return { ok: true, content: say('설정을 열었어.', '설정을 열었어요.') }; }
    windows.openWith('settings', 'settings:show', { id: place.id, word });
    const at = `설정에서 "${place.label}" 자리를`;
    return { ok: true, content: say(`${at} 열었어.`, `${at} 열었어요.`) };
  }
  return { kinds: ['openPlace', 'openPeers', 'openTeam', 'openTour'], match, run };
}
module.exports = { createJump };
