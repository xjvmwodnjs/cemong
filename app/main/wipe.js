'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { clearCurrent } = require('./trace');

// 저장 명세에서 remove로 표시한 자리. 주인이 열린 파일을 닫고 상태를 비운 뒤 남은 파일을 확인한다.
const REMOVALS = {
  'settings.json.bak': ['설정 사본', /^settings\.json\.bak$/],
  'settings.json.broken-*': ['설정 오류 사본', /^settings\.json\.broken-/],
  'settings.json.tmp 및 settings.json.bak.tmp': ['설정 임시 파일', /^settings\.json(?:\.bak)?\.tmp$/],
  'ledger/*.db 및 SQLite 부속 파일': ['과제 장부 사본', /^ledger$/],
  'team-copy/issues.json 및 knowledge.json': ['팀 자료 사본', /^team-copy$/],
  'backups/': ['데이터 백업', /^backups$/],
  'cemong.broken-*.db 및 SQLite 부속 파일': ['손상된 데이터 사본', /^cemong\.broken-.*\.db(?:-wal|-shm)?$/],
  'cemong.db.restore-*.tmp': ['데이터 복구 임시 파일', /^cemong\.db\.restore-.*\.tmp$/],
  'key.bin': ['AI 연결 키', /^key\.bin$/],
  'key.bin.connections 및 .tmp·.broken': ['연결과 동료 기능의 비밀값', /^key\.bin\.connections(?:\.tmp|\.broken)?$/],
  'logs/': ['오류 로그', /^logs$/],
  'web/': ['웹 프로필과 받다 만 파일', /^web$/],
  'logins.bin 및 .tmp': ['기억해 둔 로그인', /^logins\.bin(?:\.tmp)?$/],
  'trace.jsonl': ['실행 흔적', /^trace\.jsonl$/],
  'doctor-report.txt': ['진단 보고서', /^doctor-report\.txt$/]
};

// 답하지 않는 프로그램이나 끊긴 사내망을 끝없이 기다리지 않는다. 늦으면 남은 것으로 알리고 다음 것을 지운다
const LONGEST = 10000;
const within = (work, ms) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error('시간 초과')), ms); })]).finally(() => clearTimeout(timer)); };

async function removeLeftovers(dir, failed) {
  let entries;
  try {
    if (!(await fs.lstat(dir)).isDirectory()) { failed.add('앱 자료 폴더'); return; }
    entries = await fs.readdir(dir);
  } catch (e) {
    if (e.code !== 'ENOENT') failed.add('앱 자료 폴더');
    return;
  }
  await Promise.all(Object.values(REMOVALS).map(async ([label, match]) => {
    for (const name of entries.filter((name) => name !== 'web' && match.test(name))) {
      try { await fs.rm(path.join(dir, name), { recursive: true, force: true, maxRetries: 2 }); }
      catch { failed.add(label); }
    }
  }));
}

function createWipe({ dir, reportDir, entry, agent, gate, folder, papers, store, peers, cozy, vault, learned, ledger, bubble,
  reset, web, secrets, integrations, teamService, knowledge, opened, config, log, bus, longest = LONGEST }) {
  let running;
  async function wipe() {
    const failed = new Set();
    const run = async (label, work) => {
      try { if (await within(Promise.resolve().then(work), longest) === false) failed.add(label); } catch { failed.add(label); }
    };
    await run('진행 중인 일', () => { agent.stop(); gate.clearSession(); folder.close(); });
    await run('열어 둔 문서의 임시 자료', () => papers.wipe());
    entry.forgetName();
    await run('OpenCode 대화 기록', () => agent.forgetAll());
    await run('웹 프로필 또는 기억해 둔 로그인', () => web.wipe());
    await run('앱에 저장한 자료', () => store.wipe());
    await run('동료 기능의 공유 자료', () => peers.wipe());
    await run('앱에 남은 상태', () => { cozy.wipe(); vault.clear(); learned.reset(); bubble.reset(); reset(); });
    await run('과제 장부 사본', () => ledger.wipe());
    await run('연결 정보', () => integrations.wipe());
    await run('연결에 저장한 비밀값', () => secrets.clearAll());
    await run('팀 자료 사본', () => teamService.team.drop());
    await run('팀 지식 사본', () => knowledge.drop());
    await run('데이터 백업과 복구 파일', () => opened.cleanArtifacts());
    await run('설정에 적힌 이름', () => config.clearUserName());
    await run('실행 흔적', clearCurrent);
    await run('오류 로그', () => log.clearAll());
    await removeLeftovers(dir, failed);
    if (reportDir && reportDir !== dir) await run('설치 폴더의 진단 보고서', () => fs.rm(path.join(reportDir, 'doctor-report.txt'), { force: true }));
    bus.emit('data', { kind: 'all' });
    if (failed.size) return { ok: false, error: `다 지우지 못한 것이 있어. ${[...failed].join(', ')}. CE몽을 다시 켜고 한 번 더 지워 줘.` };
    return { ok: true };
  }
  return () => (running ||= wipe().finally(() => { running = null; }));
}

module.exports = { createWipe, removeLeftovers, REMOVALS };
