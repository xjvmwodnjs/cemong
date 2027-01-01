'use strict';

const { redact } = require('../team/redact');
const { localDay } = require('../localTime');
const { clean } = require('../privacy/clean');
const { isPrivate } = require('../privacy/intake');

const KINDS = Object.freeze(['preference', 'style', 'fact', 'skill', 'work']);
const SECRET_TYPES = new Set(['비밀번호', '토큰', '주민번호', '카드번호']);
const MAX_WORK = 1000;
const ALWAYS_PER_KIND = 4;

// 한국어 문장에서 조사가 붙은 단어의 어간을 함께 뽑아 검색 누락을 줄인다.
const PARTICLES = [
  '에서는', '에서도', '에서의', '에게는', '에게도', '한테서', '으로도', '으로는',
  '에서', '에게', '한테', '부터', '까지', '으로', '처럼', '보다', '하고', '이랑',
  '에도', '에는', '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만', '랑',
];
const STOPWORDS = new Set([
  '이것', '저것', '그것', '여기', '저기', '거기', '어떻게', '무엇', '뭔가', '관련', '대해',
  '알려줘', '해줘', '줘요', '지금', '오늘', '내일', '어제', '이번', '있어', '없어', '해서',
  '하는', '합니다', '입니다', '그리고', '하지만', '그래서', '그냥', '다시', '확인',
]);

// "내 담당 고객은 …"처럼 나에게 하나뿐인 것. 바뀌면 옛것을 남기지 않고 갈아 끼운다. 남의 이야기("고객A는 …")는 여러 개일 수 있어 그대로 쌓는다.
const MINE = /^(?:내|제|나의|저의|사용자의|우리\s*(?:팀|파트|그룹)(?:의)?)\s*(.{2,16}?)(?:은|는|이|가)\s+\S/;
const CORE = /^(?:나는|난|저는|전|내|제|나의|저의|사용자(?:는|의)|우리\s*(?:팀|파트|그룹))\s*\S/; // 무슨 말을 하든 알고 있으면 좋은 것
const subjectOf = (text) => { const m = MINE.exec(String(text || '').trim()); return m ? m[1].replace(/\s+/g, '') : ''; };

// UTF-16 서로게이트 중간을 자르지 않고 길이를 제한한다.
function clipText(value, limit) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (limit === undefined || trimmed.length <= limit) return trimmed;
  return trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}

