'use strict';
// 무엇이, 얼마나 와도 알맞은 모양: 모양 규칙(shape), 쌓이는 목록(pile), 내용 조각(blocks), 메뉴(menu)
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMiniDom } = require('./helpers/minidom');
const shape = require('../app/renderer/shared/shape');
const { createPile } = require('../app/renderer/shared/pile');
const blocks = require('../app/renderer/shared/blocks');
const card = require('../app/renderer/shared/card');
const menu = require('../app/renderer/shared/menu');

const now = new Date(2026, 11, 31, 15, 0); // 목요일
const rows = (list, more) => ({ type: 'rows', title: '', rows: list, columns: [], group: '', as: '', rowButtons: [], total: list.length, ...more });
const texts = (node, sel) => node.querySelectorAll(sel).map((n) => n.textContent);

test('줄에 든 것을 보고 모양을 고른다. 칸 이름이 영어든 우리말이든 같다', () => {
  const as = (list, more) => shape.planRows(rows(list, more)).as;
  assert.equal(as([{ 제목: '하나', 상태: '진행' }]), 'facts');
  assert.equal(as([{ 제목: '가', 상태: '완료' }, { 제목: '나', 상태: '지연' }]), 'list');
  assert.equal(as([{ title: 'a', due: '2026-12-31' }, { title: 'b', due: '2027-01-02' }]), 'time');
  assert.equal(as([{ 과제: '알파', 진행률: 80 }, { 과제: '베타', 진행률: 20 }]), 'bars');
  assert.equal(as([{ 과제: '알파', 달성: '80%' }, { 과제: '베타', 달성: '5%' }]), 'bars');
  assert.equal(as([{ 제목: '가', 고객: '고객A', 건수: 3, 상태: '접수' }, { 제목: '나', 고객: '고객B', 건수: 5, 상태: '완료' }]), 'table');
  assert.equal(as([{ 제목: '가', 상태: '완료' }, { 제목: '나', 상태: '지연' }], { as: 'table' }), 'table', '적어 둔 모양이 먼저다');
  assert.equal(as([]), '', '빈 목록에서 무너지지 않는다');
  assert.equal(as([{ a: null }, { a: '' }]), '', '값이 하나도 없어도 무너지지 않는다');
});

test('볼 일 없는 번호 칸은 빼고, 모든 줄이 같은 칸은 한 번만 적는다', () => {
  const plan = shape.planRows(rows([1, 2, 3].map((n) => ({ id: 'u' + n, 이름: '항목 ' + n, 팀: '1팀', 건수: n, 담당: '담당' + n, 메모: '짧은 말 ' + n }))));
  assert.equal(plan.title.key, '이름');
  assert.deepEqual(plan.same.map((c) => c.key), ['팀']);
  assert.ok(!plan.columns.some((c) => c.key === 'id'));
  const only = shape.planRows(rows([{ id: 'a' }, { id: 'b' }]));
  assert.equal(only.title.key, 'id', '번호뿐이면 번호라도 보인다');
  // 표가 들어갈 폭이 아니면 목록으로 바꾼다. 화면이 정해 달라고 한 모양은 그대로 둔다
  const wide = rows([1, 2, 3].map((n) => ({ 이름: '항목 ' + n, 수량: n, 상태: '접수', 담당: '담당자 이름 ' + n, 날짜: '2026-12-3' + n % 2 })), { rowButtons: [{ id: 'x', label: '거두기', value: '이름' }] });
  assert.deepEqual([shape.planRows(wide).as, shape.planRows(wide, 690).as, shape.planRows(wide, 350).as, shape.planRows({ ...wide, as: 'table' }, 350).as], ['table', 'table', 'list', 'table']);
  assert.equal(shape.planRows(rows([{ 건수: 1, 이름: '가' }, { 건수: 2, 이름: '나' }], { columns: [{ key: '건수', label: '건수' }, { key: '이름', label: '이름' }] })).columns[0].key, '건수', '적어 둔 차례는 바꾸지 않는다');
});

