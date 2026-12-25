'use strict';
// 이 PC에서 사내 환경의 단서를 모은다. 읽기만 하고, 사용자 이름, 비밀값, 설정 파일의 내용은 가져오지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { args } = require('../../app/main/powershell');
const { find, exec, versionOf } = require('../../app/main/opencode/locate');

// klist는 "서비스/서버" 이름만, 프록시는 서버 이름만, 드라이브는 연결된 폴더의 위치만 본다.
const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$o = @{}
$o.domain = (Get-CimInstance Win32_ComputerSystem).PartOfDomain
$o.join = @(dsregcmd /status | Select-String -Pattern '^\s*(AzureAdJoined|DomainJoined|EnterpriseJoined)\s*:\s*(YES|NO)' | ForEach-Object { $_.Line -replace '\s', '' })
$o.klist = @(klist | Select-String -Pattern '\b(HTTP|HTTPS|cifs|MSSQLSvc|oracle)/([\w.-]+)' | ForEach-Object { $_.Matches[0].Value })
$p = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$o.proxyOn = [int]$p.ProxyEnable; $o.proxy = [string]$p.ProxyServer; $o.pac = [string]$p.AutoConfigURL
$o.certs = @(Get-ChildItem 'HKLM:\SOFTWARE\Policies\Microsoft\SystemCertificates\Root\Certificates', 'HKLM:\SOFTWARE\Microsoft\EnterpriseCertificates\Root\Certificates').Count
function Read-Names($key) { $i = Get-Item $key; if ($i) { $i.GetValueNames() } }
$o.drivers = @(Read-Names 'HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers')
$o.dsn = @(Read-Names 'HKCU:\SOFTWARE\ODBC\ODBC.INI\ODBC Data Sources') + @(Read-Names 'HKLM:\SOFTWARE\ODBC\ODBC.INI\ODBC Data Sources')
$o.drives = @(Get-ChildItem 'HKCU:\Network' | ForEach-Object { $_.PSChildName.ToUpper() + ': ' + $_.GetValue('RemotePath') })
$o.outlook = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\OUTLOOK.EXE'
$o.newOutlook = Test-Path (Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\olk.exe')
$o.browser = [string](Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice').ProgId
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$o | ConvertTo-Json -Compress -Depth 3`;

const SERVICES = { http: 'web', https: 'web', cifs: 'share', mssqlsvc: 'db', oracle: 'db' };
const BROWSERS = [[/chrome/i, 'Chrome'], [/edge/i, 'Edge'], [/firefox/i, 'Firefox'], [/whale/i, 'Whale']];
const BUILT_IN = /^(?:SQL Server|(?:Microsoft|Driver)\b.*\*\.(?:mdb|xls|txt|dbf|accdb).*)$/i; // Windows와 Office에 늘 들어 있는 드라이버
const SAMPLE_DSN = /^(?:MS Access Database|Excel Files|dBASE Files)$/i;
const some = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);
const hostOf = (text) => { try { return new URL(/^[a-z]+:\/\//i.test(text) ? text : `//${text}`, 'http://localhost').host; } catch { return ''; } };

function readFacts(raw) {
  const j = raw || {};
  const joined = (name) => { const line = some(j.join).find((x) => x.startsWith(`${name}:`)); return line ? line.endsWith('YES') : undefined; };
  const tickets = [...new Map(some(j.klist).map((x) => x.split('/')).map(([service, host]) => [`${SERVICES[service.toLowerCase()]} ${host.toLowerCase()}`, { kind: SERVICES[service.toLowerCase()], host: host.toLowerCase() }])).values()].slice(0, 40);
  const manual = j.proxyOn ? some(String(j.proxy || '').split(';')).map((x) => hostOf(x.replace(/^\w+=/, ''))).find(Boolean) : '';
  return {
    known: Boolean(raw), domain: typeof j.domain === 'boolean' ? j.domain : joined('DomainJoined'), entra: joined('AzureAdJoined'), tickets,
    proxy: manual ? `직접 지정(${manual})` : j.pac ? `자동 구성(${hostOf(j.pac) || '파일'})` : '', certs: Number(j.certs) || 0,
    drivers: some(j.drivers).filter((x) => !BUILT_IN.test(x)), dsn: some(j.dsn).filter((x) => !SAMPLE_DSN.test(x)), drives: some(j.drives),
    mail: [j.outlook && 'Outlook', j.newOutlook && '새 Outlook'].filter(Boolean).join(', '), browser: BROWSERS.find(([re]) => re.test(j.browser || ''))?.[1] || ''
  };
}

// 위치에 든 사용자 이름을 결과에 남기지 않는다.
const hideHome = (file, home) => (home && file.toLowerCase().startsWith(`${home.toLowerCase()}\\`) ? `%USERPROFILE%${file.slice(home.length)}` : file);
const CONFIGS = [['USERPROFILE', '.config\\opencode\\opencode.json'], ['USERPROFILE', '.config\\opencode\\opencode.jsonc'], ['APPDATA', 'opencode\\opencode.json']];

async function lookOpenCode({ env = process.env, exists = fs.existsSync, run = exec } = {}) {
  const exe = find('', { env, exists });
  if (!exe) return null;
  const version = await versionOf(exe, run);
  const { out } = await run(exe, ['models', ...(version?.major >= 2 ? ['--standalone'] : [])], { timeoutMs: 30000, quietMs: 400 });
  return {
    exe: hideHome(exe, env.USERPROFILE), version: version?.text || '',
    models: [...new Set(out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.@-]+\/\S+$/.test(l)))],
    config: CONFIGS.filter(([base, rest]) => env[base] && exists(path.join(env[base], rest))).map(([base, rest]) => `%${base}%\\${rest}`)
  };
}

async function lookPc({ env, exists, run = exec } = {}) {
  const [{ out }, opencode] = await Promise.all([
    run('powershell.exe', args('-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')), { timeoutMs: 30000 }),
    lookOpenCode({ env, exists, run }).catch(() => null)
  ]);
  let raw = null;
  try { raw = JSON.parse(out.slice(out.indexOf('{'))); } catch { /* 명령창이 막힌 PC에서는 아는 것만 보여 준다 */ }
  return { ...readFacts(raw), opencode };
}
module.exports = { lookPc, readFacts, lookOpenCode };
