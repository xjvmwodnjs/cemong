'use strict';
// PowerShell을 부르는 곳은 모두 여기를 거친다.
// Windows의 처음 값(Restricted)은 파일로 된 스크립트를 모두 막아서, 그대로 부르면 도우미가 켜지지 않는다. 그래서 이번 실행에만 RemoteSigned를 적용한다:
// 이 PC에 있는 파일은 되고, 인터넷에서 받은 표시가 남은 파일은 서명이 있어야 한다. PC의 설정은 바꾸지 않는다.
// 회사가 그룹 정책으로 정해 둔 것이 있으면 언제나 그것이 이긴다. 그때는 다른 길로 돌아가지 않고 막혔다고 알린다.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const EXE = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const args = (...more) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', ...more];
const fileArgs = (script, { mta = false } = {}) => args(...(mta ? ['-Mta'] : []), '-File', script);
const HELPER = path.join(__dirname, 'computer', 'helper.ps1');
const BLOCKED = '이 PC에서 Windows 도우미가 켜지지 않아. 설정 → 진단에서 까닭을 볼 수 있어.';

const read = (code) => new Promise((resolve) => { execFile(EXE, args('-Command', code), { timeout: 15000, windowsHide: true, encoding: 'utf8' }, (error, out) => resolve(error ? '' : String(out || '').trim())); });
const marked = (file) => { try { return /ZoneId=[34]/.test(fs.readFileSync(`${file}:Zone.Identifier`, 'utf8')); } catch { return false; } };

// 도우미가 켜지지 않을 때, 사람이 할 수 있는 말로 까닭을 찾는다.
async function whyBlocked({ ask = read, isMarked = marked } = {}) {
  if (isMarked(HELPER)) return { detail: '인터넷에서 받은 파일이라는 표시가 남아 있어서 Windows가 도우미를 막았어.', fix: 'ZIP 파일의 속성에서 "차단 해제"를 누르고 다시 풀어 줘.' };
  const [machine, user, mode] = (await ask('"$(Get-ExecutionPolicy -Scope MachinePolicy)|$(Get-ExecutionPolicy -Scope UserPolicy)|$($ExecutionContext.SessionState.LanguageMode)"')).split('|');
  const rest = '그동안 화면 읽기와 화면 대신 하기만 못 쓰고 나머지는 그대로 돼.';
  if (!mode) return { detail: '이 PC에서 PowerShell이 막혀 있어.', fix: `보안 담당에게 CE몽이 powershell.exe를 쓸 수 있는지 물어봐 줘. ${rest}` };
  const policy = machine !== 'Undefined' ? machine : user;
  if (['Restricted', 'AllSigned'].includes(policy)) return { detail: `회사 정책이 서명 없는 PowerShell 파일을 막고 있어(${policy}).`, fix: `보안 담당에게 app\\main\\computer 폴더의 .ps1 파일을 서명하거나 허용할 수 있는지 물어봐 줘. ${rest}` };
  if (mode !== 'FullLanguage') return { detail: `PowerShell이 제한 모드(${mode.slice(0, 30)})로 켜져서 도우미가 돌지 않아.`, fix: `보안 담당에게 CE몽 폴더를 허용할 수 있는지 물어봐 줘. ${rest}` };
  return { detail: 'Windows 도우미가 켜지다가 멈췄어.', fix: '보안 프로그램의 차단 기록에 powershell.exe나 CE몽 폴더가 있는지 확인하고, CE몽을 다시 켜 줘.' };
}
module.exports = { read, EXE, args, fileArgs, whyBlocked, BLOCKED };