test('때에 따라 묶기, 값의 종류, 차례, 엑셀용 글', () => {
  const at = (d) => new Date(2026, 11, d);
  const groups = shape.byTime([30, 31, 32, 34, 35].map(at).concat(null), (d) => d, now, { late: '밀린 것' });
  assert.deepEqual(groups.map((g) => [g.label, g.items.length]), [['밀린 것', 1], ['오늘', 1], ['이번 주', 2], ['그다음', 1], ['날짜 없음', 1]]);
  assert.deepEqual(shape.bySince([31, 30, 26, 1].map(at), (d) => d, now).map((g) => g.id), ['today', 'yesterday', 'week', 'older']);
  assert.equal(shape.kindOf(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '미정']), 'date', '하나쯤 다른 값이 섞여도 날짜 칸이다');
  assert.equal(shape.kindOf(['010-1234', '0012']), 'text', '0으로 시작하는 번호는 수가 아니다');
  assert.equal(shape.kindOf(['1,234', '5']), 'number');
  assert.equal(shape.kindOf([true, false]), 'yesno');
  assert.deepEqual([shape.toneOf('완료'), shape.toneOf('반려'), shape.toneOf('진행'), shape.toneOf('FAILED')], ['good', 'warn', '', 'warn']);
  const col = { key: 'n', kind: 'number' };
  assert.deepEqual(shape.sortRows([{ n: 10 }, { n: '' }, { n: 9 }], col, false).map((r) => r.n), [9, 10, ''], '빈 값은 뒤로');
  assert.deepEqual(shape.sortRows([{ n: 10 }, { n: '' }, { n: 9 }], col, true).map((r) => r.n), [10, 9, ''], '거꾸로 세워도 뒤로');
  assert.equal(shape.toTsv([{ a: '=1+1', b: '둘\n줄' }, { a: '-5', b: '-말' }], [{ key: 'a', label: '가' }, { key: 'b', label: '나' }]), "가\t나\n'=1+1\t둘 줄\n-5\t'-말");
  assert.equal(shape.dateLabel('2027-01-01', now), '내일');
  assert.equal(shape.dateLabel('2026-12-31T16:30:00', now), '오늘 오후 4:30');
  assert.equal(shape.percentOf(0.5, [0.5, 1]), 50); assert.equal(shape.percentOf(50, [50, 1]), 50); assert.equal(shape.percentOf('120%', []), 100);
});

test('목록은 양에 따라 달라진다. 적으면 다 보이고, 많으면 접고, 더 많으면 거르는 칸이 생긴다', () => {
  const { ui } = createMiniDom(); const holder = ui.el('div');
  const pile = createPile({ ui, holder, rowOf: (x) => ui.el('div', { className: 'row', text: x.t }), textOf: (x) => x.t, facetOf: (x) => x.c, groupsOf: (list) => shape.byValue(list, (x) => x.g) });
  const make = (n) => Array.from({ length: n }, (_, i) => ({ t: '일 ' + i, c: '고객' + 'AB'[i % 2], g: i < n / 2 ? '앞' : '뒤' }));
  const count = () => holder.querySelectorAll('.row').length;
  const shown = (cls) => !holder.querySelector(cls).classList.contains('hidden');
  pile.set(make(5)); assert.equal(count(), 5); assert.ok(!shown('.pile-tools'), '몇 개 없을 때는 도구가 자리를 차지하지 않는다');
  pile.set(make(40)); assert.equal(count(), 12); assert.ok(shown('.pile-find') && shown('.pile-chips'));
  holder.querySelectorAll('.pile-more')[0].click(); assert.equal(count(), 26, '그 묶음만 펼친다');
  pile.set(make(40)); assert.equal(count(), 26, '다시 읽어도 펼친 것은 그대로');
  holder.querySelectorAll('.pile-chip')[1].click(); assert.ok(texts(holder, '.pile-chip.is-on')[0].startsWith('고객A'));
  const find = holder.querySelector('.pile-find'); find.value = '일 39'; find.dispatch('input');
  assert.match(holder.textContent, /맞는 것이 없어/);
  assert.equal(pile.reveal((x) => x.t === '일 39'), true); assert.ok(texts(holder, '.row').includes('일 39'), '접히고 걸러진 것도 찾아가면 보인다');
  assert.equal(pile.reveal(() => false), false);
  pile.set([]); assert.match(holder.textContent, /아직 아무것도 없어/);
});

test('조각: 표는 차례를 바꾸고 접고 복사한다. 줄마다 단추는 그 줄의 값을 넘긴다', async () => {
  const { ui } = createMiniDom(); const copied = []; const pressed = [];
  const list = Array.from({ length: 30 }, (_, i) => ({ 제목: '항목 ' + i, 고객: '고객A', 건수: 29 - i, 상태: i % 2 ? '완료' : '지연', 비고: i ? '짧음 ' + i : '아주 긴 글 '.repeat(20) }));
  const node = blocks.render(rows(list, { total: 500, rowButtons: [{ id: 'open', label: '열기', value: '제목' }] }), { ui, now: () => now, copy: async (t) => { copied.push(t); }, press: (b) => pressed.push(b) });
  const trs = () => node.querySelectorAll('tbody tr');
  assert.equal(trs().length, 10); assert.match(node.textContent, /모두 500건 가운데 30건 · 모두 같은 것: 고객 고객A/);
  const sort = node.querySelectorAll('.blk-sort').find((b) => b.textContent.startsWith('건수')); sort.click();
  assert.match(trs()[0].textContent, /^항목 29/); assert.equal(sort.parentNode.getAttribute('aria-sort'), 'ascending');
  node.querySelector('.pile-more').click(); assert.equal(trs().length, 30);
  node.querySelector('.blk-copy').click(); await null; assert.equal(copied[0].split('\n').length, 31);
  trs()[0].querySelector('.fcard-btn').click(); assert.deepEqual(pressed[0], { id: 'open', label: '열기', value: '항목 29' });
  node.querySelectorAll('.blk-open').at(-1).click(); assert.ok(node.querySelector('.blk-table-detail'), '긴 글은 그 줄 아래에 펼친다');
});

