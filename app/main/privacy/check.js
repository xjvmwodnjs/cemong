'use strict';
// 방어선 자체 점검. 지어낸 개인정보를 실제 저장소와 AI로 나가는 문에 넣어 보고 하나라도 남으면 알린다.
// 설정의 "진단"과 사내 착륙 점검(landing.cmd)이 함께 쓴다. 진짜 자료는 읽지 않고, 임시 폴더에서만 하고 지운다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createVault } = require('./vault');
const { clean } = require('./clean');

const j = (...parts) => parts.join('-');
// [종류, 값, 그 값이 든 글]. 모두 지어낸 것이다. 규칙을 더하면 여기에도 한 줄을 더한다.
const SAMPLES = [
  ['이름', '김도현', '설비팀 김도현 책임이 원인을 확인하기로 함'],
  ['이름', '박서연', '평가 일정은 박서연이 다시 잡음'],
  ['이름', 'Emily Carter', 'Best regards,\nEmily Carter'],
  ['이메일', 'sample.kim@customer.example', '회신은 sample.kim@customer.example 로'],
  ['전화번호', j('010', '1234', '5678'), `연락은 ${j('010', '1234', '5678')} 로`],
  ['주민번호', j('900101', '1234567'), `등록번호 ${j('900101', '1234567')}`],
  ['카드번호', j('4111', '1111', '1111', '1111'), `법인카드 ${j('4111', '1111', '1111', '1111')} 결제`],
  ['계좌번호', j('110', '123', '456789'), `입금 계좌 ${j('110', '123', '456789')}`],
  ['주소', '강남구 테헤란로 123', '서울특별시 강남구 테헤란로 123 으로 발송'],
  ['생년월일', '1990.03.04', '생년월일 1990.03.04'],
  ['사번', '20261234', '사번 20261234'],
  ['여권번호', 'M12345678', '여권번호 M12345678'],
  ['차량번호', '12가 3456', '방문 차량 12가 3456'],
  ['비밀번호', 'demo!pass1', '비밀번호: demo!pass1'],
  ['비밀번호', '0427', 'PIN: 0427'],
  ['건강정보', '땅콩', '알레르기: 땅콩']
];
// 과제·업무 내용은 그대로 남아야 한다.
const WORK = '로트 AB12345.01 식각 후 선폭 32.5nm(기준 30±2), 수율 91.3%. 고객A 요청으로 2026-12-28까지 조건 3안 재평가 예정.';

function probe() {
  // 저장소는 이 폴더를 쓰므로 여기서 늦게 부른다.
  const { openStore } = require('../store/db');
  const { createFeeder } = require('../ingest/feed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-privacy-'));
  const all = `${SAMPLES.map(([, , text]) => text).join('\n')}\n${WORK}`;
  const file = path.join(dir, 'check.db');
  let store;
  try {
    store = openStore(file);
    const fed = createFeeder({ store }).addText({ title: '방어선 점검', text: all });
    const refused = createFeeder({ store }).addText({ title: '12월 급여 명세서', text: '지급 내역' });
    store.todos.add({ title: SAMPLES[0][2], note: all });
    store.chat.append({ session: 'check', role: 'user', content: all });
    store.memories.add({ kind: 'fact', title: '점검', text: all });
    store.kv.set('check', { text: all });
    store.close(); store = null;
    const disk = Buffer.concat(fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f))));
    const sent = createVault().hideText(all);
    const shared = clean(all, { team: true }).text;
    const left = (has) => [...new Set(SAMPLES.filter(([, value]) => has(value)).map(([type]) => type))];
    return {
      count: SAMPLES.length,
      disk: left((v) => disk.includes(Buffer.from(v))), ai: left((v) => sent.includes(v)), team: left((v) => shared.includes(v)),
      work: fed.ok && fed.feed.text.includes(WORK) && sent.includes(WORK), refused: refused.private === true
    };
  } finally {
    try { store?.close(); } catch { /* 이미 닫힘 */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const FIX = 'app/main/privacy와 app/main/store/guard.js를 받은 그대로 되돌리고, 그때까지 CE몽을 쓰지 말아 줘.';
// state: 저장소가 세어 둔 { removed, refused }. 무엇이었는지는 없고 몇 곳이었는지만 있다.
function checkPrivacy(state) {
  const r = probe();
  const leaks = [['저장 파일', r.disk], ['AI로 가는 글', r.ai], ['팀에 올릴 글', r.team]].filter(([, types]) => types.length).map(([where, types]) => `${where}에 ${types.join('·')}`);
  if (leaks.length || !r.refused) return { status: 'fail', detail: `지어낸 개인정보가 남았어: ${leaks.join(', ') || '사적인 자료를 받아들임'}`, fix: FIX };
  if (!r.work) return { status: 'warn', detail: '개인정보는 막지만 업무 내용까지 지워지고 있어.', fix: '최근에 고친 개인정보 규칙이나 팀 정책의 redactPatterns가 너무 넓지 않은지 봐줘.' };
  const removed = Object.values(state?.removed || {}).reduce((a, b) => a + b, 0);
  return { status: 'ok', detail: `지어낸 개인정보 ${r.count}가지를 저장·AI·팀 공유에서 모두 걸러 냄${state ? ` · 지금까지 뺀 곳 ${removed}, 받지 않은 자료 ${state.refused || 0}` : ''}`, fix: '' };
}
module.exports = { checkPrivacy, probe, SAMPLES };
