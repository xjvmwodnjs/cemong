'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { normalizeIssue, isValidId, isTimestamp, DEFAULT_CATEGORIES } = require('./schema');

const MAX_BYTES = 256 * 1024;
const READERS = 8;
const YIELD_EVERY = 64;
const CLONE_CHUNK = 250;
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EAGAIN', 'EMFILE', 'ENFILE']);
const DISCONNECTED = '팀 폴더에 연결하지 못했어. 공유 폴더 연결과 접근 권한을 확인해 줘.';
const WRITE_FAILED = '이슈를 저장하거나 확인하지 못했어. 팀 폴더 상태를 확인한 뒤 목록을 새로 열어 줘.';
const NOT_OWN = '수정할 수 있는 내 이슈를 찾지 못했어. 내가 올린 이슈를 다시 골라 줘.';
const TRANSITIONS = { open: '진행 중', waiting: '대기 중', closed: '해결' };
const EDITABLE = ['customer', 'project', 'category', 'severity', 'status', 'title', 'summary', 'nextAction', 'due', 'tags'];

// 대량 처리 도중 이벤트 루프를 양보해 메인 화면이 멈추지 않게 한다.
const yieldLoop = () => new Promise((resolve) => setImmediate(resolve));

// 폴더가 잠깐 잠겼을 때만 짧게 재시도한다.
async function retry(run) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt === 3 || !RETRY_CODES.has(error.code)) throw error;
      await delay(20 * (attempt + 1));
    }
  }
}

