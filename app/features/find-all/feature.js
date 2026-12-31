'use strict';
// 어디에 적었는지 모를 때 자료, 할 일, 이슈를 하나씩 뒤지게 된다.

const LIMIT = 5;
const RADIUS = 80;

const norm = (s) => String(s || '').toLowerCase();

function extractWords(query) {
  const seen = new Set();
  const words = [];
  for (const raw of String(query || '').trim().split(/\s+/)) {
    const clean = raw.trim();
    if ([...clean].length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(clean);
  }
  return words;
}

function countHits(haystack, lowerWords) {
  const text = norm(haystack);
  let hits = 0;
  for (const w of lowerWords) {
    if (text.includes(w)) hits += 1;
  }
  return hits;
}

function snippetAround(text, lowerWords) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  let best = -1;
  let matchLen = 0;
  for (const w of lowerWords) {
    const idx = lower.indexOf(w);
    if (idx >= 0 && (best < 0 || idx < best)) {
      best = idx;
      matchLen = w.length;
    }
  }
  if (best < 0) return raw.slice(0, RADIUS * 2);
  const start = Math.max(0, best - RADIUS);
  const end = Math.min(raw.length, best + matchLen + RADIUS);
  return raw.slice(start, end);
}

function parseTime(value) {
  if (!value) return 0;
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : 0;
}

function rankAndPick(rows, wordCount) {
  return rows
    .sort((a, b) => {
      const aAll = a.hits === wordCount ? 1 : 0;
      const bAll = b.hits === wordCount ? 1 : 0;
      if (bAll !== aAll) return bAll - aAll;
      if (b.hits !== a.hits) return b.hits - a.hits;
      return b.time - a.time;
    })
    .slice(0, LIMIT)
    .map(({ item }) => item);
}

