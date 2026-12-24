'use strict';
// 규격서나 일정표가 새 판으로 오면 무엇이 바뀌었는지 눈으로 찾게 된다.

const { compareTexts, MAX_LINES } = require('./diff');

const LIMIT = 30;

const norm = (s) => String(s || '').trim().toLowerCase();

function feedTime(f) {
  const raw = (f && f.meta && f.meta.date) || (f && f.createdAt) || '';
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : 0;
}

function feedDate(f, ctx) {
  return ctx.days.key((f && f.meta && f.meta.date) || (f && f.createdAt) || '');
}

function findFeed(ref, list, ctx, excludeId = null) {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const direct = ctx.feeds.get(raw);
  if (direct) return direct;

  const key = norm(raw);
  const pool = excludeId ? list.filter((f) => f.id !== excludeId) : list;
  const exact = pool.find((f) => norm(f.title) === key);
  if (exact) return exact;
  const partial = pool.find((f) => norm(f.title).includes(key));
  if (partial) return partial;
  return pool.find((f) => {
    const t = norm(f.title);
    return t && key.includes(t);
  }) || null;
}

function bigrams(s) {
  const clean = norm(s).replace(/\s+/g, '');
  const set = new Set();
  for (let i = 0; i < clean.length - 1; i++) set.add(clean.slice(i, i + 2));
  return set;
}

function titleSimilarity(a, b) {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const wa = new Set(na.split(/\s+/).filter((w) => w.length >= 2 && !/^\d/.test(w)));
  const wb = new Set(nb.split(/\s+/).filter((w) => w.length >= 2 && !/^\d/.test(w)));
  let wordHits = 0;
  for (const w of wa) if (wb.has(w)) wordHits += 1;
  const wordScore = wa.size + wb.size ? (2 * wordHits) / (wa.size + wb.size) : 0;

  const ba = bigrams(na);
  const bb = bigrams(nb);
  let biHits = 0;
  for (const g of ba) if (bb.has(g)) biHits += 1;
  const biScore = ba.size + bb.size ? (2 * biHits) / (ba.size + bb.size) : 0;

  return wordScore * 0.6 + biScore * 0.4;
}

function findPreviousSimilar(newer, list) {
  const newerIdx = list.findIndex((f) => f.id === newer.id);
  const newerT = feedTime(newer);
  const candidates = list.filter((f, idx) => {
    if (f.id === newer.id) return false;
    const t = feedTime(f);
    if (t && newerT && t !== newerT) return t < newerT;
    return newerIdx >= 0 ? idx > newerIdx : true;
  });

  let best = null;
  let bestScore = 0;
  let bestTime = -1;
  for (const cand of candidates) {
    const score = titleSimilarity(newer.title, cand.title);
    const t = feedTime(cand);
    if (score > bestScore || (score > 0 && score === bestScore && t > bestTime)) {
      best = cand;
      bestScore = score;
      bestTime = t;
    }
  }
  return bestScore > 0 ? best : null;
}

module.exports = {
  id: 'compare', label: '자료 비교', on: true, needs: ['feed'],
  about: '자료 두 개에서 바뀐 곳만 골라 줘. "지난번 일정표랑 뭐가 달라?"라고 해 봐.',
  tools: [
    {
      name: 'feed_compare', label: '자료 비교', risk: 'read',
      description: '먹인 자료 두 개에서 달라진 줄을 찾는다("지난번 일정표랑 뭐가 달라?"). 이름을 모르면 feed_search로 먼저 찾는다. newer만 주면 제목이 가장 비슷한 이전 자료와 견준다.',
      parameters: { type: 'object', required: ['newer'], properties: { newer: { type: 'string', description: '새 자료의 id 또는 제목' }, older: { type: 'string', description: '옛 자료의 id 또는 제목' } } },
      async run(args, ctx) {
        const list = ctx.feeds.list({ limit: 200, brief: true }) || [];
        const newerFeed = findFeed(args && args.newer, list, ctx);
        if (!newerFeed) {
          return {
            ok: false,
            verified: false,
            summary: `'${String((args && args.newer) || '').trim()}' 자료를 찾지 못했어. 정확한 제목이나 id로 다시 불러 줘.`
          };
        }

        const olderRef = args && args.older ? String(args.older).trim() : '';
        const olderFeed = olderRef
          ? findFeed(olderRef, list, ctx, newerFeed.id)
          : findPreviousSimilar(newerFeed, list);

        if (!olderFeed) {
          return {
            ok: false,
            verified: false,
            summary: olderRef
              ? `'${olderRef}' 자료를 찾지 못했어. 정확한 제목이나 id로 다시 불러 줘.`
              : `'${newerFeed.title}'와 제목이 비슷한 이전 자료를 찾지 못했어. 비교할 옛 자료를 함께 알려 줘.`
          };
        }

        const diff = compareTexts((ctx.feeds.get(olderFeed.id) || olderFeed).text, (ctx.feeds.get(newerFeed.id) || newerFeed).text);
        const 바뀐줄 = diff.changed.slice(0, LIMIT);
        const 더해진줄 = diff.added.slice(0, LIMIT);
        const 빠진줄 = diff.removed.slice(0, LIMIT);
        const total = diff.changed.length + diff.added.length + diff.removed.length;
        const truncNote = diff.truncated ? ` (${MAX_LINES}줄을 넘어 앞 ${MAX_LINES}줄만 견주었어.)` : '';

        const data = {
          새자료: { id: newerFeed.id, 제목: newerFeed.title, 날짜: feedDate(newerFeed, ctx) },
          옛자료: { id: olderFeed.id, 제목: olderFeed.title, 날짜: feedDate(olderFeed, ctx) },
          글: ctx.quote(
            `${olderFeed.title} → ${newerFeed.title}`,
            JSON.stringify({ 바뀐줄, 더해진줄, 빠진줄 }, null, 2)
          )
        };

        if (!total) {
          return {
            ok: true,
            verified: true,
            summary: `'${olderFeed.title}'와 '${newerFeed.title}'의 내용이 같아.${truncNote}`,
            data
          };
        }

        return {
          ok: true,
          verified: true,
          summary: `'${olderFeed.title}' → '${newerFeed.title}': 바뀐 줄 ${diff.changed.length}개, 더해진 줄 ${diff.added.length}개, 빠진 줄 ${diff.removed.length}개.${truncNote}`,
          data
        };
      }
    }
  ]
};
