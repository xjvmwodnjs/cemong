'use strict';
// 새 판을 스스로 받아 갈아입는 일을 앱의 부품(정책, 팀 폴더나 저장 서버, 창, 말풍선)에 잇는다. main.js는 이 함수 하나만 부른다. 안내서는 docs/UPDATE.md
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { folderSource, serverSource } = require('./source');
const { createUpdater, readJson } = require('./service');
const { trustedOf } = require('./envelope');
const { createProof } = require('./proof');
const { PREV_SUFFIX } = require('../install');
const { only } = require('../integrations/ledgerCall');

const FRESH_MS = 4 * 60000; // 켜진 지 얼마 안 됐으면 자리를 비우기를 기다리지 않는다
const AWAY_SEC = 10 * 60; // 이만큼 아무것도 만지지 않으면 자리를 비운 것으로 본다
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// 설치 폴더 옆에 만들어 둔 새 판의 실행 파일로 도우미를 띄운다. 도우미가 준비됐다고 할 때까지 앱은 그대로 켜져 있다
function launchHelper(job) {
  const file = path.join(job.stateDir, 'job.json');
  fs.writeFileSync(file, JSON.stringify(job));
  const script = path.join(job.from, 'resources', 'app', 'app', 'main', 'update', 'helper.js');
  const child = spawn(path.join(job.from, 'CEmong.exe'), [script, file], { cwd: job.from, detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  const said = new Promise((done) => {
    let text = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { text += d; if (/^READY$/m.test(text)) done('ready'); });
    child.once('error', () => done('no'));
    child.once('exit', () => done('no'));
  });
  child.stdin.on('error', () => {}); // 도우미가 먼저 끝났다
  return { said, answer(go) { try { child.stdin.end(go ? 'GO\n' : 'NO\n'); } catch { /* 이미 끝났다 */ } child.unref(); child.stdout.unref?.(); child.stdin.unref?.(); } };
}

/* exe: 이 앱의 실행 파일   packaged: 배포본인가(개발 중에는 하지 않는다)   busy(): 답하는 중, 화면을 만지는 중, 집중 시간처럼 끊으면 안 되는 때
   idle(): 아무것도 만지지 않은 초 */
function createUpdateApp({ dataDir, exe, packaged, version, getConfig, policy, integrations, windows, busy, idle, quiet = () => false, notify, bus, quit, localAppData = process.env.LOCALAPPDATA, launch = launchHelper, now = () => Date.now(), args }) {
  const here = path.dirname(exe);
  const to = path.join(localAppData || here, 'Programs', 'CEmong');
  const installed = packaged && same(here, to);
  const own = { release: installed ? readJson(path.join(here, 'manifest.json'))?.release || 0 : 0, version };
  const born = now();
  const key = () => { const all = installed ? trustedOf(policy().locked?.update) : []; return all.length ? all : ''; }; // 내 설정에 적은 열쇠는 믿지 않는다
  let ticker = null;
  let shown = null; // 방금 갈아입고 알려 줄 것

  function sources() {
    const { team } = getConfig();
    const info = integrations.ledger.info();
    return [...(team.dir ? [folderSource(team.dir)] : []), ...(info ? [serverSource(only(integrations.ledger, info.key), info.key)] : [])];
  }
  const say = (text, actions, ttlMs = 30000) => notify({ event: 'greeting', text, ttlMs, ...(actions ? { actions } : {}) });
  const NOW = [{ id: 'update_now', label: '지금 갈아입어' }];
  function tell(kind, what) {
    const note = String(what?.notes || '').trim();
    if (kind === 'waiting') { if (quiet()) return false; say(`새 버전 ${what.version} 준비해 뒀어! 자리를 비우면 갈아입을게. 지금 해도 돼. 잠깐이면 끝나.`, NOW); return true; }
    if (kind === 'changed') shown = `새 옷으로 갈아입었어! 지금 버전은 ${what.version}.${note ? ` ${note}` : ''}`;
    if (kind === 'back') shown = `새 버전에 문제가 있대서 전에 쓰던 버전으로 돌아왔어(${what.version}). 네 자료는 그대로야.`;
    if (kind === 'failed' && !what.back) shown = `새 버전(${what.version})이 이 PC에서 잘 안 돼서 쓰던 버전 그대로야. 네 자료도 그대로니까 걱정 마. 계속 이러면 팀의 CE몽 담당에게 알려 줘.`;
    if (kind === 'failed' && ticker) greet();
    return true;
  }
  function greet() { if (!shown || quiet()) return; say(shown); shown = null; }

  const updater = createUpdater({ dir: path.join(dataDir, 'update'), dataDir, install: { to, prev: `${to}${PREV_SUFFIX}`, next: `${to}.next` }, own, sources, key, getConfig, now, launch, leave: quit, tell, args,
    onChange: () => bus.emit('data', { kind: 'update' }),
    may: () => !busy() && !windows.showing() && (now() - born < FRESH_MS || idle() >= AWAY_SEC) });
  return {
    own,
    auto: () => updater.status().on,
    status: () => ({ ...updater.status(), installed }),
    check: async () => { await updater.check({ manual: true }); return updater.status(); },
    now: () => updater.change({ force: true }),
    settingsChanged: () => updater.settingsChanged(),
    start() {
      if (!installed) return;
      void updater.settle().finally(() => {
        // 새 판은 도우미가 결과를 적기 전에 켜진다. 그래서 켜진 뒤에도 결과를 본다
        ticker = setInterval(() => { void updater.settle().then(greet).then(updater.tick); }, 60000);
        setTimeout(greet, 8000).unref?.();
        setTimeout(() => void updater.tidy(), 90000).unref?.();
        updater.start();
      });
    },
    close() { clearInterval(ticker); updater.close(); }
  };
}
function registerUpdateIpc(on, updates) {
  on('update:status', () => ({ ok: true, ...updates.status() }));
  on('update:check', async () => ({ ok: true, ...(await updates.check()) }));
  on('update:now', () => updates.now());
}
module.exports = { createUpdateApp, createProof, registerUpdateIpc, launchHelper };