// 공백과 대소문자만 다른 같은 기억을 중복으로 쌓지 않게 정규화한다.
function normKey(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// 주입된 시계를 ISO 문자열로 바꾼다.
function toIso(now) {
  const value = typeof now === 'function' ? now() : now;
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

// 한국어 2글자 단어와 조사가 붙은 표현까지 검색어로 추출한다.
function extractTerms(text) {
  const raw = String(text || '').match(/[가-힣A-Za-z0-9_-]{2,}/g) || [];
  const terms = [];
  const seen = new Set();
  const push = (word) => {
    const clean = word.trim();
    const key = clean.toLowerCase();
    if ([...clean].length < 2 || STOPWORDS.has(key) || seen.has(key)) return;
    seen.add(key);
    terms.push(clean);
  };
  for (const token of raw) {
    push(token);
    if (/[가-힣]/.test(token)) {
      for (const suffix of PARTICLES) {
        if (token.endsWith(suffix) && [...token].length - [...suffix].length >= 2) {
          push(token.slice(0, -suffix.length));
          break;
        }
      }
    }
    if (terms.length >= 16) break;
  }
  return terms;
}

// 시스템 프롬프트에 넣기 좋은 한 줄 형식으로 바꾼다.
function formatMemory(item) {
  if (item.kind === 'preference') return `[취향] ${item.text}`;
  if (item.kind === 'style') return `[스타일] ${item.text}`;
  if (item.kind === 'skill') return `[절차: ${item.title}] ${item.text}`;
  if (item.kind === 'work') return `[이력 ${localDay(item.createdAt)}] ${item.text}`;
  return `[사실] ${item.text}`;
}

// 비밀번호·토큰처럼 민감한 값이 섞였는지 team/redact 규칙으로 확인한다.
function hasSecret(text) {
  const { hits } = redact(text);
  return hits.some((hit) => SECRET_TYPES.has(hit.type));
}

// LLM 호출 없이 규칙과 FTS5/LIKE만으로 개인 기억을 저장하고 불러온다.
function createMemory({ store, now = () => new Date(), maxWork = MAX_WORK }) {
  // 같은 내용(또는 같은 절차 이름)이면 새로 만들지 않고 갱신한다.
  function save({ kind = 'fact', text, title = '' } = {}) {
    const resolved = kind === 'user' ? 'fact' : kind;
    if (!KINDS.includes(resolved)) {
      return { ok: false, error: `지원하지 않는 기억 종류야: ${kind}` };
    }
    // 저장될 모습(이름과 번호를 뺀 글)으로 바꿔 놓고 견줘야 같은 기억이 두 번 쌓이지 않는다.
    const strip = (v) => clean(v, store.privacy?.options()).text;
    const givenTitle = clipText(String(title ?? ''), 80);
    const givenText = clipText(String(text ?? ''), resolved === 'skill' ? 2000 : 500);
    if (!givenText) return { ok: false, error: '기억할 내용이 비어 있어.' };
    if (isPrivate({ title: givenTitle, text: givenText })) return { ok: false, rejected: true, error: '급여·인사·건강·가족 같은 사적인 일은 기억에 저장하지 않아.' };
    if (resolved === 'skill' && !givenTitle) {
      return { ok: false, error: '업무 절차(skill)에는 이름이 필요해.' };
    }
    if (hasSecret(`${givenTitle}\n${givenText}`)) {
      return { ok: false, rejected: true, error: '비밀번호나 토큰 같은 민감한 정보는 기억에 저장하지 않아.' };
    }
    const cleanTitle = strip(givenTitle);
    const cleanText = strip(givenText);

    const stamp = toIso(now);
    const existing = store.memories.list({ kind: resolved });
    const match = resolved === 'skill'
      ? existing.find((item) => normKey(item.title) === normKey(cleanTitle))
      : existing.find((item) => normKey(item.text) === normKey(cleanText) && normKey(item.title) === normKey(cleanTitle));
    const about = resolved === 'fact' && !match ? subjectOf(cleanText) : '';
    const old = about ? existing.find((item) => subjectOf(item.text) === about) : null;
    if (old) return { ok: true, updated: true, replaced: old.text, item: store.memories.update(old.id, { title: cleanTitle, text: cleanText, updatedAt: stamp }) };

    if (match) {
      const updated = store.memories.update(match.id, {
        title: cleanTitle,
        text: cleanText,
        updatedAt: stamp,
      });
      return { ok: true, updated: true, item: updated };
    }

    const item = store.memories.add({
      kind: resolved,
      title: cleanTitle,
      text: cleanText,
      createdAt: stamp,
      updatedAt: stamp,
    });
    if (resolved === 'work') store.memories.prune('work', maxWork);
    return { ok: true, updated: false, item };
  }

  // 화면에서 한 줄을 고친다. 넣을 때와 같은 것을 막는다.
  function revise(id, text) {
    const item = store.memories.get(id);
    if (!item) return { ok: false, error: '그 기억은 이미 없어.' };
    const given = clipText(String(text ?? ''), item.kind === 'skill' ? 2000 : 500);
    if (!given) return { ok: false, error: '기억할 내용이 비어 있어.' };
    if (isPrivate({ title: item.title, text: given })) return { ok: false, rejected: true, error: '급여·인사·건강·가족 같은 사적인 일은 기억에 저장하지 않아.' };
    if (hasSecret(given)) return { ok: false, rejected: true, error: '비밀번호나 토큰 같은 민감한 정보는 기억에 저장하지 않아.' };
    return { ok: true, item: store.memories.update(id, { title: item.title, text: clean(given, store.privacy?.options()).text, updatedAt: toIso(now) }) };
  }

  // 여러 검색어에서 점수가 높은 기억을 골라낸다(3자 이상 FTS5, 2자 LIKE).
  function search({ query = '', kind, kinds, limit = 20 } = {}) {
    const clean = String(query || '').trim();
    const resolvedKind = kind === 'user' ? 'fact' : kind;
    if (!clean) return list({ kind: resolvedKind, kinds, limit });

    const terms = extractTerms(clean);
    const queries = terms.length ? [clean, ...terms.filter((t) => t.toLowerCase() !== clean.toLowerCase())] : [clean];
    const scored = new Map();

    for (const term of queries) {
      const rows = store.memories.list({ query: term, kind: resolvedKind, kinds, limit: Math.max(limit * 2, 20) });
      const lower = term.toLowerCase();
      for (const row of rows) {
        const entry = scored.get(row.id) || { item: row, score: 0 };
        entry.score += term === clean ? 2 : 1;
        if (row.title && row.title.toLowerCase().includes(lower)) entry.score += 1;
        scored.set(row.id, entry);
      }
    }

    return [...scored.values()]
      .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt))
      .slice(0, limit)
      .map((entry) => entry.item);
  }

  // preference/style은 최근 것을 조금 항상 넣고, 나머지는 지금 말과 관련 있는 것만 길이 상한 안에서 고른다.
  function recall({ text = '', limitChars = 1500 } = {}) {
    const budget = Math.max(0, Math.floor(Number(limitChars) || 0));
    if (budget <= 0) return [];

    const prefs = store.memories.list({ kind: 'preference', limit: ALWAYS_PER_KIND });
    const styles = store.memories.list({ kind: 'style', limit: ALWAYS_PER_KIND });
    const always = [];
    for (let i = 0; i < ALWAYS_PER_KIND; i += 1) {
      if (prefs[i]) always.push(prefs[i]);
      if (styles[i]) always.push(styles[i]);
    }

    const terms = extractTerms(text);
    const scored = new Map();
    for (const term of terms) {
      const rows = store.memories.list({ query: term, kinds: ['fact', 'skill', 'work'], limit: 20 });
      const lower = term.toLowerCase();
      for (const row of rows) {
        const entry = scored.get(row.id) || { item: row, score: 0 };
        entry.score += 1;
        if (row.title && row.title.toLowerCase().includes(lower)) entry.score += 1;
        scored.set(row.id, entry);
      }
    }
    const relevant = [...scored.values()]
      .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt))
      .map((entry) => entry.item);

    const lines = [];
    const seenIds = new Set();
    let used = 0;

    // 지정한 글자 예산 안에서 항목을 채워 총 길이가 상한을 넘지 않게 한다.
    const appendWithin = (items, maxChars) => {
      for (const item of items) {
        if (seenIds.has(item.id)) continue;
        const sep = lines.length ? 1 : 0;
        const remain = maxChars - used - sep;
        if (remain < 12) break;
        const formatted = formatMemory(item);
        const line = formatted.length <= remain
          ? formatted
          : (remain >= 24 ? `${clipText(formatted, remain - 3)}...` : null);
        if (!line) continue;
        lines.push(line);
        seenIds.add(item.id);
        used += sep + line.length;
      }
    };

    const alwaysCap = relevant.length
      ? Math.min(budget, Math.max(Math.min(budget, 200), Math.floor(budget * 0.45)))
      : budget;
    appendWithin(always, alwaysCap);
    appendWithin(relevant, budget);
    appendWithin(store.memories.list({ kind: 'fact', limit: 40 }).filter((item) => CORE.test(item.text)).slice(0, ALWAYS_PER_KIND), budget); // 남는 자리에 나와 내 일
    return lines;
  }

  // 할 일 완료나 이슈 공유 때 코드가 직접 업무 이력을 남긴다.
  function logWork({ text, ref } = {}) {
    const cleanText = clipText(String(text ?? ''), 500);
    if (!cleanText) return { ok: false, error: '업무 이력 내용이 비어 있어.' };
    const cleanRef = ref != null && String(ref).trim() ? clipText(String(ref), 200) : null;
    if (cleanRef) {
      const existing = store.memories.findByRef(cleanRef, 'work');
      if (existing) return { ok: true, duplicate: true, item: existing };
    }
    const safeText = hasSecret(cleanText) ? redact(cleanText).text : cleanText;
    const stamp = toIso(now);
    const item = store.memories.add({
      kind: 'work',
      text: safeText,
      ref: cleanRef,
      createdAt: stamp,
      updatedAt: stamp,
    });
    store.memories.prune('work', maxWork);
    return { ok: true, duplicate: false, item };
  }

  // 종류·기간·검색어로 기억 목록을 조회한다.
  function list({ kind, kinds, query = '', days, limit } = {}) {
    const resolvedKind = kind === 'user' ? 'fact' : kind;
    let since;
    if (typeof days === 'number' && Number.isFinite(days) && days > 0) {
      const current = new Date(toIso(now));
      since = new Date(current.getTime() - days * 86400000).toISOString();
    }
    return store.memories.list({
      kind: resolvedKind,
      kinds,
      query: String(query || '').trim(),
      since,
      limit,
    });
  }

  // ID로 기억을 지운다.
  function remove(id) {
    return store.memories.remove(id);
  }

  // ID로 기억 한 건을 가져온다.
  function get(id) {
    return store.memories.get(id);
  }

  return { save, revise, recall, logWork, list, search, get, remove };
}

module.exports = { createMemory, KINDS, extractTerms };