test('조각: 하나 고르기는 바로, 여럿 고르기는 모아서, 적는 칸은 확인한 뒤에 넘긴다', () => {
  const { ui } = createMiniDom(); const pressed = []; const opts = { ui, press: (b) => pressed.push(b.value) };
  const options = [{ label: '가', sub: '', value: 1 }, { label: '나', sub: '설명', value: 2 }]; const button = { id: 'go', label: '하기' };
  blocks.render({ type: 'pick', ask: '어느 것?', options, many: false, button }, opts).querySelectorAll('.blk-opt')[1].click();
  const many = blocks.render({ type: 'pick', ask: '', options, many: true, button }, opts); const go = many.querySelector('.is-main');
  go.disabled = false; go.click(); // 아무것도 안 골랐으면 잠금이 풀려 있어도 넘기지 않는다
  for (const t of many.querySelectorAll('.blk-tick')) { t.checked = true; t.dispatch('change'); }
  assert.equal(go.textContent, '하기 (2)'); go.click();
  assert.deepEqual(pressed, [2, [1, 2]]);

  const field = (id, kind, more) => ({ id, label: id, kind, value: '', options: [], required: false, hint: '', ...more });
  const form = blocks.render({ type: 'form', ask: '', button, fields: [field('제목', 'text', { required: true }), field('수', 'number'), field('종류', 'choice', { options: ['점검', '교체'], value: '점검' }), field('급함', 'yesno', { value: true })] }, opts);
  const [title, count] = form.querySelectorAll('.input'); const warn = () => form.querySelector('.is-error').textContent;
  form.dispatch('submit'); assert.match(warn(), /"제목" 칸/);
  title.value = '점검 신청'; count.value = '셋'; form.dispatch('submit'); assert.match(warn(), /숫자/);
  count.value = '1,200'; form.querySelectorAll('.pile-chip')[1].click(); form.dispatch('submit');
  assert.deepEqual(pressed[2], { 제목: '점검 신청', 수: '1,200', 종류: '교체', 급함: true });
  assert.equal(blocks.render({ type: '나중에 생길 것' }, opts), null, '모르는 조각은 건너뛴다');
});

test('기한이 지났어도 끝난 것은 밀린 것으로 보이지 않는다', () => {
  const { ui } = createMiniDom();
  const node = blocks.render(rows([{ 제목: '가', 상태: '완료', 기한: '2026-12-01' }, { 제목: '나', 상태: '진행', 기한: '2026-12-02' }, { 제목: '다', 상태: '접수', 기한: '2027-01-20' }]), { ui, now: () => now });
  assert.deepEqual(texts(node, '.pile-head'), ['지난 것1', '그다음1', '끝난 것1']);
});

test('카드: 예전 모양은 그대로 그리고, blocks가 있으면 이어서 그린다', async () => {
  const { ui } = createMiniDom(); const got = [];
  const old = card.render({ title: '옛 카드', text: '글', items: [{ text: '줄', sub: '', tone: '', buttons: [] }], buttons: [{ id: 'a', label: '하기' }], note: '', copy: '' }, { ui });
  assert.equal(old.querySelectorAll('.blk').length, 0); assert.match(old.textContent, /글.*줄.*하기/);
  const node = card.render({ title: '새 카드', blocks: [{ type: 'text', text: '첫 문단\n\n둘째 문단' }, { type: 'pick', ask: '', options: [{ label: '가', sub: '', value: { 깊은: '값' } }, { label: '나', sub: '', value: 'b' }], many: false, button: { id: 'go', label: '하기' } }] }, { ui, onPress: async (b) => { got.push(b); return { ok: true, card: { title: '결과' } }; } });
  assert.equal(node.querySelectorAll('.fcard-text').length, 2);
  node.querySelector('.blk-opt').click(); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(got[0], { id: 'go', label: '하기', value: { 깊은: '값' } }); assert.match(node.textContent, /결과/);
});

