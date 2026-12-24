'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { guessKind, matchProjects, completeProjects, guessDay, parseLine, gist, cleanTitle, markOf } = require('../app/main/ledger/guess');
const track = require('../app/main/ledger/track');

const projects = [
  { id: 'p1', name: '고객A 샘플 평가', aliases: ['A샘플'], customer: '고객A', stage: 'doing' },
  { id: 'p2', name: '고객A 양산 이관', aliases: [], customer: '고객A', stage: 'doing' },
  { id: 'p3', name: '측정 자동화', aliases: [], customer: '', stage: 'doing' }];

test('글의 종류를 짐작한다', () => {
  const cases = { '식각 온도는 25도로 하기로 함': 'decision', '장비 점검으로 일정 지연 우려': 'risk', '측정 결과 기준 안에 들어옴': 'result', '자료 회신 부탁드립니다': 'ask',
    '주간 회의록': 'meeting', '2차 측정 착수': 'progress', '1월 5일까지 출하 예정': 'milestone', '점심 메뉴': 'note' };
  for (const [text, kind] of Object.entries(cases)) assert.equal(guessKind(text), kind, text);
});

test('어느 과제인지 찾는다. 고객 이름만 같으면 확실하지 않다고 본다', () => {
  const top = (t) => { const r = matchProjects(t, projects)[0]; return r ? [r.project.id, r.sure] : null; };
  assert.deepEqual(top('RE: 고객A 샘플평가 일정 문의'), ['p1', true]);
  assert.deepEqual(top('A샘플 2차 결과'), ['p1', true]);
  assert.deepEqual(top('측정자동화 진행 상황'), ['p3', true]);
  assert.equal(top('고객A 방문 일정')[1], false);
  assert.equal(top('오늘 점심'), null);
  assert.deepEqual(completeProjects('양산', projects).map((p) => p.id), ['p2']);
  assert.deepEqual(completeProjects('고객a', projects).map((p) => p.id), ['p1', 'p2']);
});

test('한 줄 기록을 과제, 종류, 내용, 기한으로 나눈다', () => {
  const parse = (t) => { const r = parseLine(t, projects, '2026-12-24'); return r && [r.project?.id || null, r.kind, r.text, r.due]; };
  assert.deepEqual(parse('#고객A샘플평가 2차 측정 끝남, 모두 정상'), ['p1', 'result', '2차 측정 끝남, 모두 정상', null]);
  assert.deepEqual(parse('#고객A 샘플 평가 위험: 장비 점검으로 12/30까지 밀림'), ['p1', 'risk', '장비 점검으로 12/30까지 밀림', '2026-12-30']);
  assert.deepEqual(parse('#측정 결정: 25도로 진행'), ['p3', 'decision', '25도로 진행', null]);
  assert.deepEqual(parse('#고객A 일정 확인'), [null, 'progress', '일정 확인', null], '두 과제가 걸리면 고르게 한다');
  assert.equal(parse('그냥 질문'), null);
});

test('날짜 말을 날짜로 바꾼다', () => {
  const day = (t) => guessDay(t, '2026-12-24'); // 목요일
  const cases = { '내일까지': '2026-12-25', '금요일까지': '2026-12-25', '다음 주 월요일': '2026-12-28', '이번 주 수요일': '2026-12-23', '1월 5일': '2027-01-05', '12/30까지': '2026-12-30', '2027-02-30': null, '비율 3/4 수준': null, '3/4까지': '2027-03-04', '언젠가': null, '버전 1.2': null };
  for (const [text, want] of Object.entries(cases)) assert.equal(day(text), want, text);
});

test('메일에서 알맹이만 남기고, 사람마다 다르게 가려져도 같은 메일은 지문이 같다', () => {
  const mail = '안녕하세요, 고객A입니다.\n\n샘플 평가 일정이 다음 주 수요일로 바뀌었습니다. 측정 조건은 지난번과 같습니다.\n[이름A]님께도 전달 부탁드립니다.\n감사합니다.\n[이름B] 드림\n\n-----Original Message-----\n지난 메일';
  assert.equal(gist(mail), '샘플 평가 일정이 다음 주 수요일로 바뀌었습니다. 측정 조건은 지난번과 같습니다.\n[이름A]님께도 전달 부탁드립니다.');
  assert.equal(cleanTitle('RE: FW: 회신: 샘플 일정'), '샘플 일정');
  const mark = markOf('RE: 샘플 일정', mail);
  assert.match(mark, /^[\da-f]{16}$/);
  assert.equal(mark, markOf('샘플 일정', mail.replace('[이름A]', '[나]').replace('Original Message-----\n지난 메일', 'Original Message-----\n다른 인용')));
  assert.notEqual(mark, markOf('샘플 일정', mail.replace('수요일', '목요일')));
  assert.equal(markOf('짧음', '네 알겠습니다'), '');
});

test('신호등은 이유와 함께 나온다', () => {
  const p = { stage: 'doing', due: null, createdAt: '2026-12-20T00:00:00Z' };
  const tone = (project, info) => track.signalOf(project, info, '2026-12-24');
  assert.equal(tone(p, { lastDay: '2026-12-23' }).tone, 'green');
  assert.deepEqual(tone(p, { lastDay: '2026-12-10' }), { tone: 'yellow', reasons: ['14일째 새 기록 없음'] });
  assert.deepEqual(tone(p, { lastDay: '2026-12-23', open: [{ kind: 'milestone', title: '1차 측정', due: '2026-12-22' }] }), { tone: 'red', reasons: ["'1차 측정' 마일스톤 2일 지남"] });
  assert.equal(tone({ ...p, due: '2026-12-26' }, { lastDay: '2026-12-23' }).reasons[0], '과제 기한 2일 남음');
  assert.equal(tone({ ...p, stage: 'hold', due: '2026-01-01' }, {}).tone, 'gray');
});
