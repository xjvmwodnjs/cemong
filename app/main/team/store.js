'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeIssue, isTimestamp, isValidId, DEFAULT_CATEGORIES } = require('./schema');
const { createShelf, readSmall, retry, failure, MAX_BYTES } = require('./shelf');

const WRITE_FAILED = '이슈를 저장하거나 확인하지 못했어. 팀 폴더 상태를 확인한 뒤 목록을 새로 열어 줘.';
const NOT_OWN = '수정할 수 있는 내 이슈를 찾지 못했어. 내가 올린 이슈를 다시 골라 줘.';
const TOO_BIG = '이슈가 너무 커서 저장하지 못했어. 내용을 줄여 줘.';
const NOT_REMOVED = '이슈를 거두지 못했어. 팀 폴더 상태를 확인한 뒤 다시 시도해 줘.';
const TRANSITIONS = { open: '진행 중', waiting: '대기 중', closed: '해결' };
const EDITABLE = ['customer', 'project', 'category', 'severity', 'status', 'title', 'summary', 'nextAction', 'due', 'tags'];

// 다른 작성자의 폴더나 다른 ID의 파일로 옮겨진 이슈는 목록에 내놓지 않는다.
function parseIssue(text, id, authorId) {
  try {
    const item = JSON.parse(text);
    if (item?.schema !== 1 || item.id !== id || item.authorId !== authorId
      || !isTimestamp(item.createdAt) || !isTimestamp(item.updatedAt)
      || (item.status === 'closed' && !isTimestamp(item.closedAt))) return null;
    const { ok, issue } = normalizeIssue(item, {
      author: { id: authorId, name: item.authorName },
      now: new Date(item.updatedAt),
      categories: [item.category]
    });
    if (!ok || issue.status !== item.status || issue.severity !== item.severity) return null;
    return issue;
  } catch {
    return null;
  }
}

// 검색어 매칭 비용을 읽을 때 한 번만 치른다.
const searchable = (issue) => [
  issue.title, issue.summary, issue.nextAction, issue.customer, issue.project, ...issue.tags
].join('\0').toLowerCase();

// 알려진 스키마 필드를 얕게 복사해 structuredClone보다 빠르게 캐시 격리를 지킨다.
function cloneIssue(issue) {
  return {
    ...issue,
    tags: [...issue.tags],
    history: issue.history.map((entry) => ({ ...entry }))
  };
}

// 공유 폴더를 열고 쓸 때 작성자 경계와 캐시를 한 곳에서 관리한다.
function createTeamStore({ dir, author, now = () => new Date(), cacheTtlMs = 0, copyFile }) {
  const shelf = createShelf({ dir, name: 'issues', author, parse: parseIssue, index: searchable, writeFailed: WRITE_FAILED, ttlMs: cacheTtlMs, copyFile });
  const { root } = shelf;

  // 팀 설정이 없는 폴더도 기본 분류로 사용할 수 있다.
  async function config() {
    const defaults = { schema: 1, name: '우리 팀', categories: [...DEFAULT_CATEGORIES], customers: [] };
    try {
      await shelf.checkRoot();
      const file = path.join(root, 'team.json');
      const stat = await retry(() => fs.lstat(file));
      if (!stat.isFile() || stat.size > MAX_BYTES) return defaults;
      const saved = JSON.parse((await readSmall(file))?.text);
      if (saved?.schema !== 1) return defaults;
      const strings = (values, fallback) => Array.isArray(values)
        ? values.filter((value) => typeof value === 'string' && value.trim()) : fallback;
      return {
        ...defaults,
        name: typeof saved.name === 'string' && saved.name.trim() ? saved.name : defaults.name,
        categories: strings(saved.categories, defaults.categories),
        customers: strings(saved.customers, defaults.customers)
      };
    } catch {
      return defaults;
    }
  }

  function list(filters = {}) {
    const { status, customer, severity, query, authorId, limit, offset } = filters || {};
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
    return shelf.pick((issue, text) => (!status || issue.status === status) && (!customer || issue.customer === customer)
      && (!severity || issue.severity === severity) && (!authorId || issue.authorId === authorId)
      && (!needle || text.includes(needle)), cloneIssue, { limit, offset });
  }

  // ID가 겹치면 쓰기 대상으로 사용할 수 있는 본인 이슈를 우선한다.
  async function get(id) {
    if (!isValidId(id)) return null;
    const same = (await shelf.snapshot()).records.filter((rec) => rec.item.id === id).map((rec) => rec.item);
    const item = same.find((issue) => issue.authorId === author?.id) || same[0];
    return item ? cloneIssue(item) : null;
  }

  // 준비된 공유 내용만 본인 폴더에 신규 이슈로 올린다.
  async function share(input) {
    return shelf.mutate(async () => {
      const categories = (await config()).categories;
      const n = normalizeIssue(input, { author, now: typeof now === 'function' ? now() : now, categories });
      if (!n.ok) return failure(n.errors.join(' '));
      if (input?.authorId != null && input.authorId !== author.id) return failure(NOT_OWN);
      const folder = await shelf.ownDir(true);
      if (!folder) return failure(WRITE_FAILED);
      if (await shelf.exists(folder, n.issue.id)) return failure('같은 ID의 이슈가 있어. 목록에서 그 이슈를 골라 수정해 줘.');
      return shelf.save(folder, n.issue, TOO_BIG);
    });
  }

  // ID, 작성자, 생성 시각과 상태 이력은 수정 입력으로 덮어쓸 수 없다.
  // PC 시계가 뒤로 갔더라도 updatedAt이 이전 수정 시각보다 앞서지 않게 지킨다.
  async function update(id, patch) {
    return shelf.mutate(async () => {
      const own = await shelf.own(id);
      if (!own) return failure(NOT_OWN);
      const { item: old } = own;
      const edits = Object.fromEntries(EDITABLE.filter((field) => Object.hasOwn(patch || {}, field))
        .map((field) => [field, patch[field]]));
      const rawDate = typeof now === 'function' ? now() : now;
      const prevMs = Date.parse(old.updatedAt) || 0;
      const date = rawDate.getTime() < prevMs ? new Date(prevMs) : rawDate;
      const categories = Object.hasOwn(edits, 'category') ? (await config()).categories : [old.category];
      const n = normalizeIssue({ ...old, ...edits, updatedAt: date.toISOString() }, { author, now: date, categories });
      if (!n.ok) return failure(n.errors.join(' '));
      if (n.issue.status !== old.status) {
        n.issue.history.push({ at: n.issue.updatedAt, text: '상태 변경: ' + TRANSITIONS[old.status] + ' → ' + TRANSITIONS[n.issue.status] });
      }
      return shelf.save(own.folder, n.issue, TOO_BIG);
    });
  }

  // 삭제도 경로와 파일의 작성자가 모두 본인일 때만 허용한다.
  async function withdraw(id) {
    return shelf.mutate(async () => {
      const own = await shelf.own(id);
      if (!own) return failure(NOT_OWN);
      return await shelf.remove(own) ? { ok: true, verified: true } : failure(NOT_REMOVED);
    }, NOT_REMOVED);
  }

  return { status: shelf.status, config, list, get, share, update, withdraw, drop: shelf.drop, idle: shelf.idle };
}

module.exports = { createTeamStore };
