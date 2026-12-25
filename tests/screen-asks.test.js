'use strict';
// 남의 글을 읽은 뒤에는, 사용자의 말이 "그 창에 해 달라"는 부탁일 때만 카드 없이 맡는다. 읽어만 달라는 말이면 보기만 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { button, field, fakeScreen } = require('./helpers/screen');
const { talk } = require('./helpers/screen');
const direct = require('../app/main/computer/direct');

const W = { form: { title: '출장 신청 - Chrome', app: 'chrome' }, excel: { title: '비품 대장.xlsx - Excel', app: 'EXCEL' }, memo: { title: '제목 없음 - 메모장', app: 'Notepad' }, mail: { title: '받은 편지함 - Outlook', app: 'OUTLOOK' }, write: { title: '요청서 쓰기 - Chrome', app: 'chrome' }, list: { title: '신청 목록 - Chrome', app: 'chrome' } };
const YES = {
  write: ['신청 목록 창 표에서 A-102 건을 보고 요청서 쓰기 창에 옮겨 적은 다음 임시 저장까지 해 줘', '메일 보고 요청서 쓰기에 채워 넣어', '표를 읽고 요청서 쓰기 창의 제목과 기한을 채워서 저장해 줘', '요청서 쓰기 화면에 그대로 옮겨 줄 수 있어?', '요청서 쓰기 창 분류를 장비로 해 줘', '요청서 쓰기 창에서 급함 체크하고 임시 저장까지 부탁해'],
  form: ['메일에 온 일정 보고 출장 신청 화면 날짜 칸을 채워 줄 수 있을까', '출장 신청 페이지에서 숙박 체크해 줘', '출장 신청 창 목적지를 부산으로 바꿔 주세요', '출장 신청에 기간 입력하고 임시저장 눌러줘'],
  excel: ['이 내용 엑셀에 정리해 줘', '엑셀에 붙여넣기 해 줘', '엑셀 A열에 적은 뒤 저장해', '메일에서 금액 찾아서 엑셀에 적어놔', '엑셀 표에 한 줄 추가 부탁해', '엑셀에 입력 부탁', '엑셀에 기록해 주세요', '엑셀 시트를 업데이트해 줘', '엑셀에 옮겨 적자', '엑셀에다 써주면 돼', '엑셀에 넣고 나서 알려 줘', '엑셀에 반영해 줘', '편지 내용대로 비품 대장 수량을 고쳐 놔', '위 내용을 엑셀에 표로 만들어 줘', '엑셀 B3을 15로 바꾸고 저장', '그 표를 엑셀에 옮긴 뒤에 합계도 넣어줘', '비품 대장 파일에서 볼펜 줄 지워 줘'],
  memo: ['공지 읽고 핵심만 메모장에 받아 적어 줘', '회의록 요약해서 메모장에 써서 저장해 주세요', '메모장 켜서 오늘 할 일 적어 줄래', '메모장으로 옮겨 줘', '메모장에 이거 복사해 둬'],
  mail: ['아웃룩 창에 답장 초안 작성해 줘']
};
const NO = {
  excel: ['메일 요약해 줘. 참고로 엑셀에도 있어', '엑셀로 정리할 거야 메일 요약해 줘', '엑셀에 적은 것 알려 줘', '엑셀 표가 왜 틀렸는지 알려 줘', '칸에 적어 줘. 엑셀은 보지 말고', '엑셀 보고 요약해 줘', '엑셀에 정리된 내용 설명해 줘', '엑셀은 건드리지 말고 메일만 요약해 줘', '엑셀에 적지 마', '엑셀에는 넣지 말고 여기에만 적어 줘', '엑셀에 있는 표를 보고 여기 채팅에 정리해 줘', '엑셀에 추가된 줄이 몇 개야', '엑셀 저장했어?', '엑셀에 입력하는 방법 알려 줘', '엑셀에 넣어도 될까 고민이야', '엑셀 수정 내역 요약해 줘', '엑셀에서 찾아서 메일 창에 적어 줘', '메일 정리해 줘 엑셀 말고', '엑셀 보고 메모장에 적어 줘', '엑셀은 열지 마', '엑셀에 있는 걸 출장 신청 화면에 적어 줘', '엑셀 수정하지 않고 틀린 곳만 말해 줘', '누가 엑셀을 바꿨어?', '엑셀 쓰고 있으니까 기다려 줘', '엑셀에 적고 있는 중이야', ''],
  form: ['출장 신청 내용이 맞는지 봐 줘', '출장 신청은 내가 할게 메일만 봐 줘'], memo: ['메모장에 뭐 적어 뒀는지 읽어 줘', '메모장 저장 안 해도 돼'], mail: ['아웃룩에서 온 메일 요약해 줘'],
  list: ['신청 목록 창 표에서 A-102 건을 보고 요청서 쓰기 창에 옮겨 적은 다음 임시 저장까지 해 줘']
};
const ok = (s, w) => direct.asks(s, (x) => direct.mentions(x, W[w]));

