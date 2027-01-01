'use strict';
// 도구의 결과 말에는 AI에게 하는 지시("…할 것.")가 섞여 있다. 사람에게 보이는 줄에서는 그 문장만 뺀다.
const order = (sentence) => {
  const m = /([가-힣])\s?것[.)\]\s]*$/.exec(sentence);
  return Boolean(m) && (m[1].charCodeAt(0) - 0xac00) % 28 === 8; // 할 것, 말 것, 답할 것처럼 ㄹ 받침 뒤의 "것"으로 끝나면 지시다
};
const forPerson = (summary) => String(summary || '').split(/(?<=[.!?…])\s+/).filter((s) => !order(s)).join(' ').trim();

module.exports = { forPerson };
