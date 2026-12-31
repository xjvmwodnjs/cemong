'use strict';
// 개인정보를 찾는 규칙. 놓치면 새고, 잘못 가리면 업무 내용이 망가진다. 양쪽을 함께 본다.
// 업무 글이 잘못 가려지면 그 문장을 fixtures/privacy-work.json에, 놓친 개인정보는 지어낸 값으로 바꿔 fixtures/privacy-people.json에 더한 뒤 규칙을 고친다.
const assert = require('node:assert/strict');
const test = require('node:test');
const { clean, cleanDeep } = require('../app/main/privacy/clean');
const { isPrivate, sender, attendees, cleanEvent, withoutPrivate } = require('../app/main/privacy/intake');
const work = require('./fixtures/privacy-work.json');
const people = require('./fixtures/privacy-people.json');
const mask = (text, options) => clean(text, options).text;

test('지어낸 개인정보 문장 묶음에서 하나도 놓치지 않는다', () => {
  const left = people.flatMap(({ t, p }) => { const out = mask(t); return p.filter((v) => out.includes(v)).map((v) => `${v} ← ${out}`); });
  assert.deepEqual(left, []);
});

test('개인정보가 없는 업무 문장은 한 글자도 바꾸지 않는다', () => {
  const changed = work.filter((t) => mask(t) !== t.normalize('NFC')).map((t) => `${mask(t)} ← ${t}`);
  assert.deepEqual(changed, []);
});

test('사람 이름은 직함, 부르는 말, 나열, 메일 머리글, 영어 표기에서 모두 알아본다', () => {
  for (const [text, want] of [
    ['김도현 책임이 확인', '[이름] 책임이 확인'], ['남궁도윤 선임', '[이름] 선임'], ['민수야, 자료 봤어?', '[이름]야, 자료 봤어?'],
    ['평가는 박서연이 맡음', '평가는 [이름]이 맡음'], ['김 책임이 회신', '[이름] 책임이 회신'], ['하린님이 공유', '[이름]님이 공유'],
    ['김도현, 박서연, 최하준 참석', '[이름A], [이름B], [이름C] 참석'], ['김도현 책임이 봤고 도현님이 회신', '[이름] 책임이 봤고 [이름]님이 회신'],
    ['Best regards,\nEmily Carter', 'Best regards,\n[이름]'], ['Mr. Tanaka confirmed', 'Mr. [이름] confirmed'], ['田中さん', '[이름]さん']
  ]) assert.equal(mask(text), want);
});

test('표의 칸과 대화록의 줄머리는 글의 생김새로 알아본다', () => {
  for (const [text, want] of [
    ['| 성명 | 사번 | 비고 |\n|---|---|---|\n| 구본채 | 20230911 | 주간 |\n| 탁예담 | 20230912 | 야간 |', '| 성명 | 사번 | 비고 |\n|---|---|---|\n| [이름A] | [사번] | 주간 |\n| [이름B] | [사번] | 야간 |'],
    ['사번,성명,내선\n20230911,구본채,4412', '사번,성명,내선\n[사번],[이름],[전화번호]'],
    ['성명\t공정\n구본채\t노광', '성명\t공정\n[이름]\t노광'],
    ['표유섬: 누구한테 문의했어?\n복건일: 조달팀 쪽이요.', '[이름A]: 누구한테 문의했어?\n[이름B]: 조달팀 쪽이요.'],
    ['[구본채] [오전 9:12] 자료 봤어요', '[[이름]] [오전 9:12] 자료 봤어요'],
    ['함지환 말로는 끝났다고 함', '[이름] 말로는 끝났다고 함'], ['이상 없음 (확인: 강루리)', '이상 없음 (확인: [이름])'],
    ['배송: 12 Sample Street, Testville, TV1 2AB', '배송: [주소]']
  ]) assert.equal(mask(text), want);
  // 업무 표와 업무 이름표는 그대로 둔다.
  for (const text of [
    '항목 | 담당 | 기한\n설계 검토 | 구매팀 | 12/30', '이름 | 크기 | 수정일\nreport_v1.xlsx | 23 KB | 2026-12-20', '번호,이름,값\n1,온도,300\n2,유량,45',
    '주소 | 값 | 설명\n0x1000 | 0xFF | 제어 레지스터', '공정명: 식각이에요.\n장비명: 세정기입니다.\n조치자: 현장에서 정합니다.', '이송라인 속도 재조정', '금일 오전 9:00\n전수검사 오전 10:00'
  ]) assert.equal(mask(text), text);
});

