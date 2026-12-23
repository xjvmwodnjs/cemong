'use strict';
// 연습 모드 데이터(모두 가상)와, 앱이 실제로 뜨는지 스스로 확인하는 점검(--smoke).
const fs = require('node:fs');
const path = require('node:path');

const day = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// 지난 연습 폴더를 치운다. 쓰는 중인 폴더를 끌 때 지우면 프로그램이 끝나지 않아서, 다음에 켤 때 한다.
function cleanOld(current) {
  const root = path.dirname(current);
  for (const name of fs.readdirSync(root).filter((n) => /^cemong-demo-\d+$/.test(n) && n !== path.basename(current))) {
    try { process.kill(Number(name.slice(12)), 0); } catch (e) {
      if (e.code === 'ESRCH') try { fs.rmSync(path.join(root, name), { recursive: true, force: true }); } catch { /* 다음에 */ }
    }
  }
}

async function seed({ store, feeder, config, teamService, dir }) {
  const teamDir = path.join(dir, 'team');
  fs.mkdirSync(path.join(teamDir, 'issues'), { recursive: true });
  fs.writeFileSync(path.join(teamDir, 'team.json'), JSON.stringify({ name: '연습 팀', schema: 1, customers: ['고객A', '고객B', '고객C'], categories: ['기술문의', '일정', '품질', '요청', '기타'] }));
  config.set({ user: { name: '연습이', nickname: '연습이' }, team: { dir: teamDir }, app: { firstRunDone: true }, capabilities: { clipboard: true } });
  store.todos.add({ title: '고객A 질문에 답장 초안 쓰기', due: new Date(Date.now() + 7200000).toISOString(), note: '', customer: '고객A' });
  store.todos.add({ title: '주간 미팅 자료 정리', due: null, note: '', customer: '' });
  await feeder.addText({ title: '고객A 일정 문의', source: '연습', kind: 'mail', text: '안녕하세요. 샘플 일정이 다음 주에서 바뀌었는지 확인 부탁드립니다. 금요일까지 회신 주시면 감사하겠습니다.' });
  const samples = [
    ['샘플 일정 변경 확인 요청', '고객A', '일정', 'high', 'open', day(0), '일정 담당 부서에 확인 후 회신'],
    ['설계 규칙 해석 문의', '고객B', '기술문의', 'mid', 'waiting', day(3), '담당 부서 답변 대기'],
    ['측정 결과 차이 문의', '고객A', '품질', 'high', 'open', day(-1), ''],
    ['자료 양식 변경 요청', '고객C', '요청', 'low', 'closed', null, '']
  ];
  for (const [title, customer, category, severity, status, due, nextAction] of samples) {
    const p = await teamService.prepare({ title, customer, category, severity, status, due, nextAction, project: '연습 과제', summary: `${title} 건. 연습용 가상 내용이다.` });
    if (p.ok) await teamService.team().share(p.issue); else console.error('[demo]', p.errors);
  }
}

// 창 네 개가 오류 없이 뜨고, 대화와 도구가 실제로 이어지는지 본다. 실패하면 종료 코드 1.
async function smoke({ app, windows, store, agent, teamService, canShare = true }) {
  const problems = [];
  const shots = process.env.CEMONG_SHOTS;
  const watch = (name, win) => {
    win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(`${name}: ${e.message}`); });
    win.webContents.on('preload-error', (_e, _p, err) => problems.push(`${name} preload: ${err.message}`));
    win.webContents.on('render-process-gone', () => problems.push(`${name}: 화면이 죽음`));
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shoot = async (name, win) => { if (shots) fs.writeFileSync(path.join(shots, `${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  try {
    watch('pet', windows.pet());
    await wait(2500);
    await shoot('pet', windows.pet());
    for (const name of ['chat', 'team', 'settings']) watch(name, windows.openPage(name));
    await wait(2500);
    const chat = windows.get('chat');
    await chat.webContents.executeJavaScript("cemong.chat.send({ text: '고객B 회신 확인 할 일로 추가해줘', session: 'main' })");
    for (let i = 0; i < 40 && (i < 3 || agent.busy()); i += 1) await wait(250);
    await wait(600);
    if (!store.todos.list({ status: 'open' }).some((t) => t.title.includes('고객B'))) problems.push('대화로 할 일이 추가되지 않음');
    // 승인 카드: 뜨기만 해서는 공유되지 않고, 사람이 버튼을 눌러야 공유되는지 본다.
    const js = (code) => chat.webContents.executeJavaScript(code);
    const count = async () => (await teamService.team().list({})).length;
    await js("cemong.chat.send({ text: '이 이슈 팀에 공유해줘', session: 'main' })");
    await wait(2000);
    await shoot('approval', chat);
    if ((await count()) !== 4) problems.push('승인 전에 공유됨');
    // 이슈 공유는 CE 묶음의 도구다. 그 도구가 없는 묶음에서는 공유가 일어나지 않는 것까지만 본다.
    if (canShare && !(await js("(() => { const b = [...document.querySelectorAll('.approval-card button')].find((x) => x.textContent.includes('올려')); b?.click(); return Boolean(b); })()"))) problems.push('승인 버튼이 없음');
    for (let i = 0; canShare && i < 20 && ((await count()) !== 5 || agent.busy()); i += 1) await wait(250);
    const shared = (await teamService.team().list({ query: '연습 이슈' }))[0];
    if (!canShare) { if (shared) problems.push('공유 도구가 없는데 공유됨'); }
    else if (!shared) problems.push('승인했는데 공유되지 않음');
    else if (shared.summary.includes('@')) problems.push('이메일이 가려지지 않음');
    const blocked = await chat.webContents.executeJavaScript("fetch('https://example.com').then(() => false, () => true)");
    if (!blocked) problems.push('화면에서 인터넷이 열림');
    const diag = await chat.webContents.executeJavaScript('cemong.app.diagnose()');
    if (!diag?.ok || !Array.isArray(diag.items) || diag.items.length < 10 || typeof diag.text !== 'string') problems.push('자가 진단 응답 형식이 맞지 않음');
    for (const name of ['chat', 'team', 'settings']) await shoot(name, windows.get(name));
    await shoot('pet2', windows.pet());
  } catch (e) { problems.push(e.stack); }
  const real = problems.filter((p) => !/example\.com|ERR_BLOCKED|Failed to fetch/.test(p));
  console.log(real.length ? `SMOKE FAIL\n${real.join('\n')}` : 'SMOKE OK');
  process.exitCode = real.length ? 1 : 0;
  app.exit(real.length ? 1 : 0);
}
module.exports = { seed, smoke, cleanOld };
