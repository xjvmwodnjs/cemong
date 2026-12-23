'use strict';
// 배포본과 개발 키트 만들기. Node가 없으면 build.cmd로 실행한다(Electron이 Node 역할을 한다).
//   package.js        → dist/CEmong/        팀원에게 나눠줄 폴더 (설정은 policy.json)
//   package.js --kit  → dist/CEmong_DevKit/ 사내 개발자에게 전달할 폴더 (소스 + 실행기)
process.noAsar = true;
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const runtime = [path.join(root, 'runtime'), path.join(root, 'node_modules/electron/dist')].find((p) => fs.existsSync(path.join(p, 'electron.exe')));
if (!runtime) { console.error('실행기를 찾을 수 없어: runtime/electron.exe'); process.exit(1); }
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const LOCALES = new Set(['ko.pak', 'en-US.pak']);
const keepRuntime = (src) => !(path.basename(path.dirname(src)) === 'locales' && !LOCALES.has(path.basename(src)));
const copy = (from, to, filter) => fs.cpSync(from, to, { recursive: true, filter });
const crlf = (file, lines) => fs.writeFileSync(file, `${lines.join('\r\n')}\r\n`, 'ascii'); // cmd 파일은 영문만: 코드페이지 문제 방지

function app() {
  const out = path.join(root, 'dist', 'CEmong');
  fs.rmSync(out, { recursive: true, force: true });
  copy(runtime, out, keepRuntime);
  fs.renameSync(path.join(out, 'electron.exe'), path.join(out, 'CEmong.exe'));
  fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
  const dest = path.join(out, 'resources', 'app');
  copy(path.join(root, 'app'), path.join(dest, 'app'), (s) => !s.includes(`${path.sep}assets${path.sep}character`));
  fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: pkg.main }, null, 2));
  const policy = path.join(root, 'policy.json');
  if (fs.existsSync(policy)) fs.copyFileSync(policy, path.join(out, 'policy.json'));
  else console.log('주의: policy.json이 없어 팀원이 AI와 팀 폴더를 직접 골라야 해. policy.example.json을 복사해 만들면 돼.');
  const conn = path.join(root, 'connections.json'); // 팀 공용 사내 연결. 비밀값은 들어 있지 않다.
  if (fs.existsSync(conn)) fs.copyFileSync(conn, path.join(out, 'connections.json'));
  fs.copyFileSync(path.join(root, 'connections.example.json'), path.join(out, 'connections.example.json'));
  for (const d of ['OPENCODE_SETUP.md', 'PRIVACY.md']) fs.copyFileSync(path.join(root, 'docs', d), path.join(out, d));
  crlf(path.join(out, 'install.cmd'), ['@echo off', 'start "" "%~dp0CEmong.exe" --install']);
  fs.copyFileSync(path.join(root, 'doctor.cmd'), path.join(out, 'doctor.cmd'));
  fs.writeFileSync(path.join(root, 'dist', 'latest.json'), JSON.stringify({ version: pkg.version, notes: '', path: `CEmong-${pkg.version}` }, null, 2));
  return out;
}

function kit() {
  const out = path.join(root, 'dist', 'CEmong_DevKit');
  fs.rmSync(out, { recursive: true, force: true });
  for (const d of ['app', 'docs', 'tests', 'scripts']) copy(path.join(root, d), path.join(out, d));
  for (const f of ['package.json', 'policy.example.json', 'connections.example.json', 'connections.fake.json', 'README.md', 'run.cmd', 'demo.cmd', 'test.cmd', 'doctor.cmd', 'fake-corp.cmd', 'input-check.cmd', 'build.cmd']) fs.copyFileSync(path.join(root, f), path.join(out, f));
  // 사내 저장소에서는 팀 설정과 연결 파일(비밀값 없음)도 함께 관리한다.
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/).filter((l) => l && !['policy.json', 'connections.json', '.team/'].includes(l));
  fs.writeFileSync(path.join(out, '.gitignore'), `${ignore.join('\n')}\nruntime/\n`);
  fs.copyFileSync(path.join(root, 'docs/GLM_GUIDE.md'), path.join(out, 'AGENTS.md')); // 코딩 에이전트가 자동으로 읽는 이름
  copy(runtime, path.join(out, 'runtime'), keepRuntime);
  return out;
}
console.log('완성:', process.argv.includes('--kit') ? kit() : app());