test('숫자와 번호는 이름표나 모양으로 알아보고, 이름표는 남긴다', () => {
  const j = (...v) => v.join('-');
  for (const [text, want] of [
    [`계좌번호: ${j('110', '123', '456789')}`, '계좌번호: [계좌번호]'], ['생년월일 1990.03.04', '생년월일 [생년월일]'], ['김도현, 1990-03-04', '[이름], [생년월일]'],
    ['사번 MJ-04512', '사번 [사번]'], ['여권번호 M12345678', '여권번호 [여권번호]'], [`면허 ${j('11', '123456', '78')}`, '면허 [운전면허]'],
    ['경기도 수원시 팔달구 매산로 12', '[주소]'], ['주소: 새봄시 가온구 하늘로 12, 3층', '주소: [주소]'], ['방문 차량 12가 3456', '방문 차량 [차량번호]'], ['내선 1234', '내선 [전화번호]'],
    [`번호 ${j('010', '1234', '5678')}`, '번호 [전화번호]'], ['tel. 031 123 4567', 'tel. [전화번호]']
  ]) assert.equal(mask(text), want);
});

test('전각 글자, 보이지 않는 글자, 풀어 쓴 한글로 비껴갈 수 없다', () => {
  assert.equal(mask('０１０－１２３４－５６７８'), '[전화번호]');
  assert.equal(mask('김\u200b도현 책임'), '[이름] 책임');
  assert.equal(mask('김도현 책임'.normalize('NFD')), '[이름] 책임');
  assert.equal(mask('sample＠customer.example'), '[이메일]');
});

test('글이 아닌 것은 남기지 않는다', () => {
  assert.equal(mask(`앞 data:image/png;base64,${'aB3+'.repeat(50)}`), '앞 (글이 아닌 내용은 뺐음)');
  assert.throws(() => cleanDeep({ file: Buffer.from('x') }), /글이 아닌 자료/);
});

test('내 이름은 [나]로, 내가 정한 호칭은 그대로 둔다. 다시 가려도 달라지지 않는다', () => {
  assert.equal(mask('김도현 책임과 박서연 책임', { me: '김도현' }), '[나] 책임과 [이름] 책임');
  assert.equal(mask('도리님 안녕', { own: ['도리'] }), '도리님 안녕');
  const once = mask('김도현 책임과 박서연 책임이 010-1234-5678로 연락');
  assert.equal(mask(once), once);
});

test('팀 정책의 추가 모양은 팀에 나갈 때, everywhere면 내 PC에서도 가린다', () => {
  const p = { type: '과제코드', pattern: 'PJT-[A-Z0-9]{4,}' };
  assert.equal(mask('PJT-AB12 평가', { patterns: [p] }), 'PJT-AB12 평가');
  assert.equal(mask('PJT-AB12 평가', { patterns: [p], team: true }), '[과제코드] 평가');
  assert.equal(mask('PJT-AB12 평가', { patterns: [{ ...p, everywhere: true }] }), '[과제코드] 평가');
});

test('업무가 아닌 사적인 자료를 알아본다', () => {
  for (const title of ['12월 급여 명세서', '건강검진 결과 안내', '인사평가 면담', '이력서 첨부', '부친상 알림', 'Your payslip']) assert.equal(isPrivate({ title }), true, title);
  for (const title of ['고객A 수율 평가 결과', '로트 이력서', '장비 대출 대장', '공정 상담 결과', '설비 진단 결과', '금형 가족 부품']) assert.equal(isPrivate({ title }), false, title);
  assert.equal(isPrivate({ title: '공유', text: '첨부한 가족관계증명서 확인 바랍니다' }), true);
});

