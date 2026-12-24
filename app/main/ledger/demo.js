'use strict';
// 연습 모드의 과제 장부(모두 지어낸 내용). 팀원 둘이 지난 3주 동안 남긴 것처럼 만들어, 처음 켠 사람이 다 채워진 모습을 본다.
const { openCache } = require('./cache');
const { openStorage } = require('./storage');
const { createLedger, dayKey } = require('./service');

const kv = () => { const m = new Map(); return { get: (k, d) => m.get(k) ?? d, set: (k, v) => m.set(k, v) }; };

async function seedLedger({ dir, ledger }) {
  const base = Date.now();
  const at = { value: base };
  const day = (n) => dayKey(new Date(base + n * 86400000));
  const mate = (id, alias) => {
    const cache = openCache(':memory:');
    return createLedger({ cache, getStorage: () => openStorage({ kind: 'folder', dir }), getConfig: () => ({ user: { id, name: '', nickname: '' }, team: { dir, alias } }), kv: kv(), now: () => new Date(at.value), waitMs: 20000 });
  };
  const back = (days, hour = 10) => { const d = new Date(base - days * 86400000); d.setHours(hour, 10, 0, 0); at.value = Math.min(d.getTime(), base - 60000); };
  const a = mate('demo-a', '공정 담당');
  const b = mate('demo-b', '일정 담당');
  const ids = {};
  back(21);
  ids.sample = (await a.addProject({ name: '고객A 신규 샘플', aliases: ['A사 샘플'], customer: '고객A', goal: '1차 샘플을 평가까지 마치고 양산 조건을 정한다.', stage: 'doing', due: day(24), tags: ['샘플'] })).id;
  ids.margin = (await a.addProject({ name: '측정 편차 줄이기', customer: '고객A', goal: '장비 사이 측정 편차를 기준 안으로 맞춘다.', stage: 'doing', due: day(12) })).id;
  ids.rule = (await a.addProject({ name: '고객B 설계 규칙 문의', customer: '고객B', goal: '해석이 갈리는 규칙 세 건에 답을 준다.', stage: 'doing' })).id;
  ids.form = (await a.addProject({ name: '보고 양식 통일', goal: '주간 보고 양식을 하나로 맞춘다.', stage: 'done' })).id;
  await b.sync();
  const put = (who, project, kind, title, text = '', extra = {}) => who.addRecord({ project: ids[project], kind, title, text, ...extra });
  const milestones = {};
  for (const [key, project, title, due] of [['spec', 'sample', '조건 확정', -9], ['ship', 'sample', '1차 샘플 출하', 2], ['eval', 'sample', '고객 평가 결과', 14], ['mp', 'sample', '양산 조건 합의', 24], ['base', 'margin', '기준 장비 정하기', -6], ['fix', 'margin', '보정값 적용', 5], ['done', 'margin', '한 주 확인', 12]]) milestones[key] = (await put(a, project, 'milestone', title, '', { due: day(due) })).id;
  await put(b, 'form', 'result', '새 양식 배포 완료', '세 팀이 같은 양식을 쓰기 시작했다.');
  back(14);
  await put(a, 'sample', 'decision', '1차 샘플은 조건 B로 진행', '조건 A는 편차가 커서 2차에서 다시 본다.');
  await put(b, 'rule', 'ask', '규칙 3번의 여유 폭 해석 확인', '두 문서의 숫자가 다르다. 어느 쪽이 맞는지 확인이 필요하다.', { due: day(-1) });
  back(9, 15);
  await a.setRecord(milestones.spec, { status: 'done' });
  await put(a, 'sample', 'progress', '조건 B로 투입 시작', '24장 가운데 12장을 먼저 투입했다.');
  back(6, 11);
  await a.setRecord(milestones.base, { status: 'done' });
  await put(a, 'margin', 'result', '2호기를 기준으로 정함', '세 번 반복 측정에서 편차가 가장 작았다.');
  back(4, 16);
  await a.setRecord(milestones.ship, { due: day(4) });
  await put(b, 'sample', 'risk', '검사 장비 점검으로 출하가 밀릴 수 있음', '점검이 이틀 잡혀 있어 다른 장비 배정을 요청했다.', { due: day(1) });
  back(2, 14);
  await put(a, 'rule', 'meeting', '규칙 해석 회의', '1번과 2번은 해석이 맞음을 확인했다. 3번은 담당 부서 답을 기다린다.');
  back(1, 17);
  await put(b, 'margin', 'progress', '1호기 보정값 계산 끝', '내일 적용하고 결과를 본다.');
  for (const l of [a, b]) l.close();

  await ledger.sync();
  const mine = ledger.get();
  const first = await mine.addRecord({ project: ids.sample, kind: 'note', title: '고객 요청 양식은 세로형', text: '평가 자료는 세로형 표로 보내야 한다.' });
  mine.follow(ids.sample, true); mine.follow(ids.margin, true);
  return { ids, first: first.id };
}
module.exports = { seedLedger };
