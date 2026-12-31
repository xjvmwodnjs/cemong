'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkCard } = require('../app/main/features/card');
const { pressValue } = require('../app/main/features/blocks');
const { columnLabel } = require('../app/main/features/columnNames');
const { checkFeature, loadFeatures } = require('../app/main/features/load');
const { readWords } = require('../app/main/site');
const { createWorld, runScenario } = require('../work/lib/scenario');
const { buildSkeleton, comparePromise } = require('../work/lib/skeleton');

const card = (...blocks) => checkCard({ title: '신청', blocks }, ['send']);
const button = { id: 'send', label: '보내기' };
const fields = [{ id: 'item', label: '품목' }, { id: 'urgent', label: '급함', kind: 'yesno', value: false }];

test('0.16.1 카드의 제목, 항목, 단추, 복사가 그대로 정리된다', () => {
  assert.deepEqual(checkCard({ title: ' 먼저 할 일 ', items: ['확인', { text: '준비', sub: '오늘', tone: 'warn', buttons: [{ ...button, value: 7 }] }],
    buttons: [{ label: '물어봐', ask: '뭐가 급해?' }], copy: '확인' }, ['send']), {
    title: '먼저 할 일', text: '', note: '', copy: '확인', blocks: [],
    items: [{ text: '확인', sub: '', tone: '', buttons: [] }, { text: '준비', sub: '오늘', tone: 'warn', buttons: [{ ...button, value: '7' }] }],
    buttons: [{ id: 'ask', label: '물어봐', value: '뭐가 급해?' }]
  });
});

test('내용을 정리하고 빠진 칸을 채운다', () => {
  const [rows, pick, form] = card(
    { type: 'rows', rows: [{ id: 1, due_date: '2027-01-02', tags: ['접수', 2], extra: { a: 1 }, done: false, empty: null }],
      rowButtons: [{ ...button, value: 'id' }] },
    { type: 'pick', options: [{ label: '가' }, { label: '나', value: 2 }], button },
    { type: 'form', fields, button }
  ).blocks;
  assert.deepEqual(rows, { type: 'rows', rows: [{ id: 1, due_date: '2027-01-02', tags: '접수, 2', done: false, empty: null }],
    columns: ['id', 'due_date', 'tags', 'done', 'empty'].map((key, i) => ({ key, label: ['번호', '기한', 'tags', 'done', 'empty'][i] })),
    title: '', group: '', as: '', rowButtons: [{ ...button, value: 'id' }], total: 1 });
  assert.deepEqual(pick, { type: 'pick', ask: '', options: [{ label: '가', sub: '', value: '가' }, { label: '나', sub: '', value: 2 }], many: false, button });
  assert.deepEqual(form.fields[0], { id: 'item', label: '품목', kind: 'text', value: '', options: [], required: false, hint: '' });
  assert.equal(form.fields[1].value, false);
});

test('길이와 개수 상한을 적용하고 전체 줄 수를 남긴다', () => {
  const key = 'k'.repeat(70);
  const line = { [key]: '가'.repeat(310), ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => ['v' + i, i])) };
  const bl = { type: 'rows', rows: Array(230).fill(line), total: 500 };
  const [rows, pick, form, text] = card(bl,
    { type: 'pick', options: Array(13).fill({ label: '가' }), button },
    { type: 'form', fields: Array.from({ length: 10 }, (_, i) => ({ id: 'a' + i, label: '가', hint: '가'.repeat(100) })), button },
    ...Array(6).fill({ type: 'text', text: '가'.repeat(1201) })).blocks;
  assert.equal(card(...Array(7).fill({ type: 'text', text: '가' })).blocks.length, 6);
  assert.deepEqual([rows.rows.length, rows.total, Object.keys(rows.rows[0]).length, rows.rows[0][key.slice(0, 60)].length], [200, 500, 12, 300]);
  assert.deepEqual([pick.options.length, form.fields.length, form.fields[0].hint.length, text.text.length], [12, 8, 80, 1200]);
});