test('보낸 사람은 소속만, 참석자는 부서와 사람 수만 남긴다', () => {
  for (const [from, label] of [['김도현 책임/설비팀 <a@customer.example>', '설비팀'], ['Emily Carter <e@customer.example>', 'customer.example 담당자'],
    ['emily carter <e@customer.example>', 'customer.example 담당자'], ['고객A 담당', '고객A 담당'], ['박서연', '담당자']]) assert.equal(sender(from).label, label);
  assert.deepEqual(sender('김도현 <a@customer.example>', { name: '김도현' }), { label: '나', mine: true });
  assert.equal(attendees('김도현;박서연;설비팀 최하준'), '설비팀 (3명)');
  for (const [title, want] of [['고객A 출장', '고객A 출장'], ['김철수 책임 출장', '[이름] 책임 출장'], ['홍길동 연차', '연차'], ['이민정 재택', '재택']]) assert.equal(cleanEvent({ title }).title, want, title);
  assert.deepEqual(cleanEvent({ title: '치과 예약', place: '하늘치과', people: '', text: '14시' }), { title: '개인 일정', place: '', people: '', text: '' });
});

test('읽어 온 목록에서 사적인 줄만 빼고, 사적인 창은 통째로 주지 않는다', () => {
  assert.deepEqual(withoutPrivate({ items: [{ subject: '급여 명세서' }, { subject: '고객A 회신' }] }), { items: [{ subject: '고객A 회신' }] });
  assert.match(withoutPrivate('<자료 제목="인사평가 결과 - 브라우저" id="창">\n등급\n</자료>'), /읽지 않았다/);
});

test('같은 글자를 길게 되풀이한 글에서도 멈추지 않는다', () => {
  const seeds = ['a', 'Aa ', 'Aa', '김', '김민수, ', '1', '1 ', '12-', 'a.', 'a@', 'a@b.', 'ab:', '담당: ', '\n', ' ', '계좌 12-', 'Dear John ', '((', 'key=', '+82 ', 'a://', '배송지: 가', '서울 강남구 '];
  for (const s of seeds) {
    const text = s.repeat(Math.ceil(100000 / s.length));
    const start = performance.now();
    clean(text, { team: true }); isPrivate({ title: text.slice(0, 2000), text }); sender(text);
    assert.ok(performance.now() - start < 3000, `${JSON.stringify(s)} ${Math.round(performance.now() - start)}ms`);
  }
});

test('개인 열쇠 묶음, 주소 속 비밀번호, 열쇠 칸의 값은 어디서 온 글이든 남지 않는다', () => {
  const body = 'MIIEowIBAAKCAQEAabcdEFGH0123456789';
  const secret = 'abCD1234efGH5678';
  const block = (kind, end = true) => `-----BEGIN ${kind}-----\n${body}\n${body}\n${end ? `-----END ${kind}-----` : '(여기서 잘림)'}`;
  for (const t of [block('RSA PRIVATE KEY'), block('OPENSSH PRIVATE KEY', false), block('PGP PRIVATE KEY BLOCK')]) assert.ok(!mask(t).includes(body), t);
  assert.equal(mask(`앞\n${block('PRIVATE KEY')}\n뒤`), '앞\n[토큰]\n뒤');
  const cut = block('RSA PRIVATE KEY').split('\n').slice(2).join('\n'); assert.equal(mask(`로그 끝.\n${cut}\n뒤`), '로그 끝.\n[토큰]\n뒤', '머리글이 잘려 나간 뒤쪽도 가린다');
  const many = Array.from({ length: 30000 }, (_, i) => `n${i} = postgres://app:pw.${secret}@db1.example.internal/x${i}`).join('\n'); const began = Date.now(); assert.ok(!mask(many).includes(secret)); assert.ok(Date.now() - began < 8000, '주소가 많아도 느려지지 않는다');
  for (const t of [`postgres://app:${secret}@db1.example.internal/main`, `https://bot:${secret}@git.example.internal/a.git`, `AccountKey=${secret};`, `api_key: "${secret}"`, `"secret_key": "${secret}"`, `Authorization: Basic ${secret}==`]) assert.ok(!mask(t).includes(secret), t);
  assert.equal(mask(`postgres://app:${secret}@db1.example.internal/main`), 'postgres://app:[비밀번호]@db1.example.internal/main', '뒤의 서버 이름은 메일이 아니다');
  for (const t of ['https://wiki.example.internal:8080/a@b', 'primary_key: lot_id_2026', 'access_key: process.env.ACCESS_KEY_1', 'secret_key = SECRET_KEY_V2', 'Basic information about ETCH12', 'license key: 담당자에게 문의']) assert.equal(mask(t), t);
});
