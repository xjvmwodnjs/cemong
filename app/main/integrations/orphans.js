'use strict';
// 내 PC에서 도는 MCP가 갑자기 죽으면 그것이 띄운 프로그램이 부모 없이 남는다. 그 프로그램만 찾아서 끈다.
// Windows는 부모가 죽어도 "누가 띄웠나" 번호를 지우지 않는다. 번호는 다시 쓰일 수 있으므로, 그 부모가 살아 있던 동안에 태어난 것만 우리 것으로 본다.
const path = require('node:path');
const { spawn } = require('node:child_process');

const WAIT_MS = 20000;
const SLACK_MS = 1500; // Windows가 적는 시각과 우리가 잰 시각의 차이
const bin = (...p) => path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', ...p);
// 숫자 세 개만 끼워 넣는다. 글자는 받지 않는다.
const script = (pid, from, to) => `$ErrorActionPreference='Stop';$e=[DateTime]::new(1970,1,1,0,0,0,'Utc');Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}'|ForEach-Object{$t=[long]($_.CreationDate.ToUniversalTime()-$e).TotalMilliseconds;if($t -ge ${from} -and $t -le ${to}){$_.ProcessId}}`;

function run(exe, args, spawnProcess) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawnProcess(exe, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { resolve(''); return; }
    const timer = setTimeout(() => child.kill(), WAIT_MS);
    child.stdout?.on('data', (d) => { out = (out + d).slice(0, 10000); });
    child.on('error', () => { clearTimeout(timer); resolve(''); });
    child.on('close', () => { clearTimeout(timer); resolve(out); });
  });
}

// { pid, from, to }: 죽은 부모의 번호와 살아 있던 때(밀리초). 끈 개수를 돌려준다. PowerShell이 막힌 PC에서는 아무것도 하지 않는다.
async function reapOrphans({ pid, from, to }, { spawnProcess = spawn, platform = process.platform } = {}) {
  if (platform !== 'win32' || ![pid, from, to].every(Number.isSafeInteger) || pid <= 4) return 0;
  const found = await run(bin('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script(pid, from - SLACK_MS, to + SLACK_MS)], spawnProcess);
  const mine = found.split(/\s+/).filter((x) => /^\d{1,10}$/.test(x)).map(Number).filter((n) => n > 4 && n !== process.pid && n !== pid);
  for (const n of mine) await run(bin('taskkill.exe'), ['/PID', String(n), '/T', '/F'], spawnProcess);
  return mine.length;
}
module.exports = { reapOrphans };
