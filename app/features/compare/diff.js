'use strict';
// 줄 단위 비교. 5000줄까지 1초 안에 끝내기 위해 앞뒤 공통 줄 제거 → 고유 줄 앵커(Patience) → Myers 순으로 비교한다.

const MAX_LINES = 5000;
const MAX_D = 1200;

function normalizeLines(text) {
  const out = [];
  let truncated = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const clean = raw.trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    if (out.length >= MAX_LINES) {
      truncated = true;
      break;
    }
    out.push(clean);
  }
  return { lines: out, truncated };
}

function findAnchors(a, aStart, aEnd, b, bStart, bEnd) {
  const countA = new Map();
  for (let i = aStart; i < aEnd; i++) {
    const line = a[i];
    countA.set(line, countA.has(line) ? -1 : i);
  }
  const countB = new Map();
  for (let j = bStart; j < bEnd; j++) {
    const line = b[j];
    if (countA.get(line) >= 0) {
      countB.set(line, countB.has(line) ? -1 : j);
    }
  }
  const pairs = [];
  for (let i = aStart; i < aEnd; i++) {
    const line = a[i];
    if (countA.get(line) === i) {
      const j = countB.get(line);
      if (j !== undefined && j >= 0) pairs.push([i, j]);
    }
  }
  if (!pairs.length) return [];

  // b 위치 기준 최장 증가 부분수열(LIS)
  const tails = [];
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let idx = 0; idx < pairs.length; idx++) {
    const val = pairs[idx][1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < val) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[idx] = tails[lo - 1];
    tails[lo] = idx;
  }
  const anchors = [];
  for (let k = tails[tails.length - 1]; k >= 0; k = prev[k]) anchors.push(pairs[k]);
  anchors.reverse();
  return anchors;
}

function myersOps(a, aStart, aEnd, b, bStart, bEnd) {
  const n = aEnd - aStart;
  const m = bEnd - bStart;
  const max = Math.min(n + m, MAX_D);
  const trace = [];

  // d = 0
  let x0 = 0;
  let y0 = 0;
  while (x0 < n && y0 < m && a[aStart + x0] === b[bStart + y0]) {
    x0 += 1;
    y0 += 1;
  }
  const v0 = new Int32Array(1);
  v0[0] = x0;
  trace.push(v0);

  let foundD = x0 >= n && y0 >= m ? 0 : -1;
  for (let d = 1; d <= max && foundD < 0; d++) {
    const prev = trace[d - 1];
    const cur = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && prev[k - 1 + (d - 1)] < prev[k + 1 + (d - 1)])) {
        x = prev[k + 1 + (d - 1)];
      } else {
        x = prev[k - 1 + (d - 1)] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[aStart + x] === b[bStart + y]) {
        x += 1;
        y += 1;
      }
      cur[k + d] = x;
      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }
    trace.push(cur);
  }

  if (foundD < 0) {
    const ops = [];
    for (let i = aStart; i < aEnd; i++) ops.push({ op: 'del', text: a[i] });
    for (let j = bStart; j < bEnd; j++) ops.push({ op: 'add', text: b[j] });
    return ops;
  }

  const rev = [];
  let x = n;
  let y = m;
  for (let d = foundD; d >= 1; d--) {
    const prev = trace[d - 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && prev[k - 1 + (d - 1)] < prev[k + 1 + (d - 1)]) ? k + 1 : k - 1;
    const prevX = prev[prevK + (d - 1)];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      rev.push({ op: 'eq', text: a[aStart + x - 1] });
      x -= 1;
      y -= 1;
    }
    if (x > prevX) {
      rev.push({ op: 'del', text: a[aStart + prevX] });
      x -= 1;
    } else if (y > prevY) {
      rev.push({ op: 'add', text: b[bStart + prevY] });
      y -= 1;
    }
  }
  while (x > 0 && y > 0) {
    rev.push({ op: 'eq', text: a[aStart + x - 1] });
    x -= 1;
    y -= 1;
  }
  rev.reverse();
  return rev;
}

