'use strict';
// 표 읽기: 줄과 칸으로 묶어 보여 주고, 어느 줄의 단추인지 알고, 엑셀의 칸에 적는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { button, field, fakeScreen, make } = require('./helpers/screen');
const { describe } = require('../app/main/computer/screenText');
const { match } = require('../app/main/computer/pick');
const { plan } = require('../app/main/computer/fill');
const { parse } = require('../app/main/computer/command');
const { refuseWrite } = require('../app/main/computer/guard');

let next = 0;
const at = (row, col, width = 100) => [col * width, row * 30, col * width + width - 4, row * 30 + 26];
const cell = (row, col, text, more = {}) => ({ ...button(text, { type: 'DataItem', rect: at(row, col), ...more }), id: (next += 1), grid: 1, row, col, cell: true });
const within = (row, col, item) => ({ ...item, id: (next += 1), grid: 1, row, col, rect: at(row, col).map((v, i) => v + (i < 2 ? 3 : -3)) });
const screen = (items, more = {}) => ({ title: '경비 목록', site: null, windows: [], items, text: [], cells: [], grids: [{ name: '경비', rows: 0 }], more: false, rect: [0, 0, 800, 600], ...more });

// 웹의 표: 칸마다 줄과 칸 번호가 오고, 칸 안에 단추와 링크가 있다
const web = () => { next = 0; return screen([
  { ...button('번호 제목 상태', { type: 'DataItem', rect: [0, 0, 500, 26] }), id: 90, grid: 1, row: -1, col: -1, cell: true },
  cell(0, 0, '번호'), cell(0, 1, '제목'), cell(0, 2, '상태'),
  ...[['E-201', '회의 다과', '승인 대기'], ['E-202', '택시비', '작성 중']].flatMap(([no, title, state], n) => [
    cell(n + 1, 0, no), cell(n + 1, 1, title), within(n + 1, 1, button(title, { type: 'Hyperlink' })), cell(n + 1, 2, state), cell(n + 1, 3, '상세'), within(n + 1, 3, button('상세'))])]); };
const sheet = (rows) => { next = 0; return screen([...'ABC'].map((c, n) => cell(0, n + 1, c)).concat(rows.flatMap((r, y) => [cell(y + 1, 0, String(y + 1)), ...[0, 1, 2].map((x) => cell(y + 1, x + 1, `${'ABC'[x]}${y + 1}`, { code: `${'ABC'[x]}${y + 1}`, value: String(r[x] ?? ''), writable: true }))])), { grids: [{ name: '눈금', rows: 26 }] }); };

test('표는 줄마다 한 줄로 보여 주고, 칸 안의 단추와 링크에만 번호를 붙인다', () => {
  const lines = describe(web()).split('\n');
  assert.deepEqual(lines.slice(0, 5), ['창: 경비 목록', '표 1 "경비"', '번호 #1 | 제목 | 상태',
    'E-201 #4 | [링크] 회의 다과 #6 | 승인 대기 | [단추] 상세 #9', 'E-202 #10 | [링크] 택시비 #12 | 작성 중 | [단추] 상세 #15']);
  assert.ok(!lines.some((l) => /번호 제목 상태/.test(l)), '줄 전체를 감싼 것은 따로 보이지 않는다');
});

test('줄 번호를 알려 주지 않는 표는 놓인 자리로 줄을 가르고, 값을 읽는다', () => {
  next = 0;
  const loose = (row, col, name, value, type = 'DataItem') => ({ ...cell(row, col, name, { value, type }), row: -1, col: -1 });
  const s = screen([loose(0, 0, '번호', null, 'Header'), loose(0, 1, '제목', null, 'Header'), loose(2, 1, '제목 행 1', '측정실 예약'), loose(1, 0, '번호 행 0', 'A-101'), loose(1, 1, '제목 행 0', '보드 추가'), loose(2, 0, '번호 행 1', 'A-102')], { cells: [{ grid: 1, row: -1, col: -1, text: '행 0', rect: [-60, 30, -4, 56] }] });
  assert.deepEqual(describe(s).split('\n').slice(2, 5), ['번호 | 제목', 'A-101 #4 | 보드 추가', 'A-102 #6 | 측정실 예약']);
});

test('엑셀은 칸 이름과 함께 보여 주고, 오피스의 메뉴는 이름만 한 줄로 줄인다', () => {
  const s = sheet([['품목', '수량'], ['볼펜', 10], [], ['클립', '', '메모']]);
  s.items.push(...Array.from({ length: 30 }, (_, n) => ({ ...button(`메뉴${n}`), id: 500 + n, bar: true })));
  const lines = describe(s).split('\n');
  assert.deepEqual(lines.slice(1, 6), ['표 1 (칸은 B3처럼 이름으로 부른다. 빈 칸도 된다)', 'A | B | C', '1 | 품목 | 수량', '2 | 볼펜 | 10', '4 | 클립 |  | 메모']);
  assert.ok(lines.some((l) => l.startsWith('도구 모음: 메뉴0 #500, 메뉴1 #501')));
  assert.ok(!lines.some((l) => l.startsWith('#500')));
  assert.match(describe(sheet([[], []])), /\(비어 있음\)/);
});

test('표가 바뀌면 바뀐 줄만 다시 보여 준다', () => {
  const before = sheet([['품목', '수량'], ['볼펜', 10], ['노트', 4]]); const after = sheet([['품목', '수량'], ['볼펜', 10], ['노트', 15]]);
  const text = describe(after, before);
  assert.match(text, /3 \| 노트 \| 15/); assert.doesNotMatch(text, /볼펜/); assert.match(text, /A \| B/);
  assert.equal(describe(before, before), '화면은 아까와 같음');
});

