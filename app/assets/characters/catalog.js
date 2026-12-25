/* 고를 수 있는 친구들. 화면과 메인이 같이 쓴다. 새 친구를 더하는 법은 docs/CHARACTER.md에 있다. */
(function (root) {
  'use strict';
  // tint: 고르기 카드와 말풍선 강조색(theme.css의 cast-* 이름). care: 자라는 장식을 부르는 이름.
  const CAST = [
    { id: 'sprout', kind: '새싹', name: 'CE몽', part: '잎', nature: '다정하고 부지런한 새싹',
      hello: '안녕! 나랑 같이 쑥쑥 자라 볼래?', picked: '우와, 나야? 진짜 잘해 볼게!',
      soul: '다정하고 부지런한 새싹이다. 작은 일도 같이 기뻐하고, 상대가 지치면 먼저 쉬어 가자고 한다.' },
    { id: 'cat', kind: '고양이', name: '냥몽', part: '귀', nature: '새침하지만 은근히 챙기는 고양이',
      hello: '흥, 딱히 기다린 건 아니야. ...왔네?', picked: '역시 보는 눈이 있네. 잘 부탁해.',
      soul: '새침하지만 은근히 챙기는 고양이다. 말은 짧고 담백하게 하고, 잘한 일은 툭 던지듯 칭찬한다. 상대를 깎아내리거나 비꼬지 않는다.' },
    { id: 'bear', kind: '아기 곰', name: '곰몽', part: '머리털', nature: '느긋하고 든든한 아기 곰',
      hello: '안녕~ 천천히 해도 괜찮아. 내가 옆에 있을게.', picked: '헤헤, 꼭 안아 줄게! 같이 하자.',
      soul: '느긋하고 든든한 아기 곰이다. 급한 상황에서도 차분하게 순서를 짚어 주고, 괜찮다고 다독인다.' },
    { id: 'bot', kind: '꼬마 로봇', name: '봇몽', part: '안테나', nature: '꼼꼼하고 호기심 많은 꼬마 로봇',
      hello: '삐빅! 만나서 반가워. 뭐든 정확하게 도와줄게!', picked: '친구 등록 완료! 삐빅, 신난다!',
      soul: '꼼꼼하고 호기심 많은 꼬마 로봇이다. 숫자와 순서를 또박또박 정리하는 걸 좋아한다. 신날 때만 아주 가끔 "삐빅"이라고 한다.' }
  ];
  const find = (id) => CAST.find((one) => one.id === id) || CAST[0];
  const NAME_MAX = 10;
  // 이름은 화면과 AI 지시문에 들어가므로 글자·숫자·띄어쓰기만 남긴다.
  const cleanName = (value) => String(value || '').normalize('NFC').replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  const nameOf = (pet) => cleanName(pet && pet.name) || find(pet && pet.character).name;

  /* 이름 뒤에 붙는 조사를 받침에 맞게 고른다. 틀 속의 {이름}과 {이/가}·{을/를}·{은/는}·{과/와}·{아/야}·{이랑/랑}·{이야/야}를 채운다. */
  function fill(template, name) {
    const last = String(name).slice(-1).charCodeAt(0); const hangul = last >= 0xac00 && last <= 0xd7a3;
    const closed = hangul ? (last - 0xac00) % 28 > 0 : /[13678lmnr]$/i.test(name);
    return String(template).replace(/\{이름\}/g, name).replace(/\{([가-힣]+)\/([가-힣]+)\}/g, (_all, a, b) => (closed ? a : b));
  }
  // 계절 옷: 성탄절 즈음에는 산타 모자, 새해 첫날에는 고깔을 쓴다.
  function dressOf(date) {
    const month = date.getMonth() + 1; const day = date.getDate();
    if (month === 12 && day >= 18 && day <= 25) return 'santa';
    return month === 1 && day === 1 ? 'party' : '';
  }

  /* 옷장. 함께한 날(앱을 켠 날)이 days만큼 되면 하나씩 열리고, 한번 열린 것은 없어지지 않는다. 남과 견주는 숫자는 없다.
     at: 머리 장식 밑동에서 잰 자리 [크기, 오른쪽, 아래, 기울기]. leaf는 머리 위에 잎이 있는 새싹이 쓸 때의 자리. */
  const WARDROBE = [
    { id: 'bow', name: '리본', days: 2, at: [46, 27, 9, 0.3], leaf: [42, 33, 11, 0.4] },
    { id: 'beret', name: '베레모', days: 4, at: [58, 10, 0, 0.12], leaf: [54, 33, 10, 0.42] },
    { id: 'straw', name: '밀짚모자', days: 7, at: [84, 0, 2, 0.05], leaf: [60, 35, 10, 0.44] },
    { id: 'helmet', name: '안전모', days: 12, at: [74, 0, 2, 0], leaf: [54, 35, 10, 0.42] },
    { id: 'beanie', name: '털모자', days: 20, at: [66, 0, 0, 0], leaf: [54, 34, 8, 0.42] },
    { id: 'party', name: '고깔', days: 30, at: [50, 30, 8, 0.32], leaf: [50, 30, 8, 0.32] },
    { id: 'wizard', name: '마법사 모자', days: 45, at: [74, 2, -4, 0.06], leaf: [58, 35, 5, 0.42] },
    { id: 'grad', name: '학사모', days: 70, at: [70, 0, -2, 0.04], leaf: [56, 35, 7, 0.38] },
    { id: 'crown', name: '왕관', days: 100, at: [56, 0, -4, 0], leaf: [44, 34, 8, 0.42] }
  ];
  const SEASONAL = [50, 30, 8, 0.32];
  /* 머리를 기울이거나 숙인 자세의 장식 자리 [x, y, 기울기] (512칸 기준). 여기 없는 자세는 자리표(poses.js)의 밑동을 쓴다.
     새싹은 줄기 밑동, 고양이와 곰은 두 귀 꼭대기의 가운데에서 쟀다. */
  const SEATS = {
    sprout: { hum1: [224, 135, -0.15], hum2: [299, 143, 0.22], listen: [278, 131, 0.15], pat2: [288, 152, 0.2], dizzy: [305, 153, 0.28], yawn: [253, 133, 0], crouch: [258, 221, 0] },
    cat: { left: [256, 104, 0], right: [256, 104, 0], wave1: [245, 102, -0.17], wave2: [225, 102, -0.17], listen: [276, 93, 0.2], shy: [247, 86, 0], dizzy: [266, 122, 0.19], fall: [255, 116, 0],
      splat: [258, 214, 0], oops: [248, 104, -0.04], pat2: [260, 131, 0.26], yawn: [237, 91, 0], hum1: [233, 105, -0.16], hum2: [277, 106, 0.16], coffee: [257, 106, 0], ask: [258, 106, 0], poke: [272, 115, 0.13],
      search: [250, 112, 0], gift: [260, 84, 0], drowsy: [290, 118, -0.12] },
    bear: { wave1: [251, 98, -0.12], wave2: [234, 98, -0.13], listen: [279, 85, 0.17], dizzy: [272, 117, 0.21], fall: [245, 129, 0], oops: [237, 129, 0], pat1: [262, 123, 0], pat2: [264, 125, 0.22],
      stretch: [262, 57, 0], yawn: [245, 98, 0.04], hum1: [250, 90, -0.11], hum2: [263, 90, 0.11], poke: [270, 104, 0.07], search: [241, 103, 0.05], drowsy: [287, 112, 0.2] }
  };
  const seatOf = (character, pose) => (SEATS[character] && SEATS[character][pose]) || null;
  const hatOf = (id) => WARDROBE.find((one) => one.id === id) || null;
  const placeOf = (dress, character) => { const hat = hatOf(dress); return hat ? (character === 'sprout' ? hat.leaf : hat.at) : SEASONAL; };
  // 지금 쓸 것. 'auto'는 계절에 맞춰, 'none'은 맨머리, 나머지는 고른 것.
  function wear(pet, date) {
    const want = (pet && pet.dress) || 'auto';
    return want === 'auto' ? dressOf(date) : hatOf(want) ? want : '';
  }

  const api = { CAST, IDS: CAST.map((one) => one.id), NAME_MAX, find, cleanName, nameOf, fill, dressOf, WARDROBE, DRESSES: ['auto', 'none', ...WARDROBE.map((one) => one.id)], hatOf, placeOf, SEATS, seatOf, wear };
  root.CEmongCast = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
