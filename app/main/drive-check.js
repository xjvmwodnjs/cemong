'use strict';
const { read: powershell } = require('./powershell');

const QUERY = "(New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive).Self.ExtendedProperty('System.Volume.BitLockerProtection')";
const UNKNOWN = { status: 'warn', detail: '드라이브 암호화 상태를 확인해 주세요.' };

function driveCheck({ platform = process.platform, read = powershell } = {}) {
  // 앱이 뜨는 길에서는 기다리지 않고, 진단을 열면 같은 결과를 쓴다.
  return Promise.resolve().then(async () => {
    if (platform !== 'win32') return UNKNOWN;
    const value = String(await read(QUERY)).trim();
    if (/^[135]$/.test(value)) return { status: 'ok', detail: 'Windows 드라이브 암호화가 켜져 있어.' };
    if (value === '2') return { status: 'warn', detail: 'Windows 드라이브 암호화가 꺼져 있어.', fix: 'IT 담당에게 드라이브 암호화를 켜 달라고 하세요.' };
    return UNKNOWN;
  }).catch(() => UNKNOWN);
}

module.exports = { driveCheck };
