'use strict';
/* 새 판을 넣는 도우미. 옆에 만들어 둔 새 판(CEmong.next)의 실행 파일이 Node로 돌린다. 앱은 자기가 잠근 폴더를 스스로 바꿀 수 없기 때문이다.
   차례: 베끼고 확인하기(앱은 그대로 켜져 있음) → "READY" → 앱이 "GO"라고 하고 꺼짐 → 이름을 바꿔 교체 → 새 판을 켜고 잘 켜졌는지 보기 → 아니면 전 판으로.
   도우미가 막히거나 죽으면 앱은 "READY"를 못 받아 그냥 계속 켜져 있다. 그래서 회사 보안 정책이 도우미를 막아도 CE몽이 사라지는 일은 없다. */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { installAtomic, rollbackAtomic, PREV_SUFFIX } = require('../install');
const { PROOF, PENDING, TAKEN } = require('./proof');

const RESULT = 'result.json';
const LEAVE_MS = 5 * 60000; // 앱이 자료를 닫고 꺼질 때까지. 꺼지는 중인 앱을 두고 물러나면 다시 켜 줄 사람이 없으므로 넉넉하게 기다린다
const PROVE_MS = 180000; // 새 판이 잘 켜졌다고 할 때까지. 부팅 직후의 느린 PC까지 본다
const MEND_MS = 5 * 60000;
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// 꺼진 직후에는 백신이나 남은 자식 프로세스가 폴더를 잠깐 잡고 있다. 설치 프로그램보다 넉넉하게 기다린다.
async function patient(from, to, tries = 40) {
  for (let i = 1; ; i += 1) {
    try { return await fsp.rename(from, to); } catch (e) { if (i >= tries || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; await delay(400); }
  }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/* job: { from(새 판을 만들어 둔 폴더), to(설치 폴더), dataDir, stateDir, pid(지금 켜져 있는 앱), release, version }
   io.ask() 앱에게 비켜 달라고 하고 답을 기다린다   io.start(더할 인자) 설치 폴더의 앱을 켠다 */
async function run(job, io) {
  const { to, dataDir, stateDir, release, version } = job;
  const wait = { leave: LEAVE_MS, prove: PROVE_MS, mend: MEND_MS, again: 5000, step: 500, ...io.wait };
  const renameDir = io.rename || patient;
  const proof = path.join(stateDir, PROOF);
  const pending = path.join(stateDir, PENDING);
  let left = false;
  const note = (r) => { const out = { release, version, at: new Date().toISOString(), ...r }; try { fs.writeFileSync(path.join(stateDir, RESULT), JSON.stringify(out)); } catch { /* 적지 못해도 앱은 켜야 한다 */ } return out; };
  const gone = async () => { for (const until = Date.now() + wait.leave; alive(job.pid); await delay(wait.step)) if (Date.now() > until) return false; return true; };

  // 이름을 바꾸다 막혀 설치 폴더가 비었으면, 옆에 둔 쓰던 버전을 제자리에 돌려놓을 때까지 해 본다. 켤 것이 없는 채로 물러나지 않는다.
  async function mend(parked) {
    for (const until = Date.now() + wait.mend; !fs.existsSync(path.join(to, 'CEmong.exe')); await delay(wait.again)) {
      if (await renameDir(`${to}${PREV_SUFFIX}`, to).then(() => true, () => false)) { if (parked) await renameDir(parked, `${to}${PREV_SUFFIX}`).catch(() => {}); return; }
      if (Date.now() > until) return;
    }
  }

  const put = await installAtomic({ from: job.from, to, dataDir, renameDir,
    beforeSwap: async () => {
      if (!(await io.ask())) return '쓰고 있어서 미룸';
      if (!(await gone())) return '앱이 꺼지지 않아 미룸';
      left = true;
      // 새 판이 제자리에 놓이기 전에 적는다. 놓이자마자 사람이 켠 것도 지켜보는 대상이 되게 한다
      fs.rmSync(proof, { force: true });
      try { fs.writeFileSync(pending, JSON.stringify({ release, at: Date.now() })); } catch { /* 없어도 갈아입기는 된다 */ }
      return '';
    } }).catch((e) => ({ ok: false, stage: 'error', error: e.code || e.message }));
  if (put.stage === 'postponed') return { ok: false, stage: put.stage };
  if (!put.ok) {
    const out = note({ ok: false, stage: put.stage, error: String(put.error || '').slice(0, 300) });
    fs.rmSync(pending, { force: true });
    if (left) { await mend(put.parked); io.start(['--update-failed']); } // 껐으니 쓰던 판을 다시 켠다
    return out;
  }

  const child = io.start(['--updated']);
  let ended = null;
  child.once('exit', (code) => { if (code !== TAKEN) ended = { code }; }); // 사람이 먼저 켰으면 그쪽의 표시를 기다린다
  child.once('error', () => { ended = { code: -1 }; });
  let good = false;
  for (const until = Date.now() + wait.prove; !good && !ended && Date.now() < until; await delay(wait.step)) good = read(proof)?.release === release;
  good ||= read(proof)?.release === release || ended?.code === 0; // 0은 사람이 스스로 끈 것이다
  fs.rmSync(pending, { force: true });
  if (good) return note({ ok: true });

  const why = ended ? `코드 ${ended.code}` : '시간 넘김';
  if (!ended) await io.stop(child);
  let back;
  for (let n = 0; n < 3; n += 1) { // 무엇이 폴더를 잡고 있으면 놓을 때까지 몇 번 더 해 본다. 고장 난 판을 다시 켜는 것보다 낫다
    back = await rollbackAtomic({ to, dataDir, renameDir }).catch((e) => ({ ok: false, error: e.code || e.message }));
    if (back.ok || back.stage !== 'swap') break;
    await delay(wait.again);
  }
  if (!back.ok) await mend();
  const out = note({ ok: false, stage: back.ok ? 'start' : 'stuck', error: back.ok ? `새 판이 제대로 켜지지 않음(${why})` : String(back.error || '').slice(0, 300) });
  io.start(['--update-failed']);
  return out;
}

function main(jobFile) {
  process.noAsar = true;
  const job = read(jobFile);
  if (!job) return process.exit(2);
  process.stdout.on('error', () => {}); // 앱이 꺼지면 듣는 쪽이 없어진다
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'CEMONG_RELAUNCHED']) delete env[k];
  const heard = new Promise((done) => {
    process.stdin.setEncoding('utf8').on('data', (d) => done(/^GO\b/.test(d)));
    for (const name of ['end', 'close', 'error']) process.stdin.on(name, () => done(false));
  });
  const io = {
    ask() { process.stdout.write('READY\n'); return heard; },
    start(args) { const child = spawn(path.join(job.to, 'CEmong.exe'), [...(job.args || []), ...args], { cwd: job.to, detached: true, stdio: 'ignore', env }); child.on('error', () => {}); child.unref(); return child; },
    stop: (child) => new Promise((done) => { const t = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); t.once('exit', () => done()); t.once('error', () => { child.kill(); done(); }); })
  };
  return run(job, io).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
}
if (require.main === module) void main(process.argv[2]);
module.exports = { run, RESULT, patient };
