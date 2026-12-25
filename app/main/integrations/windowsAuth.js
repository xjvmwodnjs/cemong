'use strict';
// Windows 자동 로그인(Kerberos/NTLM) 대상 호스트 계산과 안전한 NTLM 허용 문자열 생성.
// electron을 직접 불러오지 않으므로 단위 시험에서도 그대로 검증한다.

const isWindows = (e) => e?.auth?.type === 'windows';
const ipv4OrDomain = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;
const ipv6Literal = /^\[[0-9a-f:]+\]$/i;

// 와일드카드·쉼표·공백이 들어간 호스트는 NTLM 허용 목록을 넓힐 수 있어 거절한다.
function validWindowsHost(host) {
  if (typeof host !== 'string' || !host || host.length > 253 || /[*,\s/\\:@?]/.test(host)) return false;
  return ipv4OrDomain.test(host) || ipv6Literal.test(host);
}

function windowsHost(e) {
  if (!isWindows(e) || !e.origin) return '';
  try {
    const host = new URL(e.origin).hostname.toLowerCase();
    return validWindowsHost(host) ? host : '';
  } catch { return ''; }
}

function collectWindowsHosts(entries, isEnabled) {
  const hosts = new Set();
  for (const e of entries.values()) {
    if (!isWindows(e) || !isEnabled(e)) continue;
    const host = windowsHost(e);
    if (host) hosts.add(host);
  }
  return [...hosts].sort();
}

function formatNtlmDomains(hosts) {
  if (!Array.isArray(hosts)) throw new Error('windows 호스트 목록은 배열이어야 해.');
  const clean = new Set();
  for (const raw of hosts) {
    const host = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!validWindowsHost(host)) throw new Error('허용할 수 없는 Windows 인증 호스트야.');
    clean.add(host);
  }
  return [...clean].sort().join(',');
}

// 호스트 목록이 바뀔 때만 Electron 세션에 즉시 반영한다.
function createWindowsTracker(onWindowsHosts = () => {}) {
  let last = null;
  const emit = (hosts) => {
    const key = hosts.join(',');
    if (key === last) return;
    last = key;
    onWindowsHosts(hosts);
  };
  return {
    sync: (entries, isEnabled) => emit(collectWindowsHosts(entries, isEnabled)),
    clear: () => emit([])
  };
}

// 전용 네트워크 세션(일반 또는 Windows 인증)에서 허용할 출처인지 확인한다.
function isOriginAllowed(url, entries, isEnabled, extraOrigin) {
  let origin;
  try { origin = new URL(url).origin; } catch { return false; }
  return [...entries.values()].some((e) => {
    if (!isEnabled(e)) return false;
    return extraOrigin ? (e.origin === origin || extraOrigin(e).includes(origin)) : (isWindows(e) && e.origin === origin);
  });
}

module.exports = { isWindows, validWindowsHost, windowsHost, collectWindowsHosts, formatNtlmDomains, createWindowsTracker, isOriginAllowed };
