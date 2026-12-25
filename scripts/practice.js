'use strict';
// 연습 회사. 진짜 사내 시스템에 붙이기 전에 내 PC 안의 가짜 회사로 처음부터 끝까지 해 본다.
// 앱은 임시 폴더로 따로 띄우므로 쓰던 대화, 할 일, 설정, policy.json, connections.json은 건드리지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startCompany } = require('./practice/servers');
const { look, fillAnswers, apply } = require('./practice/walk');
const { start, tryApp } = require('./practice/try-app');
const { findElectron } = require('./app-drive');

const HELP = `연습 회사: 진짜 회사에 붙이기 전에 내 PC 안의 가짜 회사로 해 봐요
  practice.cmd         저절로 한 바퀴 돌고 결과를 보여 줘요(1분쯤, 누를 것 없음. 창이 잠깐 떴다 닫혀요)
  practice.cmd open    회사를 열어 두고 연습용 앱을 켜 줘요. 비밀값 넣기와 로그인을 직접 해 봐요
쓰던 대화, 할 일, 설정은 건드리지 않아요. 끝나면 연습한 것은 지워져요.`;

const NO_APP = '앱 실행기가 없어 앱에서 하는 단계는 건너뛰었어요. 넣는 법은 docs/RUNTIME.txt에 있어요.';

async function main(argv, { say = console.log, withApp = true, electron = findElectron(), record = null } = {}) {
  const [mode = 'auto', ...rest] = argv;
  if (!['auto', 'open'].includes(mode) || rest.length) { say(HELP); return mode === '--help' ? 0 : 2; }
  const auto = mode === 'auto';
  if (!auto && !electron) { say(NO_APP); return 1; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-practice-'));
  const failed = [];
  let count = 0;
  const step = (title, ok, detail) => { count += 1; if (!ok) failed.push(title); say(`  ${ok ? '됨  ' : '안 됨'} ${title}${detail ? ` · ${detail}` : ''}`); };
  const company = await startCompany({ auto });
  try {
    say('■ 1. 주소만 알고 시작하기');
    await look(root, company, step);
    say('\n■ 2. 담당자에게 물어본 답으로 맞춤표 채우기');
    fillAnswers(root, company, step);
    await apply(root, step);
    if (!auto) { await openForPerson(root, company, say); return 0; }
    if (withApp && !electron) say(`\n${NO_APP}`);
    else if (withApp) { say('\n■ 3. 진짜 앱에서 로그인하고 물어보기'); await tryApp(root, company, step); }
    say(failed.length ? `\n${count}개 가운데 ${failed.length}개가 안 됐어요: ${failed.join(', ')}` : `\n${count}개 모두 됐어요. 진짜 회사에서도 순서는 같아요: scout.cmd → align.cmd → 앱의 설정 → 사내 연결.`);
    if (!failed.length) record?.();
    return failed.length ? 1 : 0;
  } finally {
    await company.close();
    // 앱이 막 닫힌 뒤에는 파일이 잠깐 잡혀 있을 수 있다.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

async function openForPerson(root, company, say) {
  const { llmId, llmSecret, mailKey, wikiKey } = company.secrets;
  say(`
■ 3. 이제 직접 해 봐요. 연습용 앱이 켜져요.
  처음 켜면 나오는 안내의 "AI 연결"과 "회사 시스템"에서 아래 값을 넣어요(나중에 설정 → 사내 연결에서 해도 돼요).
    사내 LLM API   토큰 받을 아이디: ${llmId}
                   토큰 받을 비밀값: ${llmSecret}
    사내 메일      키: ${mailKey}
    사내 위키      키: ${wikiKey}
    사내 이슈 시스템, 포털   "로그인"을 누르면 연습용 로그인 화면이 나와요
  다 되면 대화창에서 "받은 메일 목록 보여줘", "포털 공지 보여줘"처럼 물어봐요.
  연습 회사의 주소: ${Object.values(company.urls).join('  ')}
  만들어진 맞춤표와 설정 파일은 이 폴더에 있어요: ${root}
  연습용 앱을 끝내면(친구를 오른쪽 클릭 → 끝내기) 회사도 닫히고 연습한 것은 지워져요.`);
  const { child } = start(root, { auto: false });
  await once(child, 'exit');
  say('\n연습을 마쳤어요.');
}
module.exports = { main, HELP };

if (require.main === module) main(process.argv.slice(2), { record: () => require('./setup/state').mark(path.resolve(__dirname, '..'), 'practice') }).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 1; });
