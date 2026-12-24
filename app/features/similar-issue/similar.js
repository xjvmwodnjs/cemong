'use strict';

const STOP = new Set(['문의', '요청', '관련', '확인', '이슈', '고객']);
const PARTICLE = /[은는이가을를의에로]$/;

function tokenize(text) {
  const out = new Set();
  const raw = String(text || '').toLowerCase().replace(/[^0-9a-z가-힣]+/g, ' ').trim();
  if (!raw) return out;
  for (const token of raw.split(/\s+/)) {
    const word = token.length >= 3 ? token.replace(PARTICLE, '') : token;
    if (word.length < 2 || STOP.has(word)) continue;
    out.add(word);
  }
  return out;
}

function issueWords(issue) {
  return tokenize(`${issue?.title || ''} ${issue?.summary || ''}`);
}

function similarity(wordsA, wordsB) {
  const minSize = Math.min(wordsA.size, wordsB.size);
  if (minSize < 2) return { score: 0, overlap: 0 };
  const [small, large] = wordsA.size <= wordsB.size ? [wordsA, wordsB] : [wordsB, wordsA];
  let overlap = 0;
  for (const w of small) if (large.has(w)) overlap += 1;
  return { score: overlap / minSize, overlap };
}

function findSimilar(target, issues, limit = 3) {
  if (!target || !Array.isArray(issues) || !issues.length) return [];
  const base = issueWords(target);
  if (base.size < 2) return [];
  const scored = [];
  for (const issue of issues) {
    if (!issue || issue.id === target.id) continue;
    const { score, overlap } = similarity(base, issueWords(issue));
    if (score >= 0.4 && overlap >= 2) scored.push({ issue, score, overlap });
  }
  scored.sort((a, b) => b.score - a.score || b.overlap - a.overlap);
  return scored.slice(0, limit).map((x) => x.issue);
}

module.exports = { tokenize, issueWords, similarity, findSimilar };