function diffRange(a, aStart, aEnd, b, bStart, bEnd, out) {
  let as = aStart;
  let ae = aEnd;
  let bs = bStart;
  let be = bEnd;

  while (as < ae && bs < be && a[as] === b[bs]) {
    out.push({ op: 'eq', text: a[as] });
    as += 1;
    bs += 1;
  }
  const suffix = [];
  while (as < ae && bs < be && a[ae - 1] === b[be - 1]) {
    suffix.push({ op: 'eq', text: a[ae - 1] });
    ae -= 1;
    be -= 1;
  }

  if (as === ae) {
    for (let j = bs; j < be; j++) out.push({ op: 'add', text: b[j] });
  } else if (bs === be) {
    for (let i = as; i < ae; i++) out.push({ op: 'del', text: a[i] });
  } else {
    const anchors = findAnchors(a, as, ae, b, bs, be);
    if (anchors.length) {
      let ca = as;
      let cb = bs;
      for (const [ai, bi] of anchors) {
        if (ca < ai || cb < bi) diffRange(a, ca, ai, b, cb, bi, out);
        out.push({ op: 'eq', text: a[ai] });
        ca = ai + 1;
        cb = bi + 1;
      }
      if (ca < ae || cb < be) diffRange(a, ca, ae, b, cb, be, out);
    } else {
      const setB = new Set();
      for (let j = bs; j < be; j++) setB.add(b[j]);
      let overlap = false;
      for (let i = as; i < ae; i++) {
        if (setB.has(a[i])) {
          overlap = true;
          break;
        }
      }
      if (!overlap) {
        for (let i = as; i < ae; i++) out.push({ op: 'del', text: a[i] });
        for (let j = bs; j < be; j++) out.push({ op: 'add', text: b[j] });
      } else {
        for (const op of myersOps(a, as, ae, b, bs, be)) out.push(op);
      }
    }
  }

  for (let i = suffix.length - 1; i >= 0; i--) out.push(suffix[i]);
}

function wordSimilarity(oldLine, newLine) {
  const wa = oldLine.split(' ').filter(Boolean);
  const wb = newLine.split(' ').filter(Boolean);
  const denom = Math.max(wa.length, wb.length);
  if (!denom) return 0;
  const counts = new Map();
  for (const w of wa) counts.set(w, (counts.get(w) || 0) + 1);
  let common = 0;
  for (const w of wb) {
    const c = counts.get(w) || 0;
    if (c > 0) {
      common += 1;
      counts.set(w, c - 1);
    }
  }
  return common / denom;
}

function compareTexts(olderText, newerText) {
  const oldNorm = normalizeLines(olderText);
  const newNorm = normalizeLines(newerText);
  const ops = [];
  diffRange(oldNorm.lines, 0, oldNorm.lines.length, newNorm.lines, 0, newNorm.lines.length, ops);

  const changed = [];
  const added = [];
  const removed = [];

  let i = 0;
  while (i < ops.length) {
    if (ops[i].op === 'eq') {
      i += 1;
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < ops.length && ops[i].op !== 'eq') {
      if (ops[i].op === 'del') dels.push(ops[i].text);
      else adds.push(ops[i].text);
      i += 1;
    }
    const usedAdd = new Set();
    for (const oldLine of dels) {
      let bestIdx = -1;
      let bestScore = 0.5;
      for (let j = 0; j < adds.length; j++) {
        if (usedAdd.has(j)) continue;
        const score = wordSimilarity(oldLine, adds[j]);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = j;
        }
      }
      if (bestIdx >= 0) {
        usedAdd.add(bestIdx);
        changed.push({ 전: oldLine, 후: adds[bestIdx] });
      } else {
        removed.push(oldLine);
      }
    }
    for (let j = 0; j < adds.length; j++) {
      if (!usedAdd.has(j)) added.push(adds[j]);
    }
  }

  return {
    changed,
    added,
    removed,
    truncated: oldNorm.truncated || newNorm.truncated
  };
}

module.exports = { compareTexts, normalizeLines, wordSimilarity, MAX_LINES };