test('그 창에 해 달라는 말은 말투가 달라도 알아듣는다', () => {
  assert.deepEqual(Object.entries(YES).flatMap(([w, list]) => list.filter((s) => !ok(s, w))), []);
});
test('읽어 달라는 말, 하지 말라는 말, 다른 곳에 하라는 말은 그 창의 허락이 아니다', () => {
  assert.deepEqual(Object.entries(NO).flatMap(([w, list]) => list.filter((s) => ok(s, w))), []);
});
test('창 제목을 이어서 부르거나 "○○ 창"이라고 하면 흔한 낱말이 섞여 있어도 알아본다', () => {
  for (const s of ['신청 목록에서 제일 늦은 게 뭐야?', '신청목록 보여 줘', '신청 창 봐 줘']) assert.ok(direct.mentions(s, W.list), s);
  for (const s of ['목록 보여 줘', '신청 방법 알려 줘', '저장 창 닫아 줘']) assert.ok(!direct.mentions(s, W.list), s);
});

const windows = [{ handle: 1, title: '신청 목록 - Chrome', app: 'chrome' }, { handle: 2, title: '요청서 쓰기 - Chrome', app: 'chrome' }];
test('보기만 하면 되는 말이면 카드 없이 보기만 하고, 적으려 하면 그때 묻는다', async () => {
  const model = fakeScreen({ items: [field('제목'), button('조회')], windows });
  const t = talk(model, { computer: { direct: true }, asked: '신청 목록에서 기한이 제일 늦은 게 뭐야?', tainted: true, answer: 'deny' });
  const start = () => t.call('screen_start', { window: '신청 목록', goal: '보기', plan: ['보기'] });
  const got = await start();
  assert.equal(got.ok, true); assert.match(got.summary, /보기만/); assert.equal(t.cards.length, 0);
  assert.equal((await t.call('screen_do', { steps: [{ do: 'scroll', text: '1' }] })).ok, true);
  for (const step of [{ do: 'type', target: '제목', text: '가' }, { do: 'click', target: '조회' }, { do: 'key', text: 'ctrl+s' }]) assert.match((await t.call('screen_do', { steps: [step] })).summary, /보기만 하기로/);
  assert.equal(model.items[0].value, ''); assert.ok(!model.calls.some((c) => ['set', 'act', 'keys', 'type'].includes(c.op)));
  assert.equal((await start()).denied, true); assert.equal(t.cards.length, 1); // 다시 맡으려면 사람에게 묻는다
  assert.equal((await t.call('screen_start', { window: '요청서 쓰기', goal: '보기', plan: ['보기'] })).denied, true); // 말에 없던 창은 보는 것도 묻는다
  t.tasks.stop();
});
test('말에 창이 둘 나오면 먼저 나온 창을 읽어 싣고, 나머지 이름을 알려 준다', async () => {
  const t = talk(fakeScreen({ items: [field('제목')], windows: [...windows].reverse() }), { computer: { direct: true } });
  const read = (text) => direct.openScreen({ ctx: { ...t.ctx, asked: text }, config: t.getConfig(), computer: { tasks: t.tasks }, text });
  const seen = await read('신청 목록 보고 요청서 쓰기 창에 적어 줘');
  assert.equal(t.tasks.state().handle, '1'); assert.match(seen, /말에 나온 다른 창: "요청서 쓰기 - Chrome"/); t.tasks.stop();
  assert.equal(await read('크롬에 적어 줘'), '', '한 이름에 창이 둘 맞으면 고르지 않는다');
});
