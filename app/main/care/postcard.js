'use strict';
// 마음 엽서. 채팅은 어떤 엽서인지만 알아듣고, 그리는 일은 대화창(chat-postcard.js)이 한다. 여기서는 그림을 건네고, 다 그린 것을 복사하거나 저장한다.
// 받는 사람과 적은 말은 저장하지 않는다. 업무 숫자나 실적은 넣지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const ART = path.join(__dirname, '..', '..', 'assets', 'characters');
const KINDS = {
  thanks: { name: '고마워', words: '고마워|감사|감사해|감사합니다|고맙습니다|땡큐' },
  birthday: { name: '생일 축하', words: '생일|생일\\s*축하|생일\\s*축하해' },
  welldone: { name: '수고했어', words: '수고|수고했어|수고하셨어요|고생했어|고생|고생하셨어요|애썼어' },
  congrats: { name: '축하해', words: '축하|축하해|승진\\s*축하|합격\\s*축하|결혼\\s*축하|출산\\s*축하' },
  cheerup: { name: '힘내', words: '힘내|응원|화이팅|파이팅' },
  sorry: { name: '미안해', words: '미안|미안해|죄송|사과' },
  season: { name: '연말 인사', words: '연말|연말\\s*인사|새해|새해\\s*인사|크리스마스|성탄절|명절|추석|설날|설' }
};
const all = Object.values(KINDS).map((k) => k.words).join('|');
const make = '(?:하나\\s*)?(?:만들어|그려|써|보내게\\s*만들어)\\s*(?:줘|주세요|줄래|볼래|보자)';
const shape = new RegExp(`^(?:(.{1,20}?)\\s*(?:한테|에게|께|님께)\\s*(?:줄|보낼|드릴)?\\s*)?(${all})?\\s*(?:엽서|축하\\s*카드|카드)(?:를|을|좀)?\\s*${make}$`);
const PICTURE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

function match(clean) {
  const m = clean.match(shape); if (!m) return null;
  if (!m[2] && !/엽서/.test(clean)) return null; // "카드 만들어 줘"만으로는 무슨 카드인지 모른다
  const kind = m[2] && Object.keys(KINDS).find((k) => new RegExp(`^(?:${KINDS[k].words})$`).test(m[2]));
  return { kind: 'postcard', card: kind || '', to: (m[1] || '').trim().slice(0, 20) };
}
function run(intent, { say }) {
  if (!intent.card) return { ok: true, content: say('어떤 엽서로 할까?', '어떤 엽서로 할까요?'), more: { chips: Object.values(KINDS).map((k) => ({ label: k.name, say: `${intent.to ? `${intent.to}에게 ` : ''}${k.name} 엽서 만들어 줘` })) } };
  return { ok: true, event: 'gift', content: say('짜잔! 받는 사람이랑 문구를 고쳐서 그림으로 가져가. 적은 말은 어디에도 저장하지 않아.', '짜잔! 받는 사람과 문구를 고쳐서 그림으로 가져가세요. 적으신 말은 어디에도 저장하지 않아요.'), more: { card: { kind: intent.card, to: intent.to } } };
}

// 화면의 캔버스는 파일에서 읽은 그림을 다시 꺼내지 못한다. 그래서 그림을 글(data URL)로 건넨다. 정해진 폴더의 정해진 이름만 준다.
const name = /^[a-z0-9]{1,20}$/;
function art({ character, pose, props }) {
  const read = (...parts) => `data:image/webp;base64,${fs.readFileSync(path.join(ART, ...parts)).toString('base64')}`;
  if (!name.test(character) || !name.test(pose) || !Array.isArray(props) || props.length > 8 || !props.every((p) => typeof p === 'string' && name.test(p))) return { ok: false, error: '그림을 고르지 못했어.' };
  return { ok: true, item: { friend: read(character, `${pose}.webp`), props: Object.fromEntries(props.map((p) => [p, read('props', `${p}.webp`)])) } };
}
function pictureOf(nativeImage, url) {
  if (typeof url !== 'string' || url.length > 12e6 || !PICTURE.test(url)) return null;
  const image = nativeImage.createFromDataURL(url); return image.isEmpty() ? null : image;
}
module.exports = { match, run, art, pictureOf, KINDS, kinds: ['postcard'] };
