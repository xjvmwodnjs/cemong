/* 목록에서 찾기. 띄어쓰기와 대소문자를 가리지 않고, 초성(ㄱㅈ → 공정)으로도, 받침을 적기 전(공저 → 공정)에도 찾는다.
   과제·동료·설정처럼 화면에 있는 목록을 거를 때 쓴다. 자료 본문처럼 긴 글은 메인의 찾기(app/main/find.js)가 맡는다. */
(function (root) {
  'use strict';
  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const [GA, LAST, JUNG, JONG] = [0xac00, 0xd7a3, 588, 28];
  const squash = (v) => String(v || '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
  const wordsOf = (query) => String(query || '').split(/\s+/).map(squash).filter(Boolean);

  function like(char, want, last) {
    if (char === want) return true;
    const code = char.charCodeAt(0);
    if (code < GA || code > LAST) return false;
    if (CHO.includes(want)) return CHO[Math.floor((code - GA) / JUNG)] === want;
    const w = want.charCodeAt(0);
    return last && w >= GA && w <= LAST && (w - GA) % JONG === 0 && code - w > 0 && code - w < JONG; // 마지막 글자는 받침이 아직 없을 수 있다
  }
  function at(text, word, i) { let n = 0; while (n < word.length && i + n < text.length && like(text[i + n], word[n], n === word.length - 1)) n += 1; return n === word.length; }
  // 이 글에 이 낱말(wordsOf가 준 것)이 있는가. 초성만 적었으면 낱말의 첫머리에서만 찾는다. 아무 데나 맞추면 긴 글마다 걸린다
  function has(part, word) {
    const raw = String(part || '');
    if (/^[ㄱ-ㅎ]+$/.test(word)) return [...raw.matchAll(/[\p{L}\p{N}]+/gu)].some((m) => at(squash(raw.slice(m.index)), word, 0));
    const text = squash(raw);
    for (let i = 0; i + word.length <= text.length; i += 1) if (at(text, word, i)) return true;
    return false;
  }
  // 적은 낱말이 모두 어딘가에 있는가. parts: 이름, 다른 이름, 꼬리표 …
  const hits = (parts, query) => wordsOf(query).every((w) => parts.some((p) => has(p, w)));

  const exported = { squash: squash, wordsOf: wordsOf, has: has, hits: hits };
  if (root && typeof root === 'object') root.CEmongSeek = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