// 목록을 열다가 파일이 삭제되는 일은 공유 폴더에서 정상적으로 생긴다.
async function optional(run) {
  try {
    return await run();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

// 하위 폴더의 링크가 설정된 공유 폴더 밖을 가리킬 수 있다.
async function directory(dir) {
  const stat = await optional(() => retry(() => fs.lstat(dir)));
  if (stat && !stat.isDirectory()) throw new Error('팀 폴더의 구조가 올바르지 않아.');
  return Boolean(stat);
}

// 파일이 확인 직후 커져도 한도를 넘겨 읽지 않는다.
async function readSmall(file) {
  return retry(async () => {
    const handle = await fs.open(file, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) return null;
      const buffer = Buffer.alloc(stat.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== stat.size) return null;
      return { stat, text: buffer.toString('utf8', 0, offset) };
    } finally {
      await handle.close();
    }
  });
}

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

// 검색어 매칭과 정렬 비용을 스캔 시 한 번만 계산해 캐시에 둔다.
function indexIssue(issue) {
  if (!issue) return { issue: null, updatedAtMs: 0, searchText: '' };
  const searchText = [
    issue.title, issue.summary, issue.nextAction, issue.customer, issue.project, ...issue.tags
  ].join('\0').toLowerCase();
  return { issue, updatedAtMs: Date.parse(issue.updatedAt) || 0, searchText };
}

// 알려진 스키마 필드를 얕게 복사해 structuredClone보다 빠르게 캐시 격리를 지킨다.
function cloneIssue(issue) {
  return {
    ...issue,
    tags: [...issue.tags],
    history: issue.history.map((entry) => ({ ...entry }))
  };
}

// 호출부에서 바로 표시할 수 있게 성공 여부와 확인 결과를 함께 반환한다.
function failure(error) {
  return { ok: false, verified: false, error };
}

// 공유 폴더를 열고 쓸 때 작성자 경계와 캐시를 한 곳에서 관리한다.
function createTeamStore({ dir, author, now = () => new Date(), cacheTtlMs = 0 }) {
  const root = dir ? path.resolve(dir) : null;
  const issuesDir = root && path.join(root, 'issues');
  const cache = new Map();
  let scanning;
  let lastSnap = null;
  let lastSnapAt = 0;
  let pending = Promise.resolve();

  // 공유 루트는 연결된 폴더여야 하므로 저장 시에도 새로 만들지 않는다.
  async function checkRoot() {
    if (!root || !(await retry(() => fs.stat(root))).isDirectory()) throw new Error(DISCONNECTED);
  }

  // 팀 설정이 없는 폴더도 기본 분류로 사용할 수 있다.
  async function config() {
    const defaults = { schema: 1, name: '우리 팀', categories: [...DEFAULT_CATEGORIES], customers: [] };
    try {
      await checkRoot();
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

  // 파일의 수정 시각·변경 시각·크기가 같을 때 기존 파싱 결과를 재사용한다.
  async function readEntry({ file, authorId, id }, nextCache) {
    const stat = await optional(() => retry(() => fs.lstat(file)));
    if (!stat) return { record: null, broken: false };
    if (!stat.isFile()) return { record: null, broken: true };
    if (stat.size > MAX_BYTES) return { record: null, broken: false };
    let entry = cache.get(file);
    if (!entry || entry.mtime !== stat.mtimeMs || entry.ctime !== stat.ctimeMs || entry.size !== stat.size) {
      const data = await optional(() => readSmall(file));
      if (!data) return { record: null, broken: false };
      const parsed = parseIssue(data.text, id, authorId);
      entry = {
        mtime: data.stat.mtimeMs,
        ctime: data.stat.ctimeMs,
        size: data.stat.size,
        ...indexIssue(parsed)
      };
    }
    nextCache.set(file, entry);
    return { record: entry.issue ? entry : null, broken: !entry.issue };
  }

  // 작성자 폴더 목록을 제한된 병렬도로 나눠 읽어 120명 규모에서도 공유 폴더 왕복을 줄인다.
  async function collectFiles() {
    const files = [];
    let broken = 0;
    if (!(await directory(issuesDir))) return { files, broken };
    const authors = (await retry(() => fs.readdir(issuesDir, { withFileTypes: true })))
      .filter((folder) => folder.isDirectory() && isValidId(folder.name));
    let dirIndex = 0;
    const dirWorkers = Array.from({ length: Math.min(authors.length, READERS) }, async () => {
      while (dirIndex < authors.length) {
        const folder = authors[dirIndex++];
        const authorDir = path.join(issuesDir, folder.name);
        const names = await optional(() => retry(() => fs.readdir(authorDir))) || [];
        for (const name of names) {
          if (!name.endsWith('.json')) continue;
          const id = name.slice(0, -5);
          if (!isValidId(id)) broken += 1;
          else files.push({ file: path.join(authorDir, name), authorId: folder.name, id });
        }
      }
    });
    const settled = await Promise.allSettled(dirWorkers);
    if (settled.some((r) => r.status === 'rejected')) throw new Error(DISCONNECTED);
    return { files, broken };
  }

  // 전체 목록의 깨진 파일 수는 필터와 관계없이 표시한다.
  async function scan() {
    try {
      await checkRoot();
      const collected = await collectFiles();
      const files = collected.files;
      let broken = collected.broken;
      const nextCache = new Map();
      const records = [];
      let index = 0;
      const workers = Array.from({ length: Math.min(files.length, READERS) }, async () => {
        let local = 0;
        while (index < files.length) {
          const entry = await readEntry(files[index++], nextCache);
          if (entry.broken) broken += 1;
          if (entry.record) records.push(entry.record);
          if ((++local % YIELD_EVERY) === 0) await yieldLoop();
        }
      });
      const results = await Promise.allSettled(workers);
      if (results.some((result) => result.status === 'rejected')) throw new Error(DISCONNECTED);
      await checkRoot();
      cache.clear();
      for (const [file, entry] of nextCache) cache.set(file, entry);
      records.sort((a, b) => (b.updatedAtMs - a.updatedAtMs)
        || a.issue.id.localeCompare(b.issue.id)
        || a.issue.authorId.localeCompare(b.issue.authorId));
      const snap = { ok: true, broken, records };
      lastSnap = snap;
      lastSnapAt = Date.now();
      return snap;
    } catch {
      // 일시 연결 끊김 시 기존 파일 캐시는 유지해 재연결 직후 전체 재읽기 폭주를 막는다.
      lastSnap = null;
      lastSnapAt = 0;
      return { ok: false, broken: 0, records: [], error: DISCONNECTED };
    }
  }

  // 목록과 상태를 함께 물어도 공유 폴더를 중복해서 훑지 않는다.
  function snapshot() {
    if (cacheTtlMs > 0 && lastSnap?.ok && (Date.now() - lastSnapAt) < cacheTtlMs) {
      return Promise.resolve(lastSnap);
    }
    scanning ||= scan().finally(() => { scanning = null; });
    return scanning;
  }

  // 연결 실패도 화면에서 안내할 수 있는 값으로 돌려준다.
  async function status() {
    const { records: _records, ...state } = await snapshot();
    return state;
  }

  // 검색 결과의 수정이 메모리 캐시에 영향을 주지 않게 청크 단위로 복사한다.
  async function list(filters = {}) {
    const { records } = await snapshot();
    const { status, customer, severity, query, authorId, limit, offset } = filters || {};
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
    const matched = [];
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      const issue = rec.issue;
      if ((!status || issue.status === status) && (!customer || issue.customer === customer)
        && (!severity || issue.severity === severity) && (!authorId || issue.authorId === authorId)
        && (!needle || rec.searchText.includes(needle))) {
        matched.push(issue);
      }
      if (i > 0 && (i % 1000) === 0) await yieldLoop();
    }
    const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
    const end = Number.isInteger(limit) && limit >= 0 ? start + limit : matched.length;
    const slice = matched.slice(start, end);
    const out = new Array(slice.length);
    for (let i = 0; i < slice.length; i += 1) {
      out[i] = cloneIssue(slice[i]);
      if (i > 0 && (i % CLONE_CHUNK) === 0) await yieldLoop();
    }
    return out;
  }

  // ID가 겹치면 쓰기 대상으로 사용할 수 있는 본인 이슈를 우선한다.
  async function get(id) {
    if (!isValidId(id)) return null;
    const { records } = await snapshot();
    const item = records.find((rec) => rec.issue.id === id && rec.issue.authorId === author?.id)?.issue
      || records.find((rec) => rec.issue.id === id)?.issue;
    return item ? cloneIssue(item) : null;
  }

  // 본인 폴더의 정확한 이름을 확인해 Windows의 대소문자 별칭을 피한다.
  async function ownDir(create) {
    await checkRoot();
    if (!(await directory(issuesDir))) {
      if (!create) return null;
      await mkdir(issuesDir);
      await directory(issuesDir);
    }
    const folder = path.join(issuesDir, author.id);
    if (create) await mkdir(folder);
    const names = await retry(() => fs.readdir(issuesDir));
    return names.includes(author.id) && await directory(folder) ? folder : null;
  }

  // 다른 저장 작업이 방금 만든 폴더는 그대로 사용한다.
  async function mkdir(folder) {
    try {
      await retry(() => fs.mkdir(folder));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }

  // 한 저장소의 동시 수정은 앞 작업의 저장을 확인한 다음 처리한다.
  function mutate(run, message = WRITE_FAILED) {
    const result = pending.then(async () => {
      try {
        return await run();
      } catch {
        return failure(message);
      }
    });
    pending = result;
    return result;
  }

  // 같은 폴더의 임시 파일을 동기화한 뒤 교체하고 실제 저장 내용을 검사한다.
  async function save(folder, file, issue) {
    const text = JSON.stringify(issue, null, 2) + '\n';
    const bytes = Buffer.from(text);
    if (bytes.length > MAX_BYTES) return failure('이슈가 너무 커서 저장하지 못했어. 내용을 줄여 줘.');
    const temp = path.join(folder, '.' + randomUUID() + '.tmp');
    const handle = await retry(() => fs.open(temp, 'wx'));
    let renamed = false;
    try {
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const { bytesWritten } = await retry(() => handle.write(bytes, offset, bytes.length - offset, offset));
          if (!bytesWritten) throw new Error(WRITE_FAILED);
          offset += bytesWritten;
        }
        await retry(() => handle.sync());
      } finally {
        await handle.close();
      }
      await retry(() => fs.rename(temp, file));
      renamed = true;
      if (scanning) await scanning;
      cache.delete(file);
      lastSnapAt = 0;
      const saved = await readSmall(file);
      return saved?.text === text ? { ok: true, verified: true } : failure(WRITE_FAILED);
    } finally {
      if (!renamed) await optional(() => retry(() => fs.unlink(temp)));
    }
  }

  // 준비된 공유 내용만 본인 폴더에 신규 이슈로 올린다.
  async function share(input) {
    return mutate(async () => {
      const categories = (await config()).categories;
      const n = normalizeIssue(input, { author, now: typeof now === 'function' ? now() : now, categories });
      if (!n.ok) return failure(n.errors.join(' '));
      if (input?.authorId != null && input.authorId !== author.id) return failure(NOT_OWN);
      const folder = await ownDir(true);
      if (!folder) return failure(WRITE_FAILED);
      const file = path.join(folder, n.issue.id + '.json');
      if (await optional(() => retry(() => fs.lstat(file)))) {
        return failure('같은 ID의 이슈가 있어. 목록에서 그 이슈를 골라 수정해 줘.');
      }
      return save(folder, file, n.issue);
    });
  }

  // 쓰기 전에는 캐시를 건너뛰고 실제 파일의 소유권을 확인한다.
  async function ownIssue(id) {
    if (!isValidId(id) || !isValidId(author?.id)) return null;
    const folder = await ownDir(false);
    if (!folder) return null;
    const file = path.join(folder, id + '.json');
    const stat = await optional(() => retry(() => fs.lstat(file)));
    if (!stat?.isFile() || stat.size > MAX_BYTES) return null;
    const saved = await optional(() => readSmall(file));
    const issue = saved && parseIssue(saved.text, id, author.id);
    return issue ? { folder, file, issue } : null;
  }

  // ID, 작성자, 생성 시각과 상태 이력은 수정 입력으로 덮어쓸 수 없다.
  // PC 시계가 뒤로 갔더라도 updatedAt이 이전 수정 시각보다 앞서지 않게 지킨다.
  async function update(id, patch) {
    return mutate(async () => {
      const own = await ownIssue(id);
      if (!own) return failure(NOT_OWN);
      const { issue: old } = own;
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
      return save(own.folder, own.file, n.issue);
    });
  }

  // 삭제도 경로와 파일의 작성자가 모두 본인일 때만 허용한다.
  async function withdraw(id) {
    return mutate(async () => {
      const own = await ownIssue(id);
      if (!own) return failure(NOT_OWN);
      await retry(() => fs.unlink(own.file));
      if (scanning) await scanning;
      cache.delete(own.file);
      lastSnapAt = 0;
      return { ok: true, verified: true };
    }, '이슈를 거두지 못했어. 팀 폴더 상태를 확인한 뒤 다시 시도해 줘.');
  }

  return { status, config, list, get, share, update, withdraw };
}

module.exports = { createTeamStore };
