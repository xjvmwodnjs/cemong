'use strict';
// 배포본과 개발 키트 만들기. Node가 없으면 build.cmd로 실행한다(Electron이 Node 역할을 한다).
//   package.js        → dist/CEmong/        팀원에게 나눠줄 폴더 (설정은 policy.json)
//   package.js --kit  → dist/CEmong_DevKit/ 사내 개발자에게 전달할 폴더 (소스 + 실행기)
//   package.js --kit --slim → dist/CEmong_DevKit_Slim/ 실행 파일 반입이 막혔을 때 먼저 들여올 폴더 (실행기 없음)
//   package.js --core  → dist/CEmong_Core/  이미 들여온 키트의 틀만 바꿀 꾸러미. --since=(전 판의 kit-manifest.json)이면 바뀐 파일만 (docs/SITE.md)
process.noAsar = true;
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const LOCALES = new Set(['ko.pak', 'en-US.pak']);
// 정책·연결 파일처럼 팀이 배포 후 직접 고치는 파일은 무결성 검사에서 제외한다.
const MANIFEST_EXCLUDES = Object.freeze(new Set([
  'manifest.json',
  'policy.json',
  'connections.json',
  'doctor-report.txt'
]));
const { coreTable, isCore, isSite, fingerprint, STATE } = require('./core/owner');
const KIT_MANIFEST = 'kit-manifest.json'; // landing.cmd가 받은 파일이 온전한지 볼 때 쓴다

const keepRuntime = (src) => !(path.basename(path.dirname(src)) === 'locales' && !LOCALES.has(path.basename(src)));
const copy = (from, to, filter) => fs.cpSync(from, to, { recursive: true, filter });
const crlf = (file, lines) => fs.writeFileSync(file, `${lines.join('\r\n')}\r\n`, 'ascii'); // cmd 파일은 영문만: 코드페이지 문제 방지

// 저장소 코드에서 현재 DB 스키마 버전을 읽어 manifest에 함께 기록한다.
function readDbSchemaVersion(root) {
  try {
    const text = fs.readFileSync(path.join(root, 'app', 'main', 'store', 'open.js'), 'utf8');
    const match = text.match(/CURRENT_SCHEMA_VERSION\s*=\s*(\d+)/);
    if (match) return Number(match[1]);
  } catch { /* 기본값 사용 */ }
  return 2;
}

// 폴더 안의 모든 파일(제외 목록 제외)을 정렬된 상대 경로로 수집한다.
function collectFiles(dir, prefix = '', out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, rel, out);
    else if (entry.isFile() && !MANIFEST_EXCLUDES.has(rel)) out.push({ rel, full });
  }
  return out;
}

// 배포본 폴더 전체의 파일별 크기와 SHA-256을 계산해 manifest 객체를 만든다.
function buildManifest(dir, { name = 'CEmong', version, release, dbSchemaVersion = 2, now = () => new Date() } = {}) {
  const files = {};
  for (const { rel, full } of collectFiles(dir)) {
    const buf = fs.readFileSync(full);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    files[rel] = { size: buf.length, sha256 };
  }
  return {
    schema: 1,
    name,
    version,
    ...(release ? { release } : {}), // 새 판끼리 견주는 번호. release.cmd로 만든 것에만 있다
    dbSchemaVersion,
    createdAt: now().toISOString(),
    excluded: [...MANIFEST_EXCLUDES],
    files
  };
}

