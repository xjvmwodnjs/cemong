'use strict';
// 처음 쓰는 사람이 자기 파일 없이도 해 볼 연습용 메일. 지어낸 것이라 팀 보관함, 동료, 업무 시스템으로는 나가지 않는다(isPractice).
const DAYS = '일월화수목금토';
const day = (now, n) => { const d = new Date(now); d.setDate(d.getDate() + n); return d; };
const say = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일(${DAYS[d.getDay()]})`;
const workday = (now, n) => { let d = day(now, n); while ([0, 6].includes(d.getDay())) d = day(d, 1); return d; };

function practiceMail(now = new Date()) {
  const [a, b, c] = [workday(now, 2), workday(now, 5), workday(now, 9)];
  return { kind: 'mail', source: '연습용', title: '(연습) 시료 평가 결과 공유와 요청 사항', meta: { practice: true }, text: `안녕하세요, 평가 담당입니다.

지난주에 받은 1차 시료의 평가가 끝나 결과를 공유드립니다. 전체 수율은 지난번보다 2%p 올랐습니다. 다만 가장자리 쪽에서 같은 모양의 불량이 되풀이되고 있어 원인 확인이 필요합니다.

1. ${say(a)}까지 불량 위치 사진을 보내 주세요.
2. ${say(b)}까지 개선 일정표 회신 부탁드립니다.
3. 2차 시료 수량을 정해 주시기 바랍니다.

다음 회의는 ${say(c)} 오후 2시에 온라인으로 하겠습니다.
감사합니다.` };
}
const isPractice = (feed) => feed?.meta?.practice === true;
module.exports = { practiceMail, isPractice };
