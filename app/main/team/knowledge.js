'use strict';

const { randomUUID } = require('node:crypto');
const { isValidId, isTimestamp } = require('./schema');
const { redact, privateError } = require('./redact');
const { openShelf } = require('./shelf-api');
const { failure } = require('./shelf-view');

const WRITE_FAILED = '팀 지식을 저장하거나 확인하지 못했어. 연결 상태를 확인한 뒤 다시 시도해 줘.';
const NOT_OWN = '거둘 수 있는 내 팀 지식을 찾지 못했어. 내가 올린 항목을 다시 확인해 줘.';
const NOT_REMOVED = '팀 지식을 거두지 못했어. 연결 상태를 확인한 뒤 다시 시도해 줘.';

// UTF-16 서로게이트 중간을 자르지 않고 문자열 길이를 제한한다.
function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (limit === undefined || trimmed.length <= limit) return trimmed;
  return trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}

// 다른 작성자 폴더나 다른 파일 이름으로 옮겨진 지식 파일은 건너뛴다.
function parseEntry(text, id, authorId) {
  try {
    const raw = JSON.parse(text);
    if (raw?.schema !== 1 || raw.id !== id || raw.authorId !== authorId
      || !isTimestamp(raw.createdAt) || !isTimestamp(raw.updatedAt)) return null;
    const title = cleanText(raw.title, 100);
    const body = cleanText(raw.body, 4000);
    if (!title || !body) return null;
    const tags = Array.isArray(raw.tags)
      ? raw.tags.slice(0, 10).map((tag) => cleanText(tag, 30)).filter(Boolean)
      : [];
    return {
      schema: 1,
      id,
      authorId,
      authorName: cleanText(raw.authorName, 60),
      title,
      body,
      tags,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
  } catch {
    return null;
  }
}

// 검색 문자열을 읽을 때 한 번만 만든다.
const searchable = (entry) => [entry.title, entry.body, entry.authorName, ...entry.tags].join(' ').toLowerCase();
const cloneEntry = (entry) => ({ ...entry, tags: [...entry.tags] });

// 팀 공유 폴더(dir)의 knowledge/<작성자id>/<id>.json이나 저장 서버(call, root)의 게시판에 둔다.
function createKnowledge({ dir, call, root: place, author, now = () => new Date(), redactPatterns = [], cacheTtlMs = 0, copyFile }) {
  const shelf = openShelf({ dir, call, root: place, name: 'knowledge', author, parse: parseEntry, index: searchable, writeFailed: WRITE_FAILED, ttlMs: cacheTtlMs, copyFile });
  const { root } = shelf;

  // 정책의 추가 가림 규칙을 함수 또는 배열 어느 쪽으로 넘겨도 최신 값을 읽는다.
  function extraPatterns() {
    const patterns = typeof redactPatterns === 'function' ? redactPatterns() : redactPatterns;
    return Array.isArray(patterns) ? patterns : [];
  }

  // 저장 전 민감 정보를 가린 뒤 허용된 필드만 정규화해 미리보기와 저장본을 일치시킨다.
  function prepare(input) {
    const src = input || {};
    const errors = [];
    const counts = new Map();
    const options = { extraPatterns: extraPatterns() };
    const mask = (value) => {
      if (typeof value !== 'string') return '';
      const result = redact(value, options);
      for (const { type, count } of result.hits) counts.set(type, (counts.get(type) || 0) + count);
      return result.text;
    };

    const id = Object.hasOwn(src, 'id') ? src.id : randomUUID();
    const dateValue = typeof now === 'function' ? now() : now;
    const stamp = (dateValue instanceof Date ? dateValue : new Date(dateValue)).toISOString();
    const title = cleanText(mask(src.title), 100);
    const body = cleanText(mask(src.body ?? src.content ?? src.text), 4000);
    const tags = Array.isArray(src.tags)
      ? src.tags.slice(0, 10).map((tag) => cleanText(mask(tag), 30)).filter(Boolean)
      : [];

    if (!isValidId(id)) errors.push('지식 ID가 올바르지 않아. 새로 만들어 줘.');
    if (!isValidId(author?.id)) errors.push('작성자 ID가 올바르지 않아. 사용자 설정을 확인해 줘.');
    if (Object.hasOwn(src, 'authorId') && (!isValidId(src.authorId) || src.authorId !== author?.id)) {
      errors.push('작성자 ID가 일치하지 않아.');
    }
    if (privateError(title, body)) errors.push(privateError(title, body));
    if (!title) errors.push('제목이 비어 있어. 팀 지식 제목을 적어 줘.');
    if (!body) errors.push('내용이 비어 있어. 공유할 내용을 적어 줘.');
    if (src.createdAt != null && !isTimestamp(src.createdAt)) errors.push('만든 시각이 올바르지 않아.');

    const item = {
      schema: 1,
      id,
      authorId: author?.id,
      authorName: cleanText(mask(author?.name || ''), 60),
      title,
      body,
      tags,
      createdAt: isTimestamp(src.createdAt) ? src.createdAt : stamp,
      updatedAt: isTimestamp(src.updatedAt) ? src.updatedAt : stamp,
    };

    return {
      ok: errors.length === 0,
      item,
      errors,
      hits: Array.from(counts, ([type, count]) => ({ type, count })),
      dir: root,
    };
  }

  // 검색어와 작성자 조건에 맞는 팀 지식 목록.
  function list(filters = {}) {
    const { query, authorId, limit, offset } = filters || {};
    const words = typeof query === 'string' ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    return shelf.pick((entry, text) => (!authorId || entry.authorId === authorId) && words.every((word) => text.includes(word)), cloneEntry, { limit, offset });
  }

  // 준비된 팀 지식을 본인 폴더에만 저장하고 재읽기로 검증한다.
  async function share(prepared) {
    return shelf.mutate(async () => {
      if (prepared?.ok === false) {
        return failure((prepared.errors || []).join(' ') || '공유할 내용을 다시 확인해 줘.');
      }
      const raw = prepared && Object.hasOwn(prepared, 'item') ? prepared.item : prepared;
      if (raw?.authorId != null && raw.authorId !== author?.id) return failure(NOT_OWN);
      const p = prepare(raw);
      if (!p.ok) return failure(p.errors.join(' '));
      const folder = await shelf.ownDir(true);
      if (!folder) return failure(WRITE_FAILED);
      if (await shelf.exists(folder, p.item.id)) return failure('같은 ID의 팀 지식이 이미 있어.');
      const saved = await shelf.save(folder, p.item, '내용이 너무 커서 저장하지 못했어. 길이를 줄여 줘.');
      return saved.ok ? { ...saved, item: p.item } : saved;
    });
  }

  // 본인 폴더의 실제 파일을 직접 확인해 소유자만 삭제할 수 있게 한다.
  function withdraw(id) {
    return shelf.mutate(async () => {
      const own = await shelf.own(id);
      if (!own) return failure(NOT_OWN);
      return await shelf.remove(own) ? { ok: true, verified: true } : failure(NOT_REMOVED);
    }, NOT_REMOVED);
  }

  return { dir: root, status: shelf.status, prepare, share, list, withdraw, drop: shelf.drop, idle: shelf.idle };
}

module.exports = { createKnowledge };
