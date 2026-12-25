'use strict';
// 사용자의 말이 "그 창에 무엇을 해 달라"는 부탁인가. 남의 글을 읽은 뒤에 카드 없이 다른 창을 맡아도 되는지를 이것으로 정한다(direct.js).
// 창 이름이 나온 뒤의 말만 본다. "말고"처럼 하지 말라는 말이나 다른 곳("여기에", "메일 창에")이 나오면 그 앞까지만 본다.
// 헷갈리면 아니라고 한다. 그때는 카드로 묻게 된다.
const guard = require('./guard');

const NOUN = '입력|기입|작성|기록|추가|수정|변경|교체|저장|선택|체크|클릭|복사|붙여\\s*넣기|복붙|업데이트|갱신|반영|표시|이동';
const EO = '적어|써|넣어|집어\\s*넣어|끼워\\s*넣어|채워|눌러|골라|바꿔|고쳐|열어|켜|띄워|옮겨|붙여|만들어|지워|내려|올려|넘겨|맞춰'; // 적어 (줘)
const STEM = '적|쓰|넣|채우|누르|고르|바꾸|고치|열|켜|띄우|옮기|붙이|만들|지우|내리|올리|넘기|맞추'; // 적고, 적자
const DONE = '적은|쓴|넣은|채운|누른|고른|바꾼|고친|연|켠|띄운|옮긴|붙인|만든|지운|내린|올린|넘긴|맞춘'; // 적은 다음
const PLEASE = '(?:줘|줄\\s*(?:래|수|까)|주세|주시|주면|주라|주고|드려|봐|놔|놓|둬|두고)';
const HA = `(?:해(?=\\s*(?:${PLEASE}|요|서(?:\\s|$)|$))|하고(?!\\s*있)|하자|한\\s*(?:다음|뒤|후)|부탁)`;
const ACT = new RegExp([
  `(?:${NOUN})(?:을|를|도|만|까지)?\\s*(?:좀\\s*)?(?:${HA}|$)`,
  `(?<![가-힣])(?:(?:${EO})\\s*)+(?:${PLEASE}|서(?:\\s|$)|$)`,
  `(?<![가-힣])(?:(?:${EO})\\s*)*(?:${STEM})(?:고(?!\\s*있)(?=\\s|$)|자(?=\\s|$))`,
  `(?<![가-힣])(?:(?:${EO})\\s*)*(?:${DONE})\\s*(?:다음|뒤|후)`,
  `(?:에서|에|좀|도|로|까지)\\s*해\\s*${PLEASE}`
].join('|'));
// "정리해 줘"는 대답으로 정리해 달라는 말일 때가 많다. "엑셀에 정리해 줘"처럼 그 창에 하라고 했을 때만.
const TIDY = new RegExp(`^\\S*(?:\\s*(?:창|화면|파일|문서|시트|표|탭))?(?:에|에다|에다가)\\s+(?!있|나|적힌|쓰인)(?:\\S+\\s+){0,4}?정리\\s*(?:좀\\s*)?${HA}`);
const NOT = /\S*지\s*(?:말|마(?:\s|$)|않)|말고|빼고/;
const ELSEWHERE = '(?:여기|채팅|대화|답장?|메모)(?:창)?(?:에다가|에다|에만|에|로)(?=\\s|$)|(?:\\S+\\s+)?\\S*(?:창|화면|프로그램|앱)(?:에다가|에다|에서|에만|에|으로|로|의)(?=\\s|$)';

// fits(글): 그 글에 이 창의 이름이 나오는가. programs: 아는 프로그램 이름 모두.
function asks(text, fits, programs = []) {
  const others = programs.filter((n) => !fits(`${n} 창에`)).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const elsewhere = new RegExp(`${ELSEWHERE}${others.length ? `|(?:${others.join('|')})(?:에다가|에다|에만|에|으로|로)(?=\\s|$)` : ''}`, 'i');
  return guard.plain(String(text ?? '').replace(/\r?\n/g, ' . ')).split(/[.!?]+(?=\s|$)/).some((part) => {
    if (!fits(part)) return false;
    const words = part.trim().split(' ');
    const at = words.findIndex((_, i) => fits(words.slice(0, i + 1).join(' ')));
    if (at < 0) return false;
    const tail = words.slice(at).join(' ').trim();
    const own = /^\S+(?:\s+(?:창|화면|프로그램|앱|파일|문서)\S*)?/.exec(tail)[0].length;
    const ends = [NOT, elsewhere].map((r) => tail.slice(own).search(r)).filter((n) => n >= 0);
    const mine = tail.slice(0, own + (ends.length ? Math.min(...ends) : tail.length)).trim();
    return ACT.test(mine) || TIDY.test(mine);
  });
}
module.exports = { asks };
