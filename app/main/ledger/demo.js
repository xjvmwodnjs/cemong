'use strict';
// 연습 모드의 과제 장부(모두 지어낸 내용). 팀원 둘이 지난 3주 동안 남긴 것처럼 만들어, 처음 켠 사람이 다 채워진 모습을 본다.
const { openCache } = require('./cache');
const { openStorage } = require('./storage');
const { createLedger, dayKey } = require('./service');

const kv = () => { const m = new Map(); return { get: (k, d) => m.get(k) ?? d, set: (k, v) => m.set(k, v) }; };

async function seedLedger({ dir, ledger, feeder }) {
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
  // 먹인 자료에서 담을 거리가 생기는 모습
  await feeder?.addText({ title: 'RE: 고객A 신규 샘플 평가 조건', source: '연습', kind: 'mail', text: '안녕하세요.\n고객A 신규 샘플의 평가 온도를 85도로 확정했습니다.\n시료는 두 묶음으로 나눠 보내 주시기 바랍니다.\n감사합니다.' });
  await feeder?.addText({ title: '측정 편차 줄이기 메모', source: '연습', kind: 'text', text: '측정 편차 줄이기: 3호기는 온도가 안정될 때까지 30분이 더 걸려서 일정이 늦어질 우려가 있음' });
  return { ids, first: first.id };
}

// 실행 점검(--smoke)의 과제 부분: 사람이 하듯 글을 치고, 가려지는지 보고, 넣고, 담을 거리를 담는다.
async function smokeLedger({ win, ledger, wait, shoot }) {
  const problems = [];
  const js = (code) => win.webContents.executeJavaScript(`(() => { ${code} })()`);
  const click = (selector, text = '') => js(`const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.includes(${JSON.stringify(text)})); b?.click(); return Boolean(b);`);
  const expect = async (what, run) => { for (let i = 0; i < 20; i += 1) { if (await run()) return; await wait(150); } problems.push(`과제: ${what}`); };
  await expect('과제 화면이 열리지 않음', () => js("return Boolean(document.querySelector('.pv-title'))"));
  await js("const t = document.querySelector('.form-text'); t.value = '김민수 책임 말로는 장비 점검이 길어져 12/30까지 늦어질 우려가 있음 (010-1234-5678)'; t.dispatchEvent(new Event('input', { bubbles: true }));");
  await expect('가려진 결과를 미리 보여 주지 않음', () => js("return document.querySelectorAll('.form-preview .mask').length >= 2 && document.querySelector('.kind-chip[data-kind=risk]').getAttribute('aria-pressed') === 'true'"));
  await shoot('team-form', win);
  await click('.rec-form .btn-primary');
  const find = (query) => ledger.get().search({ query }).items;
  await expect('넣은 기록이 저장되지 않음', () => find('점검이 길어져').length === 1);
  const [made] = find('점검이 길어져');
  if (made && (made.kind !== 'risk' || !made.due || /김민수|010-/.test(made.title + made.text))) problems.push('과제: 저장한 기록의 종류, 기한이나 가리기가 맞지 않음');
  await wait(900);
  await shoot('team-saved', win);
  const before = ledger.status().basket;
  if (before < 2) problems.push(`과제: 담을 거리가 ${before}개뿐임`);
  await click('#pj-basket');
  await expect('담을 거리 창이 열리지 않음', () => js("return document.querySelectorAll('.pick').length >= 2"));
  await wait(300);
  await shoot('team-basket', win);
  await click('.sheet-foot .btn-primary', '담기');
  await expect('담을 거리가 담기지 않음', () => ledger.status().basket === 0 && find('85도').length === 1);
  for (const [tab, name, ready] of [['#tab-weekly', 'team-weekly', '.md-body .md-h'], ['#tab-today', 'team-today', '.care'], ['#tab-issues', 'team-issues', '#issues-body tr']]) {
    await click(tab);
    await expect(`${name} 화면이 비어 있음`, () => js(`return Boolean(document.querySelector('${ready}'))`));
    await wait(250);
    await shoot(name, win);
  }
  await click('#tab-projects');
  return problems;
}
// 빠른 창의 "#과제 한 줄": 치고, 미리 보고, 엔터를 두 번 눌러 넣은 뒤 거둔다.
async function smokeLine({ win, ledger, wait, shoot }) {
  const problems = [];
  const js = (code) => win.webContents.executeJavaScript(`(() => { ${code} })()`);
  const until = async (what, run) => { for (let i = 0; i < 25; i += 1) { if (await run()) return; await wait(120); } problems.push(`빠른 창 한 줄: ${what}`); };
  const enter = () => js("document.getElementById('quickForm').requestSubmit();");
  const found = () => ledger.get().search({ query: '빠른 창에서 남긴' }).items.length;
  await js("const i = document.getElementById('quickInput'); i.value = '#고객A 신규 샘플 결정: 빠른 창에서 남긴 한 줄 010-1234-5678'; i.dispatchEvent(new Event('input', { bubbles: true }));");
  await until('미리보기가 나오지 않음', () => js("return Boolean(document.querySelector('#quickLine .ql-mask'))"));
  await enter();
  await wait(200);
  if (found()) problems.push('빠른 창 한 줄: 확인하기 전에 저장됨');
  await shoot('quick-line', win);
  await enter();
  await until('저장되지 않음', () => found() === 1);
  await until('되돌리기가 없음', () => js("const b = [...document.querySelectorAll('#quickLine button')].find((x) => x.textContent === '되돌리기'); b?.click(); return Boolean(b);"));
  await until('취소했는데 남아 있음', () => found() === 0);
  return problems;
}
module.exports = { seedLedger, smokeLedger, smokeLine };