// CEMONG_SIGN_CMD 환경 변수가 있으면 CEmong.exe에 서명 명령을 실행한다.
// 실패하면 즉시 예외를 던져 서명 없는 배포본이 만들어지지 않게 막는다.
// keep: 서명한 실행 파일을 두었다가 다시 쓰는 폴더. 서명에는 시각이 들어가 매번 달라지므로, 안 그러면 새 판마다 모두가 실행 파일(약 150MB)을 다시 받는다.
function signExecutable(exePath, { signCmd = process.env.CEMONG_SIGN_CMD, run = spawnSync, keep = '' } = {}) {
  const raw = String(signCmd || '').trim();
  if (!raw) return { signed: false, skipped: true };
  const kept = keep && path.join(keep, `${crypto.createHash('sha256').update(raw).update(fs.readFileSync(exePath)).digest('hex')}.exe`);
  if (kept && fs.existsSync(kept)) { fs.copyFileSync(kept, exePath); return { signed: true, skipped: false, kept: true }; }
  const quoted = `"${exePath}"`;
  const command = raw.includes('{file}')
    ? raw.replaceAll('{file}', quoted)
    : `${raw} ${quoted}`;
  const res = run(command, {
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, CEMONG_SIGN_FILE: exePath }
  });
  if (res.error) {
    throw new Error(`서명 명령을 실행하지 못했어: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`서명 명령이 실패했어(종료 코드 ${res.status}). 배포본 생성을 멈췄어.`);
  }
  if (kept) { fs.rmSync(keep, { recursive: true, force: true }); fs.mkdirSync(keep, { recursive: true }); fs.copyFileSync(exePath, kept); }
  return { signed: true, skipped: false, command };
}

function findRuntime(root) {
  return [path.join(root, 'runtime'), path.join(root, 'node_modules/electron/dist')]
    .find((p) => fs.existsSync(path.join(p, 'electron.exe')));
}

function buildApp({
  root = path.join(__dirname, '..'),
  runtime = findRuntime(root),
  outDir,
  release,
  keepSigned = '',
  signCmd = process.env.CEMONG_SIGN_CMD,
  runSign = spawnSync,
  now = () => new Date()
} = {}) {
  if (!runtime) throw new Error('실행기를 찾을 수 없어: runtime/electron.exe');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const out = outDir || path.join(root, 'dist', 'CEmong');
  const distDir = path.dirname(out);
  fs.rmSync(out, { recursive: true, force: true });
  copy(runtime, out, keepRuntime);
  const exePath = path.join(out, 'CEmong.exe');
  fs.renameSync(path.join(out, 'electron.exe'), exePath);
  fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
  const dest = path.join(out, 'resources', 'app');
  copy(path.join(root, 'app'), path.join(dest, 'app'));
  // 사내에서 만든 것(site). 시험은 배포본에 넣지 않는다.
  const siteTests = path.join(root, 'site', 'tests');
  if (fs.existsSync(path.join(root, 'site'))) copy(path.join(root, 'site'), path.join(dest, 'site'), (src) => path.normalize(src) !== siteTests);
  fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: pkg.main }, null, 2));

  const policy = path.join(root, 'policy.json');
  if (fs.existsSync(policy)) fs.copyFileSync(policy, path.join(out, 'policy.json'));
  else console.log('주의: policy.json이 없어 팀원이 AI와 팀 폴더를 직접 골라야 해. align.cmd로 맞춤표를 채우고 align.cmd apply를 하면 만들어져.');
  const conn = path.join(root, 'connections.json'); // 팀 공용 사내 연결. 비밀값은 들어 있지 않다.
  if (fs.existsSync(conn)) fs.copyFileSync(conn, path.join(out, 'connections.json'));
  const connExample = path.join(root, 'connections.example.json');
  if (fs.existsSync(connExample)) fs.copyFileSync(connExample, path.join(out, 'connections.example.json'));
  for (const d of ['OPENCODE_SETUP.md', 'PRIVACY.md', 'DEPLOY.md']) {
    const srcDoc = path.join(root, 'docs', d);
    if (fs.existsSync(srcDoc)) fs.copyFileSync(srcDoc, path.join(out, d));
  }
  crlf(path.join(out, 'install.cmd'), ['@echo off', 'start "" "%~dp0CEmong.exe" --install']);
  const rollbackSrc = path.join(root, 'rollback.cmd');
  if (fs.existsSync(rollbackSrc)) fs.copyFileSync(rollbackSrc, path.join(out, 'rollback.cmd'));
  else crlf(path.join(out, 'rollback.cmd'), ['@echo off', 'start "" "%~dp0CEmong.exe" --rollback']);
  const doctorSrc = path.join(root, 'doctor.cmd');
  if (fs.existsSync(doctorSrc)) fs.copyFileSync(doctorSrc, path.join(out, 'doctor.cmd'));

  // 서명 후 해시를 계산해야 설치 시 서명된 CEmong.exe의 해시가 일치한다.
  signExecutable(exePath, { signCmd, run: runSign, keep: keepSigned });
  const manifest = buildManifest(out, {
    name: pkg.productName || pkg.name,
    version: pkg.version,
    release,
    dbSchemaVersion: readDbSchemaVersion(root),
    now
  });
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(distDir, 'latest.json'), JSON.stringify({ version: pkg.version, notes: '', path: `CEmong-${pkg.version}` }, null, 2));
  return out;
}

function buildKit({
  root = path.join(__dirname, '..'),
  runtime = findRuntime(root),
  outDir,
  slim = false,
  now = () => new Date()
} = {}) {
  if (!runtime) throw new Error('실행기를 찾을 수 없어: runtime/electron.exe');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const out = outDir || path.join(root, 'dist', slim ? 'CEmong_DevKit_Slim' : 'CEmong_DevKit');
  fs.rmSync(out, { recursive: true, force: true });
  for (const d of ['app', 'docs', 'specs', 'tests', 'scripts', 'site']) {
    if (d !== 'site' || fs.existsSync(path.join(root, d))) copy(path.join(root, d), path.join(out, d));
  }
  // eval/ 폴더는 다른 작업이 만드는 중일 수 있어 있을 때만 포함한다.
  const evalDir = path.join(root, 'eval');
  // 채점 결과와 각자 만든 문항에는 실제 업무 내용이 들어갈 수 있어 키트에 넣지 않는다.
  const evalPrivate = new Set([path.join(evalDir, 'results'), path.join(evalDir, 'cases', 'local')]);
  if (fs.existsSync(evalDir)) copy(evalDir, path.join(out, 'eval'), (src) => !evalPrivate.has(path.normalize(src)));
  // 작업 카드와 사내 OpenCode용 일꾼 설정. 사람이 적은 답과 하던 카드의 임시 저장은 넣지 않는다.
  const workPrivate = new Set(['.snapshot', '.undo', 'answers', 'speed.json'].map((d) => path.join(root, 'work', d)));
  if (fs.existsSync(path.join(root, 'work'))) copy(path.join(root, 'work'), path.join(out, 'work'), (src) => !workPrivate.has(path.normalize(src)));
  for (const d of ['agents', 'commands']) if (fs.existsSync(path.join(root, '.opencode', d))) copy(path.join(root, '.opencode', d), path.join(out, '.opencode', d));

  // 과제 저장 서버. 이 PC에서 켜 본 서버의 설정과 기록은 넣지 않는다.
  const serverPrivate = new Set(['config.json', 'data'].map((f) => path.join(root, 'server', f)));
  if (fs.existsSync(path.join(root, 'server'))) copy(path.join(root, 'server'), path.join(out, 'server'), (src) => !serverPrivate.has(path.normalize(src)));
  const flask = path.join(root, 'server-flask');
  if (fs.existsSync(flask)) copy(flask, path.join(out, 'server-flask'), (src) => !/^(?:config\.json|systems\.json|site_login\.py|keys|data|run|\.?venv|__pycache__)$/.test(path.basename(src)));

  const kitFiles = [
    'package.json', 'package-lock.json', '.gitattributes', 'policy.example.json', 'connections.example.json', 'connections.fake.json', 'crm.fake.json',
    'README.md', 'landing.cmd', 'ledger.cmd', 'crm.cmd', 'run.cmd', 'demo.cmd', 'test.cmd', 'doctor.cmd', 'fake-corp.cmd',
    'input-check.cmd', 'build.cmd', 'rollback.cmd'
  ];
  for (const f of kitFiles) {
    fs.copyFileSync(path.join(root, f), path.join(out, f));
  }
  // 선택 파일(soak.cmd, eval.cmd 등): 있을 때만 포함한다.
  for (const optionalFile of ['soak.cmd', 'eval.cmd', 'work.cmd', 'align.cmd', 'scout.cmd', 'practice.cmd', 'server.cmd', 'core.cmd', 'setup.cmd', 'release.cmd', 'handover.cmd']) {
    const src = path.join(root, optionalFile);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, optionalFile));
  }

  // 사내 저장소에서는 팀 설정과 연결 파일, 맞춤표(비밀값 없음)도 함께 관리한다.
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/).filter((l) => l && !['policy.json', 'connections.json', '.team/', '/align/'].includes(l));
  fs.writeFileSync(path.join(out, '.gitignore'), `${ignore.join('\n')}\nruntime/\n`);
  fs.copyFileSync(path.join(root, 'docs', 'GLM_GUIDE.md'), path.join(out, 'AGENTS.md')); // 코딩 에이전트가 자동으로 읽는 이름
  copy(runtime, path.join(out, 'runtime'), keepRuntime);
  const manifest = buildManifest(out, { name: `${pkg.productName || pkg.name}_DevKit`, version: pkg.version, dbSchemaVersion: readDbSchemaVersion(root), now });
  if (slim) {
    // 나중에 따로 넣을 실행기가 시험한 것과 같은지 볼 수 있게 지문만 남긴다.
    const split = Object.groupBy(Object.entries(manifest.files), ([f]) => (f.startsWith('runtime/') ? 'later' : 'files'));
    manifest.files = Object.fromEntries(split.files);
    manifest.later = Object.fromEntries(split.later);
    fs.rmSync(path.join(out, 'runtime'), { recursive: true });
  }
  for (const rel of Object.keys(manifest.files)) if (isSite(rel)) delete manifest.files[rel]; // 사내에서 채우는 것이라 달라지는 것이 정상이다
  manifest.core = coreTable(out); // 틀과 사내 것을 가르는 표(docs/SITE.md)
  fs.writeFileSync(path.join(out, KIT_MANIFEST), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return out;
}

// 틀만 담는다. 사내 것과 실행기는 넣지 않는다. since를 주면 그 판에서 바뀐 파일만 담아 사내에서 눈으로 볼 양을 줄인다.
function buildCore({ root = path.join(__dirname, '..'), runtime = findRuntime(root), outDir, since = null, now } = {}) {
  const out = outDir || path.join(root, 'dist', 'CEmong_Core');
  const kit = buildKit({ root, runtime, outDir: `${out}.kit`, slim: true, ...(now ? { now } : {}) });
  fs.rmSync(out, { recursive: true, force: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(kit, KIT_MANIFEST), 'utf8'));
  const files = Object.keys(manifest.core).filter((rel) => isCore(rel) && since?.core?.[rel] !== manifest.core[rel]);
  for (const rel of [...files, STATE, KIT_MANIFEST]) { if (!fs.existsSync(path.join(kit, rel))) continue; fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true }); fs.copyFileSync(path.join(kit, rel), path.join(out, rel)); }
  fs.rmSync(kit, { recursive: true, force: true });
  return { out, files, version: manifest.version, print: fingerprint(manifest) };
}

if (require.main === module) {
  try {
    if (process.argv.includes('--core')) {
      const from = process.argv.find((a) => a.startsWith('--since='))?.slice(8);
      const r = buildCore({ since: from ? JSON.parse(fs.readFileSync(from, 'utf8')) : null });
      console.log(`완성: ${r.out}\n틀 ${r.version} · 지문 ${r.print} · 담은 파일 ${r.files.length}개${from ? `\n${r.files.join('\n')}` : ''}`);
    } else console.log('완성:', process.argv.includes('--kit') ? buildKit({ slim: process.argv.includes('--slim') }) : buildApp());
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = {
  MANIFEST_EXCLUDES,
  KIT_MANIFEST,
  readDbSchemaVersion,
  collectFiles,
  buildManifest,
  signExecutable,
  buildApp,
  buildKit,
  buildCore
};