test('"E-202 상세"처럼 줄과 함께 부르면 그 줄의 단추를 고르고, 이름만으로 여럿이면 어느 줄인지 알려 준다', async () => {
  const s = web();
  for (const said of ['E-202 상세', 'E-202 줄의 상세 단추', 'E-202의 상세 버튼', '택시비 상세']) assert.deepEqual(match(s, said).map((i) => i.id), [15], said);
  assert.deepEqual(match(s, '상세').map((i) => i.id), [9, 15]); assert.deepEqual(match(s, 'E-209 상세'), []);
  assert.deepEqual(match(s, '택시비').map((i) => i.type), ['Hyperlink'], '칸과 그 안의 링크가 같은 이름이면 링크');
  const model = fakeScreen({ items: s.items, on: { 상세: (m) => { m.text = ['열렸어']; } } });
  const look = model.helper; model.helper = () => { const h = look(); return { ...h, ask: async (m) => { const r = await h.ask(m); return m.op === 'look' ? { ...r, grids: s.grids, cells: [] } : r; } }; };
  const all = make(model); await all.tasks.begin(await all.tasks.prepare());
  assert.match((await all.tasks.run([{ do: 'click', target: '상세' }])).problem, /#9 상세\("E-201" 줄\), #15 상세\("E-202" 줄\)/);
  const r = await all.tasks.run([{ do: 'click', target: 'E-202 상세' }]);
  assert.match(r.lines[0], /"E-202 줄의 상세" 누르기/); assert.deepEqual(model.calls.filter((c) => c.op === 'act').map((c) => c.id), [15]); all.tasks.stop();
});

test('입력칸 이름이 표의 열 이름과 같으면 입력칸에 적는다', () => {
  const s = web(); s.items.push({ ...field('제목'), id: 70 });
  assert.deepEqual(match(s, '제목', new Set(['Edit'])).map((i) => i.id), [70]); assert.deepEqual(match(s, '제목').map((i) => i.id), [70]);
});

test('여러 칸 채우기는 빈 칸에만 하고, 하나라도 차 있으면 아무것도 적지 않는다', () => {
  const s = sheet([['품목', '수량'], ['볼펜', 10], [], []]);
  assert.deepEqual(plan(s, 'a3', '노트\t4\n클립\t\t메모').cells.map((c) => [c.item.name, c.text]), [['A3', '노트'], ['B3', '4'], ['A4', '클립'], ['C4', '메모']]);
  assert.match(plan(s, 'A2', '자\t3\t새 것').problem, /A2\("볼펜"\), B2\("10"\)/);
  const part = plan(s, 'A3', '가\n나\n다\n라'); assert.deepEqual([part.cells.length, part.next, part.left], [2, 'A5', 2]);
  assert.match(plan(s, 'A9', '가').problem, /A9 칸이 없어/); assert.match(plan(s, '품목', '가').problem, /칸의 이름/);
  assert.equal(plan(s, 'A3', '=WEBSERVICE("http://a.example/")').refused, true);
  assert.equal(plan(s, 'A3', '').cells.length, 0);
});

test('표의 칸은 적을 수 있는 것만 적고, 안 되면 키보드로 지우고 치는 길로 가지 않는다', async () => {
  assert.equal(refuseWrite({ type: 'DataItem', name: 'B3', writable: true }, '1'), ''); assert.notEqual(refuseWrite({ type: 'DataItem', name: 'B3', writable: false }, '1'), '');
  const model = fakeScreen({ items: [button('B3', { type: 'DataItem', value: '4', writable: true, cell: true })] });
  const all = make(model); await all.tasks.begin(await all.tasks.prepare());
  assert.match((await all.tasks.run([{ do: 'type', target: 'B3', text: '15' }])).lines[0], /"B3"에 2자 적기\(전에는 "4"\)/);
  model.quiet = false; // 잠긴 시트
  assert.match((await all.tasks.run([{ do: 'type', target: 'B3', text: '20' }])).problem, /대신 적을 수 없어/);
  assert.ok(!model.calls.some((c) => c.op === 'type' || c.op === 'keys')); all.tasks.stop();
  const big = make(fakeScreen({ items: [button('C1', { type: 'DataItem', value: '', writable: true, cell: true, mask: () => '1,200' })] })); await big.tasks.begin(await big.tasks.prepare());
  assert.match((await big.tasks.run([{ do: 'type', target: 'C1', text: '1200' }])).lines[0], /확인함/, '1,200으로 보여 줘도 같은 값이다'); big.tasks.stop();
});

test('엑셀 칸을 말한 것은 AI 없이 알아듣고, 계산해 달라는 말은 넘긴다', () => {
  assert.deepEqual(parse('엑셀 B3에 15 적어 줘').map((s) => [s.window, s.target, s.text]), [['엑셀', 'B3', '15']]);
  assert.deepEqual(parse("b3에 1,200 적고 C3을 '완료'로 바꿔 줘").map((s) => [s.target, s.text]), [['B3', '1,200'], ['C3', '완료']]);
  for (const s of ['엑셀 B3에 합계 적어 줘', '엑셀 B열에 15 적어 줘', '고객A에 15 적어 줘']) assert.equal(parse(s), null, s);
});

test('나란히 놓인 글은 한 줄로 묶는다', () => {
  const s = screen([], { grids: [], text: ['항목', '수량', '볼펜', '10'], spots: [at(0, 0), at(0, 1), at(1, 0), at(1, 1)] });
  assert.match(describe(s), /항목 \| 수량\n볼펜 \| 10/);
});
