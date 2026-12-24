'use strict';
// 팀 공유 폴더에서 여러 사람이 한꺼번에 올려도 자료가 상하지 않는지 본다.
// 진짜 이슈 폴더는 건드리지 않고 시험용 폴더를 만들어 쓰고 지운다.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createTeamStore } = require('../../app/main/team/store');
const { openStorage } = require('../../app/main/ledger/storage');
const { checkStorage } = require('../../app/main/ledger/storage/contract');
const { ok, warn, fail, skip } = require('./checks');

const PEOPLE = 3;
const EACH = 5;
const issue = (n) => ({ title: `착륙 시험 ${n}`, summary: '동시에 올리기 시험입니다.', category: '기타', severity: 'low' });

// 다른 사람 역할. 같은 폴더에 이슈를 올리고, 자기 것을 한 번씩 고친다.
async function writer(dir, who) {
  const store = createTeamStore({ dir, author: { id: `landing-${who}`, name: `시험${who}` } });
  for (let n = 0; n < EACH; n += 1) {
    const id = `landing-${who}-${n}`;
    const shared = await store.share({ ...issue(n), id });
    const edited = shared.ok && await store.update(id, { summary: `고친 내용 ${who}-${n}` });
    if (!edited?.ok) { console.error(shared.error || edited?.error || '저장 실패'); return 1; }
  }
  return 0;
}

const other = (dir, who) => new Promise((resolve) => {
  const child = spawn(process.execPath, [__filename, dir, String(who)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let error = '';
  child.stderr.on('data', (d) => { error += d; });
  child.on('error', (e) => resolve({ code: 1, error: e.message }));
  child.on('close', (code) => resolve({ code, error: error.trim().split('\n')[0] }));
});

async function teamGate({ check, landing }) {
  const { team: { dir }, ledger } = landing.config.get();
  if (ledger.store === 'api') await check('team_ledger', '팀 보관함 저장소', () => skip('사내 API에 두는 설정. 연결을 켠 뒤 CE몽을 끄고 ledger.cmd check로 확인해요'));
  const reach = await check('team_reach', '폴더 열기', async () => {
    if (!dir) return skip('팀 공유 폴더를 아직 정하지 않음');
    const stat = await fsp.stat(dir).catch(() => null);
    return stat?.isDirectory() ? ok('열림') : fail('폴더를 열지 못함', '탐색기에서 같은 주소가 열리는지, 권한이 있는지 확인해요.');
  }, 30000);
  if (!reach || !dir) return;
  const area = path.join(dir, `.cemong-landing-${process.pid}-${Date.now()}`);
  try {
    const writable = await check('team_write', '쓰기와 지우기', async () => {
      try { await fsp.mkdir(area); } catch (e) { return fail(`폴더를 만들지 못함(${e.code})`, '팀원 모두에게 이 폴더의 "수정" 권한이 있어야 해요.'); }
      const file = path.join(area, 'probe.txt');
      const times = []; // 첫 번째는 백신 검사로 느릴 수 있어 가운데 값을 본다
      for (let n = 0; n < 5; n += 1) {
        const started = Date.now();
        await fsp.writeFile(file, 'ok');
        await fsp.rename(file, `${file}.2`);
        await fsp.unlink(`${file}.2`);
        times.push(Date.now() - started);
      }
      const ms = times.sort((a, b) => a - b)[2];
      return ms > 1000 ? warn(`되지만 느림(${ms}ms)`, '팀 보드가 천천히 열려요. 더 가까운 파일 서버를 쓰는 게 좋아요.') : ok(`${ms}ms`);
    }, 30000);
    if (!writable) return;
    await check('team_together', `${PEOPLE}명이 동시에 올리기`, async () => {
      const started = Date.now();
      const done = await Promise.all(Array.from({ length: PEOPLE }, (_, i) => other(area, i + 1)));
      const bad = done.find((r) => r.code !== 0);
      if (bad) return fail(`저장 중 오류: ${String(bad.error).slice(0, 120)}`, '파일 이름 바꾸기나 잠금을 막는 공유인지 저장소 담당자에게 확인해요.');
      const reader = createTeamStore({ dir: area, author: { id: 'landing-reader', name: '읽는 사람' } });
      const list = await reader.list({});
      const status = await reader.status();
      const edited = list.filter((i) => i.summary.startsWith('고친 내용')).length;
      const total = PEOPLE * EACH;
      return list.length === total && edited === total && !status.broken
        ? ok(`이슈 ${total}개 모두 온전함(${Date.now() - started}ms)`)
        : fail(`${total}개 중 ${list.length}개만 보이고 ${status.broken || 0}개가 깨짐`, '이 공유 폴더에서는 팀 기능을 켜지 말고 저장소 담당자에게 확인해요.');
    }, 120000);
    if (ledger.store !== 'api') await check('team_ledger', '팀 보관함 저장소', async () => {
      const started = Date.now();
      const r = await checkStorage(() => openStorage({ kind: 'folder', dir: area }));
      return r.ok ? ok(`약속 ${r.steps}가지 모두 지킴(${Date.now() - started}ms)`) : fail(r.problems.slice(0, 2).join(' / '), '이 공유 폴더가 파일 크기를 바로 알려 주는지, 이름 바꾸기를 막지 않는지 저장소 담당자에게 확인해요.');
    }, 120000);
  } finally {
    await fsp.rm(area, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    await check('team_clean', '시험 흔적 지우기', async () => (await fsp.stat(area).catch(() => null) ? warn('시험 폴더가 남음', `${path.basename(area)} 폴더를 직접 지워요.`) : ok('남은 것 없음')));
  }
}

module.exports = { teamGate };

if (require.main === module) writer(process.argv[2], process.argv[3]).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });
