'use strict';
// 팀 보관함(과제 장부) 관리 도구. 공유 폴더면 여기서 바로, 사내 API면 비밀값을 가진 앱을 창 없이 잠깐 켜서 한다.
const path = require('node:path');
const { createConfig } = require('../app/main/config');
const { openStorage } = require('../app/main/ledger/storage');
const { createLedgerAdmin, ADMIN_COMMANDS } = require('../app/main/ledger/admin');
const { runInApp } = require('../work/lib/try');

const ROOT = path.resolve(__dirname, '..');
const LIMIT_MS = 15 * 60000;
const HELP = `팀 보관함 관리 도구
  ledger.cmd status                 얼마나 쌓였고 탈이 없는지
  ledger.cmd check                  저장소가 약속을 지키는지 시험(새 저장소를 붙였을 때)
  ledger.cmd verify                 모든 파일을 처음부터 읽어 깨지거나 빠진 줄 찾기
  ledger.cmd privacy [--yes]        쌓인 글을 지금 개인정보 규칙으로 다시 보기(--yes: 걸린 기록 가리기)
  ledger.cmd export 폴더            전체를 엑셀, CSV, 글, JSONL로 내보내기
  ledger.cmd import 파일.csv [--yes]  쓰던 과제 목록 들여오기(--yes가 없으면 미리보기)
  ledger.cmd keep [--yes]           보존 기간이 지난 내용 지우기(--yes가 없으면 세어 보기만)
  ledger.cmd backup 폴더 [--days=30]  사본 만들기(--days: 그만큼 지난 사본은 지움)
  ledger.cmd restore 사본폴더 [--yes]  없어지거나 잘린 파일 되살리기
  ledger.cmd team [--name=이름] [--keep=개월] [--manager=me]  팀 이름, 보존 기간, 관리자
함께 쓰는 것: --dir=팀폴더 (설정에 적힌 곳 대신)`;

function readArgs(argv) {
  const [name = '', ...rest] = argv;
  if (!name || name === '--help' || name === 'help') return { help: true };
  if (!ADMIN_COMMANDS.includes(name)) throw new Error(`모르는 일이야: ${name}\n\n${HELP}`);
  const args = {};
  const at = {};
  for (const a of rest) {
    const m = /^--(yes|name|keep|manager|days|dir|data)(?:=([\s\S]*))?$/.exec(a);
    if (a.startsWith('--') && !m) throw new Error(`모르는 옵션이야: ${a}\n\n${HELP}`);
    if (!m) { if (args.path) throw new Error('폴더나 파일은 하나만 적어 줘. 빈칸이 든 이름은 "따옴표"로 감싸 줘.'); args.path = path.resolve(a); continue; }
    if (m[1] === 'yes') { args.yes = true; continue; }
    if (m[2] === undefined) throw new Error(`--${m[1]}=값 처럼 적어 줘.`);
    if (['dir', 'data'].includes(m[1])) at[m[1]] = path.resolve(m[2]);
    else if (['keep', 'days'].includes(m[1])) { if (!/^\d{1,4}$/.test(m[2])) throw new Error(`--${m[1]}에는 숫자를 적어 줘.`); args[m[1]] = Number(m[2]); } else args[m[1]] = m[2];
  }
  const { path: file, ...more } = args;
  return { name, args: { ...more, ...(file ? (name === 'import' ? { file } : { dir: file }) : {}) }, dir: at.dir || '', other: Boolean(at.data), dataDir: at.data || path.join(process.env.APPDATA || '', 'CEmong') };
}

async function main(argv, { say = console.log, policyFiles = [path.join(ROOT, 'policy.json')] } = {}) {
  const { help, name, args, dir, dataDir, other } = readArgs(argv);
  if (help) { say(HELP); return 0; }
  const config = createConfig({ file: path.join(dataDir, 'settings.json'), policyFiles, readOnly: true });
  if (config.policy().broken) { say('policy.json에 오류가 있어. landing.cmd --only=files 로 고칠 곳을 먼저 봐 줘.'); return 1; }
  const cfg = config.get();
  // 앱은 늘 이 PC의 진짜 설정으로 켜진다. 다른 설정 폴더를 준 것을 모른 척하면 엉뚱한 곳에 일하게 된다.
  if (!dir && cfg.ledger.store === 'api' && other) { say('저장소가 사내 API면 --data를 쓸 수 없어. 비밀값이 이 PC의 앱 설정에 있어서야. --data를 빼고 다시 해 줘.'); return 1; }
  if (!dir && cfg.ledger.store === 'api') { await runInApp(ROOT, { name: `ledger:${name}`, args }, say, { limitMs: LIMIT_MS }); return process.exitCode || 0; }
  const where = dir || cfg.team.dir;
  if (!where) { say('팀 폴더가 아직 없어. CE몽 설정 → 팀 보관함에서 고르거나 --dir=폴더 를 붙여 줘.'); return 1; }
  const r = await createLedgerAdmin({ storage: openStorage({ kind: 'folder', dir: where }), getConfig: config.get, policy: config.policy }).run(name, args);
  say(r.lines.join('\n'));
  return r.ok ? 0 : 1;
}
module.exports = { readArgs, main };

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
