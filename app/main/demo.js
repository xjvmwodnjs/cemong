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

async function seed({ store, feeder, config, teamService, ledger, dir }) {
  const teamDir = path.join(dir, 'team');
  fs.mkdirSync(path.join(teamDir, 'issues'), { recursive: true });
  fs.writeFileSync(path.join(teamDir, 'team.json'), JSON.stringify({ name: '연습 팀', schema: 1, customers: ['고객A', '고객B', '고객C'], categories: ['기술문의', '일정', '품질', '요청', '기타'] }));
  config.set({ user: { name: '연습이', nickname: '연습이' }, team: { dir: teamDir, alias: '연습 담당' }, app: { firstRunDone: true }, capabilities: { clipboard: true } });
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
  await require('./ledger/demo').seedLedger({ dir: teamDir, ledger, feeder });
}

/* 진짜 파일을 창에 떨어뜨리고, 파일 고르기 단추에도 넣어 본다.
   화면이 넘긴 파일 목록이 앱 안쪽까지 그대로 닿는지는 이렇게 해야만 알 수 있다. 0.19.0까지는 가짜 목록으로만 시험해서, 파일이 하나도 안 읽히는 것을 놓쳤다. */
async function smokeDrop({ windows, store, wait }) {
  const problems = []; const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cemong-drop-'));
  const at = { '대화창': ['chat', 200, 300], '캐릭터': ['pet', 130, 200], '파일 고르기': ['chat'] };
  for (const [name, [page, x, y]] of Object.entries(at)) {
    const file = path.join(dir, `${name} 연습.txt`); fs.writeFileSync(file, `고객A 알파 과제의 ${name} 점검 메모. 다음 주까지 로그를 정리한다.`);
    const tool = (page === 'pet' ? windows.pet() : windows.get(page)).webContents.debugger; const ask = (method, params) => tool.sendCommand(method, params);
    tool.attach('1.3');
    try {
      const data = { items: [], files: [file], dragOperationsMask: 1 };
      if (x) for (const type of ['dragEnter', 'dragOver', 'drop']) await ask('Input.dispatchDragEvent', { type, x, y, data });
      else { const { root } = await ask('DOM.getDocument'); await ask('DOM.setFileInputFiles', { files: [file], nodeId: (await ask('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })).nodeId }); }
      const read = () => store.feeds.list({ limit: 20, brief: true }).some((f) => f.title.includes(`${name} 연습`));
      for (let i = 0; i < 50 && !read(); i += 1) await wait(100);
      if (!read()) problems.push(`${name}에 넣은 파일을 읽지 못함`);
    } finally { tool.detach(); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  await wait(1200); // 자료가 늘어 화면이 다시 읽는 것까지 끝나야, 끄는 사이에 엉킨 글이 남지 않는다
  return problems;
}

// 화면과 IPC가 실제로 이어져야 실행 점검을 통과한다.
async function smoke({ app, windows, store, agent, teamService, ledger, canShare = true }) {
  const problems = [];
  const shots = process.env.CEMONG_SHOTS;
  const watch = (name, win) => {
    win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(`${name}: ${e.message}`); });
    win.webContents.on('preload-error', (_e, _p, err) => problems.push(`${name} preload: ${err.message}`));
    win.webContents.on('render-process-gone', () => problems.push(`${name}: 화면이 죽음`));
    win.webContents.on('did-fail-load', (_e, _code, error, _url, mainFrame) => { if (mainFrame) problems.push(`${name}: ${error}`); });
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 막 풀어 놓은 파일은 백신이 훑느라 처음 한 번은 느리다. 정해진 시간만 기다리지 않고 될 때까지 본다.
  const until = async (ok) => { for (let i = 0; i < 100 && !(await ok()); i += 1) await wait(150); };
  const loaded = (win) => until(() => win.isDestroyed() || !win.webContents.isLoading());
  const shoot = async (name, win) => { if (shots) await win.webContents.capturePage().then((p) => fs.writeFileSync(path.join(shots, `${name}.png`), p.toPNG())).catch((e) => console.log(`[그림] ${name}: ${e.message}`)); };
  try {
    watch('pet', windows.pet());
    await wait(2500); await loaded(windows.pet());
    await shoot('pet', windows.pet());
    for (const name of ['chat', 'team', 'settings']) watch(name, windows.openPage(name));
    await wait(2500); for (const name of ['chat', 'team', 'settings']) await loaded(windows.get(name));
    const quick = windows.prewarmQuick();
    watch('quick', quick);
    windows.openQuick('menu');
    // 다른 창이 앞으로 나오면 빠른 창은 스스로 숨는다. 늦게 뜬 창이나 PC를 쓰는 사람 때문에 숨었으면 다시 연다.
    const shown = () => !quick.isDestroyed() && quick.isVisible() && !quick.webContents.isLoading();
    let tries = 0;
    await until(async () => { if (shown()) { await wait(500); return shown(); } if (!quick.webContents.isLoading() && (tries += 1) % 8 === 0) windows.openQuick('menu'); return false; });
    if (!quick.isVisible() || quick.webContents.isLoading()) problems.push('빠른 창이 열리지 않음');
    const shape = await quick.webContents.executeJavaScript(`(async () => {
      const [today, care, focus] = await Promise.all([cemong.today.get(), cemong.care.get(), cemong.focus.get()]);
      const t = today.item, c = care.item, f = focus.item;
      const started = await cemong.focus.start({ minutes: 25, label: '연습' });
      const stopped = await cemong.focus.stop();
      return today.ok && typeof t.greeting === 'string' && typeof t.dateLabel === 'string' &&
        ['overdue', 'today', 'upcoming'].every((k) => Array.isArray(t[k])) && Number.isInteger(t.openCount) &&
        t.focus && t.care && care.ok && Number.isInteger(c.stage) && typeof c.stageLabel === 'string' &&
        Number.isInteger(c.points) && (c.nextAt === null || Number.isInteger(c.nextAt)) && Number.isInteger(c.days) &&
        focus.ok && typeof f.active === 'boolean' && Number.isInteger(f.minutes) && typeof f.label === 'string' &&
        'startedAt' in f && 'endsAt' in f && started.ok && started.item.active && started.item.endsAt &&
        stopped.ok && !stopped.item.active;
    })()`);
    if (!shape) problems.push('오늘·키우기·집중 응답 형식이 맞지 않음');
    const instant = await quick.webContents.executeJavaScript(`new Promise((resolve) => {
      const timer = setTimeout(() => { off(); resolve(false); }, 4000);
      const off = cemong.on('chat:event', (e) => {
        if (e.type !== 'final' && e.type !== 'error') return;
        clearTimeout(timer);
        off();
        resolve(e.instant === true && typeof e.content === 'string' && e.content.length > 0);
      });
      cemong.chat.send({ text: '오늘 며칠이야', session: 'main' }).then((r) => {
        if (!r.ok) { clearTimeout(timer); off(); resolve(false); }
      });
    })`);
    if (!instant) problems.push('날짜 질문에 바로 답하지 않음');
    await shoot('quick', quick);
    problems.push(...await require('./ledger/demo').smokeLine({ win: quick, ledger, wait, shoot }));
    await quick.webContents.executeJavaScript('cemong.quick.close()');
    if (quick.isDestroyed() || quick.isVisible()) problems.push('빠른 창을 다시 쓸 수 있게 숨기지 못함');
    const chat = windows.get('chat');
    await chat.webContents.executeJavaScript("cemong.chat.send({ text: '고객B 회신 확인 할 일로 추가해줘', session: 'main' })");
    for (let i = 0; i < 40 && (i < 3 || agent.busy()); i += 1) await wait(250);
    await wait(600);
    if (!store.todos.list({ status: 'open' }).some((t) => t.title.includes('고객B'))) problems.push('대화로 할 일이 추가되지 않음');
    // 승인 카드: 뜨기만 해서는 공유되지 않고, 사람이 버튼을 눌러야 공유되는지 본다.
    const js = (code) => chat.webContents.executeJavaScript(code);
    const count = async () => (await teamService.team().list({})).length;
    await js("cemong.chat.send({ text: '이 이슈 팀에 공유해줘', session: 'main' })");
    await wait(2000); if (canShare) await until(() => js("Boolean(document.querySelector('.approval-card button'))"));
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
    // 설정은 고른 자리 하나만 그린다. 자리를 모두 한 번씩 열어 보고, 비어 있는 것이 없는지 본다.
    const empty = await windows.get('settings').webContents.executeJavaScript(`(async () => {
      const ids = [...document.querySelectorAll('.place-row')].map((b) => b.dataset.place);
      const bad = ids.length < 10 ? ['첫 화면'] : [];
      for (const id of ids.concat('team')) {
        document.getElementById('btnSettingsHome').click();
        document.querySelector('.place-row[data-place="' + id + '"]').click();
        await new Promise((r) => setTimeout(r, 60));
        if (!document.querySelector('.set-card')) bad.push(id);
      }
      return bad;
    })()`);
    if (empty.length) problems.push(`설정에서 비어 있는 묶음: ${empty.join(', ')}`);
    await wait(400);
    await shoot('settings-team', windows.get('settings'));
    problems.push(...await require('./ledger/demo').smokeLedger({ win: windows.get('team'), ledger, wait, shoot }));
    problems.push(...await smokeDrop({ windows, store, wait }));
    await shoot('pet2', windows.pet());
  } catch (e) { problems.push(e.stack); }
  const real = problems.filter((p) => !/example\.com|ERR_BLOCKED|Failed to fetch/.test(p));
  console.log(real.length ? `SMOKE FAIL\n${real.join('\n')}` : 'SMOKE OK');
  process.exitCode = real.length ? 1 : 0;
  app.exit(real.length ? 1 : 0);
}
// --doctor: 창을 띄우지 않고 자가 진단만 돌려 출력·저장한다. 실제 DB는 건드리지 않는다.
async function runDoctor({ app, screen, data, temp, demo, policyPaths, connectionTeamFiles, checkSafeStorage, setRedaction, log }) {
  const { spawn } = require('node:child_process');
  const { createConfig } = require('./config');
  const { createBus } = require('./bus');
  const { createOpenCodeEngine } = require('./opencode/engine');
  const { createComputer } = require('./computer');
  const { createWindowsAdapter } = require('./computer/windowsAdapter');
  const { createOpenDiveAdapter } = require('./computer/openDiveAdapter');
  const { loadConnections } = require('./integrations/schema');
  const { createDiagnose, writeDoctorReport, doctorExitCode } = require('./diagnose');
  let code = 1;
  let out = '';
  try {
    const config = createConfig({ file: path.join(data, 'settings.json'), policyFiles: demo ? [] : policyPaths(), readOnly: true });
    setRedaction(() => config.policy().redactPatterns || []);
    const openCode = demo
      ? { inspect: async () => ({ ok: true, version: '2.0.0-demo', exe: 'demo' }), models: async () => ({ ok: true, items: ['demo/mock'] }) }
      : createOpenCodeEngine({ getConfig: config.get, registry: { specs: () => [] }, gate: {}, store: {}, bus: createBus(), baseCtx: {}, dir: temp });
    const computer = createComputer({ getConfig: config.get, adapters: { windows: createWindowsAdapter({ spawn, screen }), opendive: createOpenDiveAdapter() } });
    // 접속은 하지 않고 연결 파일의 형식만 본다.
    const connections = { list() {
      const l = loadConnections(demo ? [] : connectionTeamFiles(), path.join(data, 'connections.json'));
      return { ok: true, fileOnly: true, errors: l.errors.filter((t) => !l.secretNotices.has(t)), items: [...l.entries.values()].map((e) => ({ id: e.id, enabled: false })) };
    } };
    const diagnose = createDiagnose({
      connections,
      appVersion: app.getVersion(),
      dataDir: data,
      config,
      engine: openCode,
      computer,
      log,
      isEncryptionAvailable: checkSafeStorage
    });
    const result = await diagnose.run();
    const argIdx = process.argv.indexOf('--report-dir');
    const preferredDir = (argIdx >= 0 && process.argv[argIdx + 1])
      || process.env.CEMONG_DOCTOR_DIR
      || (app.isPackaged ? path.dirname(app.getPath('exe')) : process.cwd());
    const saved = writeDoctorReport({ text: result.text, preferredDir, fallbackDir: data });
    // 보고서를 못 저장했으면 실패 항목이 없어도 종료 코드 1로 알린다.
    code = doctorExitCode({ items: result.items, saved });
    const footer = saved.ok
      ? `\n보고서 저장: ${saved.path}`
      : '\n보고서 파일을 저장하지 못했어. 위에 나온 결과를 그대로 복사해 줘.';
    out = `${result.text}${footer}\n`;
  } catch (e) {
    out = `진단을 끝내지 못했어: ${e?.message || e}\n`;
    code = 1;
  }
  // stdout에 보고서가 다 나간 뒤에 종료해야 파이프로 받는 쪽에서 잘리지 않는다.
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* ??? */ }
    app.exit(code);
  };
  try {
    process.stdout.write(out, finish);
  } catch { finish(); }
  // 콜백이 오지 않는 극단적인 경우에도 프로세스가 남지 않게 한다.
  setTimeout(finish, 5000).unref?.();
}

module.exports = { seed, smoke, cleanOld, runDoctor };
