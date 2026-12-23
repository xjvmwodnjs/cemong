'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { normalizeIssue, isValidId, isTimestamp, DEFAULT_CATEGORIES } = require('./schema');

const MAX_BYTES = 256 * 1024;
const READERS = 8;
const DISCONNECTED = '팀 폴더에 연결하지 못했어. 공유 폴더 연결과 접근 권한을 확인해 줘.';
const WRITE_FAILED = '이슈를 저장하거나 확인하지 못했어. 팀 폴더 상태를 확인한 뒤 목록을 새로 열어 줘.';
const NOT_OWN = '수정할 수 있는 내 이슈를 찾지 못했어. 내가 올린 이슈를 다시 골라 줘.';
const TRANSITIONS = { open: '진행 중', waiting: '대기 중', closed: '해결' };
const EDITABLE = ['customer', 'project', 'category', 'severity', 'status', 'title', 'summary', 'nextAction', 'due', 'tags'];

// 폴더가 잠깐 잠겼을 때만 짧게 재시도한다.
async function retry(run) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt === 3 || !['EBUSY', 'EPERM'].includes(error.code)) throw error;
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

// 호출부에서 바로 표시할 수 있게 성공 여부와 확인 결과를 함께 반환한다.
function failure(error) {
  return { ok: false, verified: false, error };
}

// 공유 폴더를 열고 쓸 때 작성자 경계와 캐시를 한 곳에서 관리한다.
function createTeamStore({ dir, author, now = () => new Date() }) {
  const root = dir ? path.resolve(dir) : null;
  const issuesDir = root && path.join(root, 'issues');
  const cache = new Map();
  let scanning;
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

  // 파일의 수정 시각과 크기가 같을 때 기존 파싱 결과를 재사용한다.
  async function readEntry({ file, authorId, id }, nextCache) {
    const stat = await optional(() => retry(() => fs.lstat(file)));
    if (!stat) return { issue: null, broken: false };
    if (!stat.isFile()) return { issue: null, broken: true };
    if (stat.size > MAX_BYTES) return { issue: null, broken: false };
    let entry = cache.get(file);
    if (!entry || entry.mtime !== stat.mtimeMs || entry.size !== stat.size) {
      const data = await optional(() => readSmall(file));
      if (!data) return { issue: null, broken: false };
      entry = { mtime: data.stat.mtimeMs, size: data.stat.size, issue: parseIssue(data.text, id, authorId) };
    }
    nextCache.set(file, entry);
    return { issue: entry.issue, broken: !entry.issue };
  }

  // 전체 목록의 깨진 파일 수는 필터와 관계없이 표시한다.
  async function scan() {
    try {
      await checkRoot();
      const files = [];
      let broken = 0;
      if (await directory(issuesDir)) {
        const authors = await retry(() => fs.readdir(issuesDir, { withFileTypes: true }));
        for (const folder of authors) {
          if (!folder.isDirectory() || !isValidId(folder.name)) continue;
          const authorDir = path.join(issuesDir, folder.name);
          const names = await optional(() => retry(() => fs.readdir(authorDir))) || [];
          for (const name of names) {
            if (!name.endsWith('.json')) continue;
            const id = name.slice(0, -5);
            if (!isValidId(id)) broken += 1;
            else files.push({ file: path.join(authorDir, name), authorId: folder.name, id });
          }
        }
      }
      const nextCache = new Map();
      const issues = [];
      let index = 0;
      const workers = Array.from({ length: Math.min(files.length, READERS) }, async () => {
        while (index < files.length) {
          const entry = await readEntry(files[index++], nextCache);
          if (entry.broken) broken += 1;
          if (entry.issue) issues.push(entry.issue);
        }
      });
      const results = await Promise.allSettled(workers);
      if (results.some((result) => result.status === 'rejected')) throw new Error(DISCONNECTED);
      await checkRoot();
      cache.clear();
      for (const [file, entry] of nextCache) cache.set(file, entry);
      issues.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
        || a.id.localeCompare(b.id) || a.authorId.localeCompare(b.authorId));
      return { ok: true, broken, issues };
    } catch {
      cache.clear();
      return { ok: false, broken: 0, issues: [], error: DISCONNECTED };
    }
  }

  // 목록과 상태를 함께 물어도 공유 폴더를 중복해서 훑지 않는다.
  function snapshot() {
    scanning ||= scan().finally(() => { scanning = null; });
    return scanning;
  }

  // 연결 실패도 화면에서 안내할 수 있는 값으로 돌려준다.
  async function status() {
    const { issues, ...state } = await snapshot();
    return state;
  }

  // 검색 결과의 수정이 메모리 캐시에 영향을 주지 않게 복사한다.
  async function list(filters = {}) {
    const { issues } = await snapshot();
    const { status, customer, severity, query, authorId } = filters || {};
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
    return structuredClone(issues.filter((issue) => (
      (!status || issue.status === status) && (!customer || issue.customer === customer)
      && (!severity || issue.severity === severity) && (!authorId || issue.authorId === authorId)
      && (!needle || [issue.title, issue.summary, issue.nextAction, issue.customer, issue.project, ...issue.tags]
        .some((value) => value.toLowerCase().includes(needle)))
    )));
  }

  // ID가 겹치면 쓰기 대상으로 사용할 수 있는 본인 이슈를 우선한다.
  async function get(id) {
    if (!isValidId(id)) return null;
    const { issues } = await snapshot();
    const item = issues.find((issue) => issue.id === id && issue.authorId === author?.id)
      || issues.find((issue) => issue.id === id);
    return item ? structuredClone(item) : null;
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
        // 쓰기가 중간에 끊겨도 같은 위치부터 다시 쓴다.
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
  async function update(id, patch) {
    return mutate(async () => {
      const own = await ownIssue(id);
      if (!own) return failure(NOT_OWN);
      const { issue: old } = own;
      const edits = Object.fromEntries(EDITABLE.filter((field) => Object.hasOwn(patch || {}, field))
        .map((field) => [field, patch[field]]));
      const date = typeof now === 'function' ? now() : now;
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
      return { ok: true, verified: true };
    }, '이슈를 거두지 못했어. 팀 폴더 상태를 확인한 뒤 다시 시도해 줘.');
  }

  return { status, config, list, get, share, update, withdraw };
}

module.exports = { createTeamStore };
