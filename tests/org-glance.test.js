'use strict';
// 조직 한눈에: 조직장이 보는 셈. 사람별로는 세지 않는다
const test = require('node:test');
const assert = require('node:assert/strict');
const { topOf, count, idsOf } = require('../app/renderer/team/org-glance');

const UNITS = [['t', '팀', ''], ['g1', '1그룹', 't'], ['pa', 'A파트', 'g1'], ['pb', 'B파트', 'g1'], ['g2', '2그룹', 't'], ['pc', 'C파트', 'g2']].map(([id, name, up]) => ({ id, name, up }));
const view = (seats, boss = false) => ({ ok: true, on: true, boss, units: UNITS, seats });
const p = (id, at, tone = 'green', more = {}) => ({ id, name: id, stage: 'doing', due: '', next: null, signal: { tone, reasons: [] }, place: { id: at }, by: '누구', ...more });
const TODAY = '2027-01-04';
const ALL = [p('a', 'pa', 'red', { due: '2027-01-20' }), p('b', 'pa', 'yellow', { next: { due: '2027-01-08' } }), p('c', 'pb'), p('d', 'g1'), p('e', 'pc', 'red', { due: '2027-01-05' }), p('f', 'pa', 'green', { stage: 'done' }), p('g', 'pb', 'gray', { stage: 'hold' }), p('h', '', 'yellow')];

test('내 자리에 맞는 조직을 기준으로 삼고, 담당자에게는 보이지 않는다', () => {
  assert.equal(topOf(view([{ unit: 'pa', role: 'member' }])), '');
  assert.equal(topOf(view([{ unit: 'pa', role: 'lead' }, { unit: 'g1', role: 'lead' }])), 'g1');
  assert.equal(topOf(view([{ unit: 't', role: 'staff' }])), 't');
  assert.equal(topOf(view([], true)), 't');
  for (const none of [null, { ok: true, on: false }, { ok: true, on: true, boss: true, units: [], seats: [] }]) assert.equal(topOf(none), '');
});

test('아래 조직마다 세고, 끝난 것은 빼고, 멈춘 것은 따로 센다', () => {
  const c = count(view([{ unit: 'g1', role: 'lead' }]), ALL, TODAY);
  assert.deepEqual(c.rows.map((r) => [r.name, r.all, r.red, r.yellow, r.soon, r.hold]), [['A파트', 2, 1, 1, 1, 0], ['B파트', 1, 0, 0, 0, 1], ['1그룹 함께', 1, 0, 0, 0, 0]]);
  assert.deepEqual([c.total.all, c.total.hold], [4, 1]);
  assert.deepEqual(c.care.map((x) => x.id), ['a', 'b'], '옆 그룹의 급한 과제는 섞이지 않는다');
});

test('관리자에게는 조직을 안 정한 과제도 보이고, 급한 것은 색과 기한 차례로 앞의 몇 개만', () => {
  const c = count(view([], true), ALL, TODAY);
  assert.deepEqual(c.rows.map((r) => r.name), ['1그룹', '2그룹', '아직 안 정함']);
  assert.deepEqual(c.care.map((x) => x.id), ['e', 'a', 'b', 'h']);
  const many = count(view([], true), Array.from({ length: 9 }, (_, i) => p(`m${i}`, 'pa', 'red')), TODAY);
  assert.deepEqual([many.care.length, many.more], [5, 4]);
  assert.doesNotMatch(JSON.stringify(c.rows), /누구/);
});

test('주간 보고는 고른 조직과 그 아래의 과제만 모은다', () => {
  const v = view([], true);
  assert.deepEqual(idsOf(v, ALL, 'g1'), ['a', 'b', 'c', 'd', 'f', 'g']);
  assert.deepEqual(idsOf(v, ALL, 'pc'), ['e']); assert.deepEqual(idsOf(v, ALL, '-'), ['h']);
  assert.deepEqual(idsOf({ ...v, units: [{ id: 'x', name: 'x', up: 'y' }, { id: 'y', name: 'y', up: 'x' }] }, [p('z', 'x')], 'q'), [], '꼬인 조직도에서도 끝난다');
});
