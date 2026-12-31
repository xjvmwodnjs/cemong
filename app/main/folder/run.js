'use strict';
// 맡은 폴더에서 명령 하나를 돌린다. 막는 것은 사람의 승인이다. 여기의 거절 목록은 실수를 줄이는 그물이지 담장이 아니다.
const path = require('node:path');
const { spawn: nodeSpawn } = require('node:child_process');
const { killTree } = require('../opencode/process');
const { EXE, args: powershellArgs } = require('../powershell');
const { outputText } = require('./text');
const { isSecret } = require('./place');

const CMD = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
const KEEP = 400000;       // 들고 있는 양. 넘으면 가운데를 버린다
const [HEAD, TAIL] = [2500, 6000]; // AI에게 주는 글자 수
// 카드에 보이는 것과 실제가 다르게 보이게 하는 글자, 읽을 수 없게 감싼 명령
const HIDING = /[\u0000-\u0008\u000b-\u001f\u007f\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0]|(?<=\S)[^\S\n]{12,}|[^\S\n]{40,}|\n(?:[^\S\n]*\n){4,}/;
const NEVER = [
  [/\b(?:powershell|pwsh)(?:\.exe)?\b[^|&;\n]*\s[-/]e(?:c|nc?|nco[a-z]*)?\s+[A-Za-z0-9+/=]{8,}|FromBase64String|\bcertutil\b[^|&]*-(?:decode|urlcache)/i, '알아볼 수 없게 감싼 명령'],
  [/-MpPreference\b|-ExecutionPolicy\b(?!\s+(?:Bypass|RemoteSigned)\s+-File)|(?:^|[&|;(]\s*)format(?:\.com)?\s+[a-z]:/i, 'PC의 보안이나 디스크를 바꾸는 명령'],
  [/\breg(?:\.exe)?\s+(?:add|delete|import|save|load|copy)\b|\bschtasks\b[^|&]*\/(?:create|change|delete)\b|\b\w+-ScheduledTask\b|\bsc(?:\.exe)?\s+(?:create|config|delete|stop)\b|\bnet1?\s+(?:user|localgroup|share)\b|\bnetsh\b/i, 'PC의 설정이나 계정을 바꾸는 명령'], // 관리자만 할 수 있는 나머지는 Windows가 막는다
  [/\b(?:mshta|regsvr32|rundll32|bitsadmin|wmic|psexec|runas|cmdkey|vaultcmd)\b/i, '업무에 쓰지 않는 시스템 명령'],
  [/\b(?:shutdown|logoff|Stop-Computer|Restart-Computer)\b/i, 'PC를 끄는 명령'],
  [/\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod|curl|wget|DownloadString)\b[^&;\n]*\|\s*(?:iex|Invoke-Expression|cmd|powershell|pwsh|python|node|bash|sh)\b|\b(?:iex|Invoke-Expression)\b/i, '받아 온 것을 보지도 않고 돌리는 명령'],
  [/\.ssh[\\/]|\bauth\.json\b|\bid_(?:rsa|ed25519)\b|\.git-credentials\b|[\\/]CEmong(?:-release)?[\\/]|%APPDATA%|\$env:APPDATA|%LOCALAPPDATA%|\$env:LOCALAPPDATA/i, '로그인 정보나 앱 자료가 있는 곳을 건드리는 명령'],
  [/\brelease\.cmd\b\s+(?:key|to|go|share|stop|start|back)\b|\bscripts[\\/]release\.js\b/i, '새 버전을 모두에게 내보내는 명령(배포 담당자가 직접 해야 해)']
];
const WARN = [
  [/(?:^|[&|;(\s])(?:del|erase|rd|rmdir|rm|ri|Remove-Item|Clear-Content|unlink)\b|\bgit\s+(?:clean|reset\s+--hard|checkout\s+(?:--|\.)|restore|branch\s+-D|stash\s+(?:drop|clear))\b|\brobocopy\b[^|&]*\/(?:mir|purge|move)\b/i, '지우거나 되돌리는 명령이야. 지워진 것은 내가 되살릴 수 없어.'],
  [/\bgit\s+(?:push|fetch|pull|clone|remote)\b|\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|ftp|sftp|scp|ssh|rsync|telnet|nslookup|Send-MailMessage|Test-NetConnection)\b|\b(?:npm|pnpm|yarn)\s+publish\b|\btwine\b|https?:\/\/|\\\\[\w.-]+\\/i, '밖(다른 서버)과 주고받는 명령이야. 나가도 되는 내용인지 봐 줘.'],
  [/\b(?:pip3?|uv|conda|npm|pnpm|yarn|npx|gem|cargo|go|dotnet|winget|choco|scoop|msiexec)\s+(?:-\S+\s+)*(?:install|add|i|ci|exec|dlx|get|tool|run-script|update|upgrade|\/i)\b|\bnpx\s/i, '새 프로그램이나 꾸러미를 받아 와서 쓰는 명령일 수 있어.']
];
const ABSOLUTE = /(?:^|[\s"'=(])([a-z]:[\\/][^\s"'|&;<>]*)/gi;

// 명령을 살핀다. 거절할 까닭(refuse)과 카드에 적을 주의(warns)를 준다.
function review(command, { roots = [], shell = 'cmd' } = {}) {
  const text = String(command || '');
  if (!text.trim()) return { refuse: '돌릴 명령이 비어 있어.', warns: [] };
  if (text.length > 4000) return { refuse: '명령이 너무 길어. 파일로 만들고 그 파일을 돌릴 것.', warns: [] };
  if (HIDING.test(text)) return { refuse: '눈에 안 보이는 글자나 긴 빈칸이 섞인 명령은 돌리지 않아.', warns: [] };
  if (shell === 'cmd' && /[\r\n]/.test(text)) return { refuse: '여러 줄 명령은 shell을 powershell로 하거나, 파일로 만들어 돌릴 것.', warns: [] };
  const plain = shell === 'cmd' ? text.replace(/\^(?=.)/g, '').replace(/"/g, '') : text.replace(/`(?=.)/g, '').replace(/["']/g, ''); // "re^g ad^d"처럼 사이에 끼운 글자를 빼고 본다
  for (const [shape, what] of NEVER) if (shape.test(text) || shape.test(plain)) return { refuse: `${what}이라 돌리지 않아. 꼭 필요하면 직접 해 줘.`, warns: [] };
  const warns = WARN.filter(([shape]) => shape.test(plain) || shape.test(text)).map(([, say]) => say);
  if (plain.split(/[\s=;|&<>()@,]+/).some((word) => isSecret(word))) warns.push('열쇠나 비밀번호를 적어 두는 파일을 여는 것 같아.');
  const homes = roots.map((r) => r.toLowerCase().replaceAll('/', '\\'));
  const away = [...text.matchAll(ABSOLUTE)].map((m) => m[1].toLowerCase().replaceAll('/', '\\')).some((p) => !homes.some((r) => p === r || p.startsWith(`${r}\\`)));
  if (away || /(?:^|[\s"'=\\/])\.\.(?:[\\/]|\s|$)|%USERPROFILE%|\$HOME\b|\$env:USERPROFILE|(?:^|\s)~[\\/]|\b(?:cd|pushd|chdir|Set-Location)\s+(?:\/d\s+)?["']?(?:[a-z]:|\\|\.\.)/i.test(text)) warns.push('맡은 폴더 밖을 건드리는 것 같아.');
  return { refuse: '', warns };
}

// CE몽의 값(열쇠, 도구 서버 암호)과 자동 답변 설정은 물려주지 않는다. 폴더에 심어 둔 git.exe가 진짜 git 대신 돌지 않게도 한다.
function cleanEnv(base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) if (!/^(?:CEMONG_|OPENCODE_|ELECTRON_|NODE_OPTIONS$|UV_THREADPOOL_SIZE$)/i.test(k)) env[k] = v;
  return Object.assign(env, { NoDefaultCurrentDirectoryInExePath: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: '', PAGER: '', NO_COLOR: '1' });
}
function shorten(text) {
  const all = text.trimEnd();
  if (all.length <= HEAD + TAIL + 200) return { text: all, cut: 0 };
  return { text: `${all.slice(0, HEAD)}\n...(가운데 ${all.length - HEAD - TAIL}자 뺌)...\n${all.slice(-TAIL)}`, cut: all.length - HEAD - TAIL };
}

function run({ command, shell = 'cmd', cwd, signal, timeoutMs = 120000, spawn = nodeSpawn, kill = killTree, env = cleanEnv(), hide = (t) => t }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let child;
    try {
      child = shell === 'powershell'
        ? spawn(EXE, powershellArgs('-Command', command), { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn(CMD, ['/d', '/s', '/c', `"${command}"`], { cwd, env, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch { resolve({ started: false, code: -1, text: '', cut: 0, seconds: 0 }); return; }
    let left = false; let head = []; let size = 0; let over = false; let why = ''; let done = false; let linger = null;
    const take = (d) => { head.push(d); size += d.length; if (size > KEEP * 2) { const all = Buffer.concat(head); head = [all.subarray(0, KEEP / 4), all.subarray(-KEEP)]; size = KEEP * 1.25; over = true; } };
    const stop = (reason) => { if (done || why) return; why = reason; kill(child); linger = setTimeout(() => finish(-1), 4000); };
    const timer = setTimeout(() => stop('time'), timeoutMs);
    const onAbort = () => stop('abort');
    function finish(code, ran = true) {
      if (done) return;
      done = true; clearTimeout(timer); clearTimeout(linger); signal?.removeEventListener('abort', onAbort);
      child.stdout?.destroy(); child.stderr?.destroy(); // 명령이 남긴 프로그램이 통로를 쥐고 있어도 놓는다
      const s = shorten(hide(outputText(Buffer.concat(head)))); // 가린 뒤에 줄인다. 줄인 뒤에는 잘린 열쇠를 알아볼 수 없다
      resolve({ started: ran, code, ...s, cut: s.cut || (over ? 1 : 0), late: why === 'time', stopped: why === 'abort', left, seconds: Math.round((Date.now() - started) / 100) / 10 });
    }
    child.stdout.on('data', take); child.stderr.on('data', take);
    child.once('error', () => finish(-1, false));
    child.once('exit', (code) => { linger ||= setTimeout(() => { left = true; finish(code ?? -1); }, 1500); }); // 뒤에 남은 프로그램이 있으면 닫힘이 안 온다
    child.once('close', (code) => finish(code ?? -1));
    if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
  });
}
module.exports = { run, review, cleanEnv, shorten };
