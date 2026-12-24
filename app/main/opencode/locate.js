'use strict';
// 이 PC에 설치된 OpenCode를 찾는다. 설치하거나 바꾸지는 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');

// 셸을 거치지 않고 실행하려면 .cmd가 아니라 진짜 .exe가 필요하다. 그래서 npm으로 설치한 경우도 안쪽의 exe를 찾는다.
function candidates(env = process.env) {
  const list = [];
  const add = (...parts) => { if (parts[0]) list.push(path.join(...parts)); };
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
    add(dir, 'opencode.exe');
    for (const arch of ['x64', 'arm64', 'x64-baseline']) {
      add(dir, 'node_modules', 'opencode-ai', 'node_modules', `opencode-windows-${arch}`, 'bin', 'opencode.exe');
      add(dir, 'node_modules', `opencode-windows-${arch}`, 'bin', 'opencode.exe');
    }
    add(dir, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
  }
  add(env.USERPROFILE, '.local', 'bin', 'opencode.exe');
  add(env.USERPROFILE, '.opencode', 'bin', 'opencode.exe');
  for (const base of [env.LOCALAPPDATA, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles]) {
    for (const app of ['OpenCode', 'opencode', '@opencode-aidesktop']) { add(base, app, 'opencode-cli.exe'); add(base, app, 'resources', 'opencode-cli.exe'); add(base, app, 'opencode.exe'); }
  }
  return [...new Set(list)];
}

// 정책 파일 하나로 여러 PC에 같은 위치를 알려줄 수 있게 %LOCALAPPDATA% 같은 표시를 풀어 준다.
function expand(file, env = process.env) {
  const byName = new Map(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]));
  return String(file).replace(/%([^%]+)%/g, (all, name) => byName.get(name.toLowerCase()) ?? all);
}

function find(configured, { env = process.env, exists = fs.existsSync } = {}) {
  if (configured) { const file = expand(configured, env); return /\.exe$/i.test(file) && exists(file) ? file : null; }
  return candidates(env).find((p) => exists(p)) || null;
}

// 짧게 끝나는 명령 하나를 실행한다. 시간이 넘으면 끈다.
// quietMs를 주면 글이 줄 끝까지 나온 뒤 그만큼 조용할 때 먼저 답한다. 답을 다 하고도 정리하느라 몇 초 더 켜져 있는 명령에 쓴다. 정리는 뒤에서 스스로 끝낸다.
function exec(exe, args, { env, cwd, timeoutMs = 20000, quietMs = 0, spawn = nodeSpawn } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawn(exe, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return resolve({ code: -1, out: '' }); }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.setEncoding('utf8');
    let quiet;
    child.stdout.on('data', (d) => {
      if (out.length < 500000) out += d;
      clearTimeout(quiet);
      if (quietMs && out.endsWith('\n')) quiet = setTimeout(() => resolve({ code: 0, out }), quietMs);
    });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, out: '' }); });
    child.on('close', (code) => { clearTimeout(timer); clearTimeout(quiet); resolve({ code, out }); });
  });
}

// "opencode v2.2.7" / "1.19.6" → {major, text}
function parseVersion(text) {
  const m = String(text).match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? { major: Number(m[1]), text: m[0] } : null;
}

// 같은 실행 파일이면(위치, 크기, 고친 시각) 버전을 다시 묻지 않는다. 프로그램을 띄우는 일이라 켤 때마다 하면 느리다.
const versions = new Map();
async function versionOf(exe, run = exec) {
  let key = '';
  try { const s = fs.statSync(exe); key = `${exe}|${s.size}|${s.mtimeMs}`; } catch { /* 못 보면 매번 묻는다 */ }
  if (key && versions.has(key)) return versions.get(key);
  const version = parseVersion((await run(exe, ['--version'], { timeoutMs: 20000 })).out);
  if (key && version) versions.set(key, version);
  return version;
}
module.exports = { find, expand, candidates, exec, parseVersion, versionOf };
