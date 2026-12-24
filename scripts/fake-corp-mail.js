'use strict';
// 연습 서버의 메일과 일정. 사내 메일 API 승인을 기다리는 동안 자동 수집과 비서 기능을 먼저 써 보게 한다. 모두 지어낸 내용이다.
const HOUR = 3600000;
const SIZE = 20;
const p = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;

const MAILS = [
  ['고객A', '샘플 일정 확인 요청', '안녕하세요.<br>다음 샘플 입고일을 <b>내일까지</b> 알려주시면 저희 쪽 평가 일정을 잡겠습니다.<br>확인 부탁드립니다.'],
  ['동료B', '주간 회의 자료', '회의 자료 초안입니다. 3쪽 표에 지난주 수치를 넣어 주실 수 있을까요? 오늘 퇴근 전까지면 됩니다.'],
  ['고객C', 'Question about the test log', 'Hi,<br>Could you share the test log for the second lot? We need it before the call on Friday.<br>Thanks.'],
  ['총무', '이번 주 식단 안내', '이번 주 식단을 알려드립니다. 회신은 필요 없습니다.'],
  ['고객A', '야간 재부팅 현상 문의', '어젯밤 11시쯤 장비가 두 번 재부팅됐습니다. 로그를 첨부하니 원인을 봐 주세요. 같은 현상이 지난달에도 있었습니다.'],
  ['동료D', 'RE: 결과 공유', '보내 주신 결과 잘 받았습니다. 검토하고 다음 주 월요일까지 의견 드리겠습니다.']
];
// 켜기 전 하루 동안 온 25통(두 쪽 분량)과, 켠 뒤 4분마다 한 통씩 새로 온다.
function mailbox(startedAt, now) {
  const early = Array.from({ length: 25 }, (_, i) => +startedAt - (i + 1) * 50 * 60000);
  const later = Array.from({ length: Math.min(200, Math.floor((now - startedAt) / 240000)) }, (_, i) => +startedAt + (i + 1) * 240000);
  return [...early.reverse(), ...later].map((at, i) => {
    const [name, subject, body] = MAILS[i % MAILS.length];
    return { mailId: `mail-${i + 1}`, subject: i < MAILS.length ? subject : `${subject} (${i + 1})`, sender: { name }, receivedAt: new Date(at).toISOString(), body: `<div>${body}</div>` };
  }).reverse();
}

// 오늘과 내일 일정. 하나는 서버를 켠 지 20분 뒤에 시작해서 회의 준비 알림을 볼 수 있다.
function schedule(startedAt) {
  const at = (add, h) => { const d = new Date(startedAt); d.setDate(d.getDate() + add); d.setHours(h, 0, 0, 0); return +d; };
  return [['고객A 샘플 일정 회의', +startedAt + 20 * 60000, '회의실 3', ['고객A', '동료B']], ['주간 회의', at(1, 10), '회의실 1', ['동료B', '동료D']], ['고객C 통화', at(1, 15), '온라인', ['고객C']]]
    .map(([subject, start, room, attendees], i) => ({ id: `event-${i + 1}`, subject, startAt: new Date(start).toISOString(), endAt: new Date(start + HOUR).toISOString(), room, attendees }));
}

// 이 경로가 아니면 null. since가 시각이 아니면 진짜 서버처럼 400을 준다.
function answerMail(url, startedAt, now = new Date()) {
  const path = url.pathname;
  const q = url.searchParams;
  if (path === '/api/v1/mails') {
    const since = Date.parse(q.get('since') || '');
    if (Number.isNaN(since)) return [400, { error: 'since_required', message: 'since=2026-01-05T09:00:00Z' }];
    const from = Number(q.get('cursor') || 0);
    const all = mailbox(startedAt, now).filter((m) => Date.parse(m.receivedAt) >= since);
    return [200, { data: { messages: all.slice(from, from + SIZE).map(({ body, ...m }) => m), nextCursor: from + SIZE < all.length ? String(from + SIZE) : null } }];
  }
  const one = /^\/api\/v1\/mails\/([\w-]+)$/.exec(path);
  if (one) { const m = mailbox(startedAt, now).find((x) => x.mailId === one[1]); return m ? [200, { mail: m }] : [404, { error: 'mail_not_found' }]; }
  if (path === '/api/v1/events') return [200, { events: schedule(startedAt).filter((e) => (!q.get('from') || day(new Date(e.startAt)) >= q.get('from')) && (!q.get('to') || day(new Date(e.startAt)) <= q.get('to'))) }];
  return null;
}
module.exports = { answerMail };