test('답 속의 표를 다시 짠다. 칸 안의 꾸밈은 남는다', () => {
  const { ui } = createMiniDom(); const td = (x) => ui.el('td', null, x);
  const wrap = ui.el('div', { className: 'md-table-wrap' }, ui.el('table', null, ui.el('thead', null, ui.el('tr', null, ui.el('th', null, '제목'), ui.el('th', null, '건수'))),
    ui.el('tbody', null, ...Array.from({ length: 20 }, (_, i) => ui.el('tr', null, td(ui.el('strong', { text: '항목 ' + i })), td(String(i)))))));
  const holder = ui.el('div', null, wrap); blocks.dressTables(holder, { ui, copy: async () => ({}) });
  assert.equal(holder.querySelectorAll('tbody tr').length, 10); assert.equal(holder.querySelectorAll('strong').length, 10);
  const sort = holder.querySelectorAll('.blk-sort')[1]; sort.click(); sort.click(); assert.match(holder.querySelector('tbody tr').textContent, /항목 19/);
  const tiny = ui.el('div', null, ui.el('div', { className: 'md-table-wrap' }, ui.el('table', null, ui.el('tbody', null, ui.el('tr', null, td('하나')))))); blocks.dressTables(tiny, { ui });
  assert.equal(tiny.querySelectorAll('.blk-table').length, 0, '한 줄짜리는 그대로 둔다');
});

test('메뉴: 한 번에 하나만, Esc와 바깥과 고르기로 닫히고 창 밖으로 나가지 않는다', () => {
  const { ui, doc } = createMiniDom(); const log = []; const a = ui.el('button'); const b = ui.el('button');
  const first = menu.show(a, [{ label: '하나', onClick: () => log.push('하나') }, null, { label: '둘', desc: '설명', onClick: () => log.push('둘') }], { ui, doc });
  assert.equal(doc.activeElement.textContent, '하나'); doc.press('ArrowDown'); assert.equal(doc.activeElement.textContent, '둘설명');
  menu.show(b, [{ label: '셋', onClick: () => log.push('셋') }], { ui, doc }); assert.equal(first.isOpen(), false); assert.equal(doc.body.querySelectorAll('.menu').length, 1);
  assert.equal(doc.press('Escape').stopped, true, '창을 닫는 Esc까지 가지 않는다'); assert.equal(doc.activeElement, b); assert.equal(doc.body.childElementCount, 0); assert.equal(menu.isOpen(), false);
  menu.show(b, [{ label: '셋', onClick: () => {} }], { ui, doc }); doc.body.querySelector('.menu-shade').click(); assert.equal(menu.isOpen(), false);
  const field = ui.el('input'); menu.show(b, [{ label: '셋', onClick: () => {} }, field], { ui, doc }); doc.press('Tab'); assert.equal(doc.activeElement, field, 'Tab으로 메뉴 안의 칸에 간다'); doc.press('Tab', { shiftKey: true }); assert.equal(doc.activeElement.textContent, '셋');
  doc.press('Tab'); doc.press('Tab'); assert.equal(menu.isOpen(), false, '끝을 지나면 닫는다'); assert.equal(doc.activeElement, b);
  const view = { width: 420, height: 640 }; const size = { width: 260, height: 200 };
  assert.deepEqual(menu.spot({ left: 10, right: 40, top: 600, bottom: 630 }, size, view, 'left'), { left: 10, top: 394 }, '아래가 좁으면 위로');
  assert.equal(menu.spot({ left: 390, right: 420, top: 0, bottom: 30 }, size, view, 'left').left, 152); assert.equal(menu.spot({ left: 0, right: 30, top: 0, bottom: 30 }, size, view).left, 8);
});

test('기능이 적은 모양에 필요한 칸이 없으면 규칙이 고른 모양으로 그린다', () => {
  for (const as of ['bars', 'time', 'table', 'list', 'facts']) {
    for (const list of [[{ 이름: '가' }, { 이름: '나' }], [{ 이름: '가', 상태: '완료' }, { 이름: '나', 상태: '지연' }]]) {
      const node = blocks.render(rows(list, { as }), { ui: createMiniDom().ui, now: () => now });
      assert.match(node.textContent, /가.*나/s, as);
    }
  }
  const at = shape.planRows(rows([{ 이름: '가', 받은날: '2026-12-30' }, { 이름: '나', 받은날: '2026-12-31' }], { as: 'time' }));
  assert.deepEqual([at.as, at.due?.key], ['time', '받은날'], '기한이라는 이름이 아니어도 날짜 칸으로 묶는다');
});
