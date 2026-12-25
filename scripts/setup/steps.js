'use strict';
// 회사에 앉히는 순서. 한 번에 하나만 보여 주려고 순서와 끝났는지 보는 법을 여기에 모은다.
// done: 파일을 보고 아는 것. confirm: 사람이 "setup.cmd ok"로 알려 줘야 아는 것. wait: 회사의 답을 기다려야 해서 미룰 수 있는 것.
const STEPS = [
  { id: 'runtime', title: '실행 파일 넣기', done: (s) => s.electron, wait: true,
    tell: () => ['앱을 돌리는 실행 파일(Electron)이 아직 없어요. 넣는 법: docs\\RUNTIME.txt', '넣어도 되는지 회사에 물어봐야 하면 기다리는 동안 다음 것부터 해요.'] },
  { id: 'practice', title: '연습 회사로 한 바퀴', run: ['practice.cmd'], wait: true,
    tell: (s) => ['이 PC 안의 가짜 회사로 처음부터 끝까지 저절로 해 봐요. 1분쯤 걸리고 누를 것은 없어요.', ...(s.electron ? [] : ['실행 파일이 없어 앱을 켜는 데까지는 못 가요.'])] },
  { id: 'scout', title: '이 PC 둘러보기', done: (s) => s.scouted, run: ['scout.cmd'],
    tell: () => ['회사 메일, 위키, 포털을 브라우저로 한 번씩 연 다음에 하면 더 많이 나와요. 20초쯤 걸려요.'] },
  { id: 'forms', title: '신청서 내기', done: (s) => s.answered, confirm: true, run: (s) => (s.forms ? null : ['align.cmd', 'forms']),
    tell: (s) => (s.forms
      ? ['align\\신청서 폴더의 "0 순서와 답 적는 곳.txt"를 열고, "가장 먼저"라고 적힌 두 장을 내요.', '두 장을 냈으면: setup.cmd ok']
      : ['회사에 물어봐야 하는 것을 신청서로 만들어요. 답은 며칠씩 걸리니 먼저 내는 것이 좋아요.']) },
  { id: 'ai', title: '사내 AI 고르기', done: (s) => Boolean(s.model), wait: true, run: ['setup.cmd', 'ai'],
    tell: (s) => (s.wantedModel ? [`맞춤표에 적은 모델(${s.wantedModel})을 설정 파일로 옮겨요.`] : ['이 PC의 사내 OpenCode에 보이는 모델 가운데 하나를 번호로 골라요. 로그인 정보는 읽지 않아요.', '외부 회사의 모델이 섞여 보일 수 있어요. 회사가 허락한 것만 골라요.']) },
  { id: 'aitest', title: '사내 AI 점검', done: (s) => s.aiOk, wait: true, run: ['landing.cmd', '--ai', '--quick'],
    tell: (s) => ['고른 모델이 대화하고 도구를 부르는지 봐요. AI를 5~8번 부르고 1~3분 걸려요.', ...(s.blocked ? [`지난번에 막힌 곳: ${s.blocked.label} → ${s.blocked.fix || s.blocked.detail}`] : [])] },
  { id: 'open', title: '앱 켜고 첫 부탁', confirm: true, wait: true, run: ['run.cmd'],
    tell: () => ['앱이 켜지면 안내를 따라 "응, 연결해 줘"만 누르면 돼요. 이어서 모델 실력을 저절로 재고 맞춰요(1~2분).', '"내일까지 견적 회신 챙겨 줘"라고 부탁해 보고, 잘 되면: setup.cmd ok'] },
  { id: 'link', title: '회사 시스템 하나 붙이기', done: (s) => s.links > 0, wait: true, run: ['setup.cmd', 'sheet'],
    tell: () => ['메일이나 위키처럼 읽기만 하는 것 하나부터 해요. 맞춤표의 [연결 메일]이나 [연결 위키]에 받은 답을 적어요.', '주소만 알면 scout.cmd (주소)가 칸을 채워 줘요.'] },
  { id: 'team', title: '팀 보관함 자리', done: (s) => s.team, wait: true, run: ['setup.cmd', 'sheet'],
    tell: () => ['맞춤표의 [팀]에 "팀 이름"과 "공유 폴더"를 적어요. 팀원 모두가 고칠 수 있는 폴더여야 해요.'] },
  { id: 'check', title: '전체 점검', done: (s) => s.allOk, run: ['landing.cmd'],
    tell: (s) => ['나눠 주기 전에 처음부터 끝까지 한 번에 봐요. 1~3분 걸려요.', ...(s.blocked ? [`지난번에 막힌 곳: ${s.blocked.label} → ${s.blocked.fix || s.blocked.detail}`] : [])] },
  { id: 'share', title: '두세 명이 먼저 써 보기', confirm: true,
    tell: () => ['docs\\CHECKLIST.md의 "배포 전"을 마치고 docs\\DEPLOY.md의 순서로 나눠 줘요. 나눠 줬으면: setup.cmd ok'] }
];

function statusOf(step, s) {
  if (step.done?.(s) || s.marks.done[step.id]) return 'done';
  return s.marks.later.includes(step.id) ? 'later' : 'todo';
}
// 지금 할 것 하나. 미뤄 둔 것만 남았으면 그 가운데 첫 번째.
function current(s) {
  const left = STEPS.filter((x) => statusOf(x, s) !== 'done');
  return left.find((x) => statusOf(x, s) === 'todo') || left[0] || null;
}
const commandOf = (step, s) => (typeof step.run === 'function' ? step.run(s) : step.run) || null;
module.exports = { STEPS, statusOf, current, commandOf };
