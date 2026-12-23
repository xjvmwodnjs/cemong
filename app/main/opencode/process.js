'use strict';
const path = require('node:path');
const { spawn } = require('node:child_process');

// OpenCode가 띄운 하위 프로세스까지 함께 끈다. 남으면 뒤에서 호출을 계속 쓰게 된다.
function killTree(child) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    try { spawn(exe, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill()); return; } catch { /* 아래로 */ }
  }
  child.kill();
}
module.exports = { killTree };