module.exports = {
  id: 'find-all', label: '한 번에 찾기', on: true, needs: [],
  asks: ['고객A 관련 자료를 한 번에 찾아 줘', '지난번에 넣은 자료나 관련 이슈 찾아 줘'], menu: true,
  about: '어디에 있는지 몰라도 자료, 할 일, 이슈, 기억에서 한 번에 찾아 줘.',
  tools: [
    {
      name: 'find_everywhere', label: '한 번에 찾기', risk: 'read',
      description: '무엇이 어디 있는지 모를 때 자료, 할 일, 팀 이슈, 팀 지식, 기억을 한 번에 찾는다("수율 얘기 어디 있었지?", "그때 그 일정 메일"). 어느 곳인지 분명하면 그곳의 도구를 쓴다.',
      parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string', description: '찾을 낱말. 두세 개까지 띄어 쓴다' } } },
      async run(args, ctx) {
        const words = extractWords(args && args.query);
        if (!words.length) {
          return {
            ok: false,
            verified: false,
            summary: '두 글자 이상인 낱말을 하나 이상 적어 다시 불러 줘.'
          };
        }
        const lowerWords = words.map((w) => w.toLowerCase());

        // 1. 자료 (feeds)
        let feeds = [];
        try {
          const seen = new Map();
          for (const word of words) {
            const list = ctx.feeds.list({ query: word, limit: 50 }) || [];
            for (const f of list) {
              if (f && f.id !== undefined && !seen.has(f.id)) seen.set(f.id, f);
            }
          }
          const rows = [];
          for (const f of seen.values()) {
            const hay = [f.title, f.text, f.source, f.meta && f.meta.from].filter(Boolean).join('\n');
            const hits = countHits(hay, lowerWords);
            if (!hits) continue;
            const rawDate = (f.meta && f.meta.date) || f.createdAt || '';
            const title = String(f.title || '자료');
            const snippet = snippetAround(f.text || title, lowerWords);
            rows.push({
              hits,
              time: parseTime(rawDate),
              item: {
                곳: '자료',
                id: f.id,
                제목: title,
                날짜: ctx.days.key(rawDate),
                글: ctx.quote(title, snippet)
              }
            });
          }
          feeds = rankAndPick(rows, words.length);
        } catch {
          feeds = [];
        }

        // 2. 할 일 (todos)
        let todos = [];
        try {
          const list = ctx.todos.list({}) || [];
          const rows = [];
          for (const t of list) {
            const hay = [t.title, t.note, t.customer].filter(Boolean).join('\n');
            const hits = countHits(hay, lowerWords);
            if (!hits) continue;
            const rawDate = t.due || t.doneAt || t.createdAt || '';
            const body = [t.note, t.customer, t.title].filter(Boolean).join(' · ');
            rows.push({
              hits,
              time: parseTime(t.createdAt || rawDate),
              item: {
                곳: '할 일',
                id: t.id,
                제목: String(t.title || ''),
                날짜: ctx.days.key(rawDate),
                글: snippetAround(body, lowerWords)
              }
            });
          }
          todos = rankAndPick(rows, words.length);
        } catch {
          todos = [];
        }

        // 3. 팀 이슈 (issues)
        let issues = [];
        try {
          const list = (await ctx.team.issues({})) || [];
          const rows = [];
          for (const i of list) {
            const tags = Array.isArray(i.tags) ? i.tags.join(' ') : '';
            const hay = [i.title, i.summary, i.customer, i.nextAction, tags].filter(Boolean).join('\n');
            const hits = countHits(hay, lowerWords);
            if (!hits) continue;
            const rawDate = i.updatedAt || i.createdAt || i.due || '';
            const title = String(i.title || '이슈');
            const body = [i.summary, i.nextAction, i.customer].filter(Boolean).join(' / ') || title;
            rows.push({
              hits,
              time: parseTime(rawDate),
              item: {
                곳: '이슈',
                id: i.id,
                제목: title,
                날짜: ctx.days.key(rawDate),
                글: ctx.quote(title, snippetAround(body, lowerWords))
              }
            });
          }
          issues = rankAndPick(rows, words.length);
        } catch {
          issues = [];
        }

        // 4. 팀 지식 (knowledge)
        let knowledge = [];
        try {
          const seen = new Map();
          for (const word of words) {
            const list = (await ctx.team.knowledge(word)) || [];
            for (const k of list) {
              if (k && k.id !== undefined && !seen.has(k.id)) seen.set(k.id, k);
            }
          }
          const rows = [];
          for (const k of seen.values()) {
            const hay = [k.title, k.body].filter(Boolean).join('\n');
            const hits = countHits(hay, lowerWords);
            if (!hits) continue;
            const rawDate = k.updatedAt || k.createdAt || '';
            const title = String(k.title || '팀 지식');
            rows.push({
              hits,
              time: parseTime(rawDate),
              item: {
                곳: '팀 지식',
                id: k.id,
                제목: title,
                날짜: ctx.days.key(rawDate),
                글: ctx.quote(title, snippetAround(k.body || title, lowerWords))
              }
            });
          }
          knowledge = rankAndPick(rows, words.length);
        } catch {
          knowledge = [];
        }

        // 5. 기억 (memories)
        let memories = [];
        try {
          const seen = new Map();
          for (const word of words) {
            const list = ctx.memory.search({ query: word, limit: 20 }) || [];
            for (const m of list) {
              if (m && m.id !== undefined && !seen.has(m.id)) seen.set(m.id, m);
            }
          }
          const rows = [];
          for (const m of seen.values()) {
            const hay = [m.title, m.text].filter(Boolean).join('\n');
            const hits = countHits(hay, lowerWords);
            if (!hits) continue;
            const rawDate = m.createdAt || '';
            const title = String(m.title || m.kind || '기억');
            rows.push({
              hits,
              time: parseTime(rawDate),
              item: {
                곳: '기억',
                id: m.id,
                제목: title,
                날짜: ctx.days.key(rawDate),
                글: snippetAround(m.text || title, lowerWords)
              }
            });
          }
          memories = rankAndPick(rows, words.length);
        } catch {
          memories = [];
        }

        const total = feeds.length + todos.length + issues.length + knowledge.length + memories.length;
        const data = { 자료: feeds, 할일: todos, 이슈: issues, 팀지식: knowledge, 기억: memories };
        if (!total) {
          return {
            ok: true,
            verified: true,
            summary: `'${words.join(' ')}'와 맞는 결과가 없어. 다른 낱말로 찾아봐.`,
            data
          };
        }
        return {
          ok: true,
          verified: true,
          summary: `자료 ${feeds.length}건, 할 일 ${todos.length}건, 이슈 ${issues.length}건, 팀 지식 ${knowledge.length}건, 기억 ${memories.length}건 찾았어.`,
          data
        };
      }
    }
  ]
};