test('모르는 칸과 잘못된 선택·입력·줄 단추에 위치를 알려 준다', () => {
  for (const [block, error] of [
    [{ type: 'chart' }, /blocks\[0\]\.type/],
    [{ type: 'text', text: '글', html: '<b>' }, /모르는 칸.*html/],
    [{ type: 'rows', rows: [[]] }, /rows\[0\].*객체/],
    [{ type: 'rows', rows: [{ id: 1 }, {}], rowButtons: [{ ...button, value: 'id' }] }, /모든 줄/],
    [{ type: 'rows', rows: [], as: 'grid' }, /\.as/],
    [{ type: 'pick', options: [{ label: '가' }], button }, /2개 이상/],
    [{ type: 'pick', options: [{ label: '가' }, { label: '나' }], button: { ...button, id: 'dismiss' } }, /actions 함수/],
    [{ type: 'form', fields: [fields[0], fields[0]], button }, /서로 다른/],
    [{ type: 'form', fields: [{ ...fields[0], kind: 'choice' }], button }, /\.options/]
  ]) assert.throws(() => card(block), error);
});

test('기능 목록은 사내 기능을 표시하고 새 칸에 기본값을 준다', () => {
  const { features } = loadFeatures({ site: path.join(__dirname, 'fixtures/site/features') });
  const world = createWorld(features);
  try {
    const items = world.host.list().items;
    const sample = items.find((f) => f.id === 'find-all');
    assert.ok(sample.menu && sample.asks.length && !sample.site);
    const old = items.find((f) => f.id === 'acme-gate');
    assert.deepEqual([old.asks, old.menu, old.site, typeof old.hasCards], [[], false, true, 'boolean']);
    assert.throws(() => checkFeature({ id: 'empty', menu: true }, 'empty'), /cards나 asks/);
  } finally { world.close(); }
});

test('합격 시험에서 줄 단추, 여럿 고르기, 입력 값과 내용 조각을 검사한다', async () => {
  const feature = {
    id: 'forms', label: '신청', about: '신청을 모아', on: true, needs: [],
    cards: [{ id: 'list', order: 1, build: () => ({ title: '신청', blocks: [
      { type: 'rows', rows: [{ id: 7, title: '복사용지' }], rowButtons: [{ id: 'row', label: '열기', value: 'id' }] },
      { type: 'pick', many: true, options: [{ label: '가', sub: '메모' }, { label: '나' }], button },
      { type: 'form', fields, button: { id: 'form', label: '저장' } }
    ] }) }],
    actions: { row: (_, value) => ({ text: value }), send: (_, value) => ({ text: JSON.stringify(value) }), form: (_, value) => ({ text: JSON.stringify(value) }) }
  };
  const scenario = await runScenario([feature], { name: '신청', do: [
    { card: 'list', expect: { rows: 1, text: ['복사용지', '메모', '품목'] } },
    { press: 'row', row: 0, expect: { text: '7' } },
    { press: 'send', value: ['가', '나'], expect: { text: '["가","나"]' } },
    { press: 'form', value: { item: '봉투', urgent: false }, expect: { text: '{"item":"봉투","urgent":false}' } }
  ] });
  assert.deepEqual(scenario.problems, []);
  assert.deepEqual(pressValue([1, '둘', 0]), ['1', '둘', '0'], '숫자를 골라도 글 목록으로 간다'); assert.equal(pressValue(0), '0');
  assert.equal(pressValue({ count: 2 }), '[object Object]');
  const many = pressValue(Array(14).fill('가'.repeat(2100)));
  assert.deepEqual([many.length, many[0].length], [12, 2000]);
  assert.equal(Object.keys(pressValue(Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['v' + i, true])))).length, 8);
});

test('뼈대와 약속 검사에서 asks, menu, view를 쓸 수 있다', () => {
  const task = { feature: 'forms', title: '신청', make: { about: '신청해', asks: ['신청해 줘'], menu: true,
    tools: [{ name: 'form_list', label: '신청 목록', risk: 'read', view: false, description: '신청을 찾아.', does: '목록을 찾아.' }] } };
  const module = { exports: {} };
  require('node:vm').runInNewContext(buildSkeleton(task), { module });
  assert.match(buildSkeleton(task), /view: false/);
  const feature = { ...module.exports, tools: module.exports.tools.map((tool) => ({ ...tool })) };
  assert.deepEqual(comparePromise(task, feature), []);
  feature.tools[0].view = true;
  assert.match(comparePromise(task, feature)[0], /form_list.view/);
});

test('사내 칸 이름을 먼저 쓰고 예전 words.json도 읽는다', () => {
  const old = readWords(path.join(__dirname, 'fixtures/site/words.json'));
  assert.equal(old.columns.size, 0);
  const newer = readWords(path.join(__dirname, 'fixtures/column-words.json'));
  assert.deepEqual(newer.problems, []);
  assert.equal(columnLabel('TKT_STAT', newer.columns), '상태');
  assert.equal(columnLabel('dueDate', newer.columns), '마감');
});
