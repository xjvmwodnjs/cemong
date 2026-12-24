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

  const api = { CAST, IDS: CAST.map((one) => one.id), NAME_MAX, find, cleanName, nameOf, fill, dressOf };
  root.CEmongCast = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
