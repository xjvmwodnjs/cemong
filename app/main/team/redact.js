'use strict';

const { isIP } = require('node:net');

// 체크섬이 맞는 숫자열만 카드번호로 취급한다.
function isCard(value) {
  const digits = value.replace(/\D/g, '');
  if (!/^[1-9]\d{12,18}$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const digit = Number(digits[i]) * ((digits.length - i) % 2 === 0 ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

// 버전처럼 점으로 이어진 숫자도 있어서 IPv4 형식과 사설 대역을 함께 확인한다.
function isPrivateIp(value) {
  const version = isIP(value);
  if (version === 6) return /^(?:f[cd]|fe[89ab]|::1$)/i.test(value);
  if (version !== 4) return false;
  const [a, b] = value.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 169 && b === 254);
}

// 호스트의 종류를 판정할 때 URL 경로나 쿼리의 문자열은 보지 않는다.
function isInternalUrl(value) {
  try {
    const { hostname } = new URL(value);
    const host = hostname.replace(/^\[|\]$|\.$/g, '');
    return Boolean(isIP(host)) || /\.(?:internal|local|corp)$/i.test(host);
  } catch {
    return false;
  }
}

// 'bearer of', 'SK-2026', 'key=2026-12-23' 같은 일반 표기는 토큰으로 보지 않는다.
function isToken(value) {
  const bearer = value.match(/^Bearer[ \t]+(.+)$/i);
  if (bearer) return bearer[1].length >= 16 || (bearer[1].length >= 8 && /[\d._+/=]/.test(bearer[1]));
  if (/^sk-/i.test(value)) return value.startsWith('sk-') && value.length >= 11;
  return !/^key\s*=\s*\d{4}-\d{2}-\d{2}$/i.test(value);
}

const RULES = [
  ['비밀번호', /(?:비밀번호|password|passwd|pwd)\s*[:=]\s*(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s"'[\],;]+)/gi],
  ['토큰', /\bBearer[ \t]+[A-Z0-9_~+/=-]+(?:\.[A-Z0-9_~+/=-]+)*|\bsk-[A-Z0-9_-]+|\b(?:api[_-]?key|key)\s*=\s*(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s"'[\],;&]+)/gi, isToken],
  ['내부 주소', /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi, isInternalUrl],
  ['이메일', /[A-Z0-9.!#$%&'*+/=?^_~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi],
  ['내부 주소', /(?<![a-z0-9.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:internal|local|corp)(?![a-z0-9-]|\.[a-z0-9])(?::\d+)?(?:\/[^\s<>"']*)?/gi],
  ['주민번호', /(?<![A-Z0-9])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[- ]?[1-8]\d{6}(?![A-Z0-9])/gi],
  ['전화번호', /(?<![A-Z0-9+])(?:\+82[ .-]*(?:\(0\)[ .-]*|0)?(?:1[016789]|2|[3-6][1-5]|70|50\d?)|0(?:1[016789]|2|[3-6][1-5]|70|50\d?)|\(0(?:1[016789]|2|[3-6][1-5]|70|50\d?)\))[ .-]?\d{3,4}[ .-]?\d{4}(?![A-Z0-9])/gi],
  ['카드번호', /(?<![A-Z0-9.-])(?:\d{13,19}|\d{4}[- ]\d{4,6}[- ]\d{4,5}(?:[- ]\d{3,5})?)(?![A-Z0-9]|\.\d)/gi, isCard],
  ['내부 주소', /(?<![A-Z0-9.])(?:\d{1,3}\.){3}\d{1,3}(?![A-Z0-9]|\.\d)(?::\d+)?/gi, (value) => isPrivateIp(value.split(':')[0])],
  ['내부 주소', /(?<![a-z0-9:])(?:[a-f0-9]{0,4}:){2,7}[a-f0-9]{0,4}(?![a-z0-9:])/gi, isPrivateIp]
];

// 가린 구간을 건너뛰어 겹치는 패턴이 같은 값을 다시 세지 않게 한다.
function redact(value, { extraPatterns = [] } = {}) {
  if (typeof value !== 'string') return { text: '', hits: [] };
  let segments = [{ value }];
  const counts = new Map();
  const rules = [...RULES];
  if (Array.isArray(extraPatterns)) {
    for (const rule of extraPatterns) {
      if (typeof rule?.type !== 'string' || !rule.type.trim()
        || typeof rule.pattern !== 'string' || !rule.pattern) continue;
      try {
        rules.push([rule.type, new RegExp(rule.pattern, 'g')]);
      } catch {
        // 설정의 한 줄이 잘못돼도 기본 규칙은 계속 적용한다.
      }
    }
  }
  for (const [type, pattern, accepts] of rules) {
    segments = segments.flatMap((segment) => {
      if (segment.masked) return [segment];
      const parts = [];
      let end = 0;
      for (const match of segment.value.matchAll(pattern)) {
        if (!match[0] || (accepts && !accepts(match[0]))) continue;
        parts.push({ value: segment.value.slice(end, match.index) });
        parts.push({ value: '[' + type + ']', masked: true });
        counts.set(type, (counts.get(type) || 0) + 1);
        end = match.index + match[0].length;
      }
      parts.push({ value: segment.value.slice(end) });
      return parts;
    });
  }
  return {
    text: segments.map((segment) => segment.value).join(''),
    hits: Array.from(counts, ([type, count]) => ({ type, count }))
  };
}

// 경로 식별자와 날짜는 유지하고 공유되는 자유 입력만 가린다.
function redactIssue(issue, options) {
  const result = { ...issue };
  const counts = new Map();
  const mask = (value) => {
    if (typeof value !== 'string') return value;
    const { text, hits } = redact(value, options);
    for (const { type, count } of hits) counts.set(type, (counts.get(type) || 0) + count);
    return text;
  };
  for (const field of ['title', 'summary', 'nextAction', 'customer', 'project', 'authorName', 'category']) {
    if (Object.hasOwn(result, field)) result[field] = mask(result[field]);
  }
  if (Array.isArray(result.tags)) result.tags = result.tags.map(mask);
  if (Array.isArray(result.history)) {
    result.history = result.history.map((entry) => (
      entry && typeof entry === 'object' ? { ...entry, text: mask(entry.text) } : entry
    ));
  }
  return { issue: result, hits: Array.from(counts, ([type, count]) => ({ type, count })) };
}

module.exports = { redact, redactIssue };
