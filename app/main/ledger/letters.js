'use strict';
// 내가 남긴 기록에 온 소식을 캐릭터가 편지처럼 전하는 말. 누가 보냈는지는 말하지 않는다(사람이 아니라 일을 전한다).
// "반말|존댓말", {제목}은 기록 제목, {과제}는 과제 이름, {수}는 나머지 소식의 수.
const { choose } = require('../features/speak');

const WORDS = {
  sprout: {
    thank: '누가 "{제목}" 기록을 보고 고맙대! 우리 뿌듯하다|누가 "{제목}" 기록을 보고 고맙대요! 우리 뿌듯해요',
    reply: '"{제목}"에 답이 달렸어! 같이 볼까?|"{제목}"에 답이 달렸어요! 같이 볼까요?',
    done: '"{제목}", 누가 끝냈다고 표시해 줬어!|"{제목}", 누가 끝냈다고 표시해 줬어요!',
    report: '"{제목}"에 개인정보가 보인대. 지금은 가려 뒀으니 같이 고쳐 보자|"{제목}"에 개인정보가 보인대요. 지금은 가려 뒀으니 같이 고쳐 봐요',
    kept: '"{제목}" 보관함에 넣었어!|"{제목}" 보관함에 넣었어요!',
    basket: '과제에 담아 둘 만한 게 {수}개 모였어. 같이 볼까?|과제에 담아 둘 만한 게 {수}개 모였어요. 같이 볼까요?'
  },
  cat: {
    thank: '"{제목}", 누가 고맙다네. ...잘했어|"{제목}", 누가 고맙다네요. ...잘하셨어요',
    reply: '"{제목}"에 답 왔어. 볼 거지?|"{제목}"에 답 왔어요. 보실 거죠?',
    done: '"{제목}", 누가 끝냈네|"{제목}", 누가 끝냈네요',
    report: '"{제목}"에 개인정보가 보인다네. 가려 뒀어. 고쳐 줘|"{제목}"에 개인정보가 보인다네요. 가려 뒀어요. 고쳐 주세요',
    kept: '"{제목}", 넣어 뒀어|"{제목}", 넣어 뒀어요',
    basket: '담아 둘 만한 거 {수}개. 볼래?|담아 둘 만한 거 {수}개요. 보실래요?'
  },
  bear: {
    thank: '"{제목}" 덕분에 도움이 됐대~ 토닥토닥|"{제목}" 덕분에 도움이 됐대요~ 토닥토닥',
    reply: '"{제목}"에 답이 왔어~ 천천히 봐|"{제목}"에 답이 왔어요~ 천천히 보세요',
    done: '"{제목}", 누가 마무리해 줬어~|"{제목}", 누가 마무리해 줬어요~',
    report: '"{제목}"에 개인정보가 보인대. 괜찮아, 가려 뒀어. 천천히 고치자|"{제목}"에 개인정보가 보인대요. 괜찮아요, 가려 뒀어요. 천천히 고쳐요',
    kept: '"{제목}" 잘 넣어 뒀어~|"{제목}" 잘 넣어 뒀어요~',
    basket: '음~ 과제에 담을 게 {수}개 있어. 천천히 볼까?|음~ 과제에 담을 게 {수}개 있어요. 천천히 볼까요?'
  },
  bot: {
    thank: '고마움 1개 도착: "{제목}"|고마움 1개 도착했어요: "{제목}"',
    reply: '답 1개 도착: "{제목}"|답 1개 도착했어요: "{제목}"',
    done: '완료 확인: "{제목}"|완료 확인했어요: "{제목}"',
    report: '확인 필요: "{제목}"에 개인정보가 보인대. 지금은 가려 뒀어|확인 필요: "{제목}"에 개인정보가 보인대요. 지금은 가려 뒀어요',
    kept: '보관 완료: "{제목}"|보관 완료했어요: "{제목}"',
    basket: '과제에 담을 거리 {수}개 감지. 확인할래?|과제에 담을 거리 {수}개 감지했어요. 확인하실래요?'
  }
};
const FIRST = ['report', 'reply', 'done', 'thank']; // 여러 소식이 한꺼번에 오면 먼저 손볼 것부터 말한다
const cutTitle = (v) => { const s = String(v || '').trim(); return s.length > 24 ? `${s.slice(0, 23)}…` : s; };

function word(config, kind, values = {}) {
  const set = WORDS[config.pet?.character] || WORDS.sprout;
  return choose(config, set[kind], { ...values, ...(values.제목 !== undefined ? { 제목: cutTitle(values.제목) } : {}) });
}
// 소식 여러 개를 말풍선 하나로. 어디로 갈지(과제)도 함께 준다.
function letterOf(config, letters) {
  const list = [...letters].sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind));
  const top = list[0];
  const more = list.length - 1;
  return { text: `${word(config, top.kind, { 제목: top.title })}${more ? choose(config, ` (소식 ${more}개 더 있어)| (소식 ${more}개 더 있어요)`) : ''}`, id: top.id, kind: top.kind };
}
module.exports = { word, letterOf, WORDS, FIRST };
