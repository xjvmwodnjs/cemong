'use strict';
// 보내기 전 다섯 가지 규칙 점검 (AI 없이 동작).

const ATTACH_RX = /(첨부|붙임|\battached\b)/gi;
const PLACEHOLDER_RX = /(\[[^\]]*(?:확인\s*필요|미정|입력|기입|tbd|tba|todo|xxx|ooo)[^\]]*\]|\b(?:tbd|tba|todo)\b|(?<![A-Za-z])(?:OOO|XXX|XX(?=[일월시명건원\s.,)\]]|$))|○{2,}|◯{2,}|△{2,}|□{2,})/gi;
const DATE_RX = /(?:(\d{4})\s*(?:년|[.\-/])\s*(\d{1,2})\s*(?:월|[.\-/])\s*(\d{1,2})\s*일?|(\d{1,2})\s*월\s*(\d{1,2})\s*일|(?<![\d./-])(\d{1,2})\/(\d{1,2})(?![\d/]))/g;
const INTERNAL_RX = /(대외비|사내|내부\s*공유|\bconfidential\b|\binternal\s+only\b)/gi;

const DAY_MS = 24 * 60 * 60 * 1000;

function snippet(text, index, length) {
  const start = Math.max(0, index - 20);
  const end = Math.min(text.length, index + length + 20);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

function checkCustomers(text, targetCustomer, knownCustomers) {
  const findings = [];
  const lowerText = text.toLowerCase();
  const target = String(targetCustomer || '').trim();
  const targetLower = target.toLowerCase();

  const unique = [];
  const seen = new Set();
  for (const raw of knownCustomers || []) {
    const name = String(raw || '').trim();
    if (name.length < 2) continue;
    const low = name.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    unique.push({ name, low });
  }

  if (target) {
    for (const c of unique) {
      if (c.low === targetLower || targetLower.includes(c.low)) continue;
      const idx = lowerText.indexOf(c.low);
      if (idx >= 0) {
        findings.push({
          무엇: `다른 고객 이름 (${c.name})`,
          어디: snippet(text, idx, c.name.length),
          어떻게: `받는 고객(${target})이 아닌 "${c.name}" 이름이 섞여 있는지 확인해 줘.`
        });
      }
    }
    return findings;
  }

  const hits = [];
  for (const c of unique) {
    const idx = lowerText.indexOf(c.low);
    if (idx >= 0) hits.push({ name: c.name, low: c.low, idx });
  }
  const filtered = hits.filter(
    (h) => !hits.some((other) => other.low !== h.low && other.low.includes(h.low))
  );
  if (filtered.length >= 2) {
    const names = filtered.map((h) => h.name).join(', ');
    findings.push({
      무엇: `여러 고객 이름 (${names})`,
      어디: snippet(text, filtered[0].idx, filtered[0].name.length),
      어떻게: '받는 고객 외 다른 고객 이름이 함께 들어 있지 않은지 확인해 줘.'
    });
  }
  return findings;
}

function checkAttachments(text) {
  const findings = [];
  const rx = new RegExp(ATTACH_RX.source, ATTACH_RX.flags);
  const m = rx.exec(text);
  if (m) {
    findings.push({
      무엇: `첨부 확인 (${m[0]})`,
      어디: snippet(text, m.index, m[0].length),
      어떻게: '보내기 전에 첨부 파일이 실제로 붙어 있는지 확인해 줘.'
    });
  }
  return findings;
}

function checkPlaceholders(text) {
  const findings = [];
  const rx = new RegExp(PLACEHOLDER_RX.source, PLACEHOLDER_RX.flags);
  let m;
  while ((m = rx.exec(text)) !== null) {
    findings.push({
      무엇: `채우지 않은 자리 (${m[0]})`,
      어디: snippet(text, m.index, m[0].length),
      어떻게: '임시 표시를 실제 내용으로 채웠는지 확인해 줘.'
    });
  }
  return findings;
}

function isValidCalendarDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function checkPastDates(text, todayKey, todayLabel) {
  const findings = [];
  const [curY, curM, curD] = todayKey.split('-').map(Number);
  const todayDate = new Date(curY, curM - 1, curD);

  const rx = new RegExp(DATE_RX.source, DATE_RX.flags);
  let m;
  while ((m = rx.exec(text)) !== null) {
    const raw = m[0];
    let y;
    let mon;
    let day;
    let hasYear = false;

    if (m[1]) {
      y = Number(m[1]);
      mon = Number(m[2]);
      day = Number(m[3]);
      hasYear = true;
    } else if (m[4]) {
      y = curY;
      mon = Number(m[4]);
      day = Number(m[5]);
    } else {
      y = curY;
      mon = Number(m[6]);
      day = Number(m[7]);
    }

    if (!isValidCalendarDate(y, mon, day)) continue;
    let candidate = new Date(y, mon - 1, day);
    const diffDays = Math.round((todayDate - candidate) / DAY_MS);

    if (!hasYear && diffDays > 183) {
      if (!isValidCalendarDate(y + 1, mon, day)) continue;
      candidate = new Date(y + 1, mon - 1, day);
    }

    if (candidate < todayDate) {
      findings.push({
        무엇: `지난 날짜 (${raw})`,
        어디: snippet(text, m.index, raw.length),
        어떻게: `"${raw}"이 오늘(${todayLabel})보다 지난 날짜인지 확인해 줘.`
      });
    }
  }
  return findings;
}

function checkInternalTerms(text) {
  const findings = [];
  const rx = new RegExp(INTERNAL_RX.source, INTERNAL_RX.flags);
  let m;
  while ((m = rx.exec(text)) !== null) {
    findings.push({
      무엇: `사내 표현 (${m[0]})`,
      어디: snippet(text, m.index, m[0].length),
      어떻게: '외부에 나가도 되는 표현인지 확인하고 필요하면 지워 줘.'
    });
  }
  return findings;
}

function runChecks({ text, customer, knownCustomers, todayKey, todayLabel }) {
  return [
    ...checkCustomers(text, customer, knownCustomers),
    ...checkAttachments(text),
    ...checkPlaceholders(text),
    ...checkPastDates(text, todayKey, todayLabel),
    ...checkInternalTerms(text)
  ];
}

module.exports = { runChecks };
