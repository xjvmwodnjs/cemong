'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { isValidId, isTimestamp } = require('./schema');
const { redact, privateError } = require('./redact');

const MAX_BYTES = 256 * 1024;
const READERS = 8;
const YIELD_EVERY = 64;
const CLONE_CHUNK = 250;
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EAGAIN', 'EMFILE', 'ENFILE']);
const DISCONNECTED = '팀 폴더에 연결하지 못했어. 공유 폴더 연결과 접근 권한을 확인해 줘.';
const WRITE_FAILED = '팀 지식을 저장하거나 확인하지 못했어. 팀 폴더 상태를 확인한 뒤 다시 시도해 줘.';
const NOT_OWN = '거둘 수 있는 내 팀 지식을 찾지 못했어. 내가 올린 항목을 다시 확인해 줘.';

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

// 공유 폴더에서 읽는 도중 다른 사용자가 파일을 지워도 오류로 보지 않는다.
async function optional(run) {
  try {
    return await run();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

// 하위 폴더가 심볼릭 링크로 공유 폴더 밖을 가리키지 못하게 한다.
async function directory(dir) {
  const stat = await optional(() => retry(() => fs.lstat(dir)));
  if (stat && !stat.isDirectory()) throw new Error('팀 폴더의 구조가 올바르지 않아.');
  return Boolean(stat);
}

// 파일 크기를 확인한 뒤 읽는 도중 커지더라도 한도를 넘기지 않는다.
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

// UTF-16 서로게이트 중간을 자르지 않고 문자열 길이를 제한한다.
function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (limit === undefined || trimmed.length <= limit) return trimmed;
  return trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}

// 호출부가 실패 상태를 바로 판단할 수 있게 형식을 통일한다.
function failure(error) {
  return { ok: false, verified: false, error };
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

// 검색 문자열과 정렬 시각을 파싱 시 한 번만 계산해 캐시에 보관한다.
function indexEntry(entry) {
  if (!entry) return { entry: null, updatedAtMs: 0, searchText: '' };
  const searchText = [entry.title, entry.body, entry.authorName, ...entry.tags].join(' ').toLowerCase();
  return { entry, updatedAtMs: Date.parse(entry.updatedAt) || 0, searchText };
}

function cloneEntry(entry) {
  return { ...entry, tags: [...entry.tags] };
}

// 팀 공유 폴더의 knowledge/<작성자id>/<id>.json 저장소를 관리한다.
function createKnowledge({ dir, author, now = () => new Date(), redactPatterns = [], cacheTtlMs = 0 }) {
  const root = dir ? path.resolve(dir) : null;
  const knowledgeDir = root && path.join(root, 'knowledge');
  const cache = new Map();
  let scanning;
  let lastSnap = null;
  let lastSnapAt = 0;
  let pending = Promise.resolve();

  // 공유 루트는 미리 연결된 폴더여야 하므로 저장 시 새로 만들지 않는다.
  async function checkRoot() {
    if (!root || !(await retry(() => fs.stat(root))).isDirectory()) throw new Error(DISCONNECTED);
  }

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

  // 수정 시각·변경 시각·크기가 그대로인 파일은 캐시된 파싱 결과를 재사용한다.
  async function readEntry({ file, authorId, id }, nextCache) {
    const stat = await optional(() => retry(() => fs.lstat(file)));
    if (!stat) return { record: null, broken: false };
    if (!stat.isFile()) return { record: null, broken: true };
    if (stat.size > MAX_BYTES) return { record: null, broken: false };
    let cached = cache.get(file);
    if (!cached || cached.mtime !== stat.mtimeMs || cached.ctime !== stat.ctimeMs || cached.size !== stat.size) {
      const data = await optional(() => readSmall(file));
      if (!data) return { record: null, broken: false };
      cached = {
        mtime: data.stat.mtimeMs,
        ctime: data.stat.ctimeMs,
        size: data.stat.size,
        ...indexEntry(parseEntry(data.text, id, authorId))
      };
    }
    nextCache.set(file, cached);
    return { record: cached.entry ? cached : null, broken: !cached.entry };
  }

  // 작성자 폴더 목록을 제한된 병렬도로 나눠 읽어 120명 규모에서도 공유 폴더 왕복을 줄인다.
  async function collectFiles() {
    const files = [];
    let broken = 0;
    if (!(await directory(knowledgeDir))) return { files, broken };
    const authors = (await retry(() => fs.readdir(knowledgeDir, { withFileTypes: true })))
      .filter((folder) => folder.isDirectory() && isValidId(folder.name));
    let dirIndex = 0;
    const dirWorkers = Array.from({ length: Math.min(authors.length, READERS) }, async () => {
      while (dirIndex < authors.length) {
        const folder = authors[dirIndex++];
        const authorDir = path.join(knowledgeDir, folder.name);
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

  // knowledge/<작성자id>/<id>.json 전체를 병렬로 훑되 깨진 파일은 건너뛴다.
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
          const result = await readEntry(files[index++], nextCache);
          if (result.broken) broken += 1;
          if (result.record) records.push(result.record);
          if ((++local % YIELD_EVERY) === 0) await yieldLoop();
        }
      });
      const settled = await Promise.allSettled(workers);
      if (settled.some((r) => r.status === 'rejected')) throw new Error(DISCONNECTED);
      await checkRoot();
      cache.clear();
      for (const [file, entry] of nextCache) cache.set(file, entry);
      records.sort((a, b) => (b.updatedAtMs - a.updatedAtMs)
        || a.entry.id.localeCompare(b.entry.id)
        || a.entry.authorId.localeCompare(b.entry.authorId));
      const snap = { ok: true, broken, records };
      lastSnap = snap;
      lastSnapAt = Date.now();
      return snap;
    } catch {
      // 일시 연결 끊김 시 파일 캐시는 유지해 재연결 직후 전체 재읽기를 막는다.
      lastSnap = null;
      lastSnapAt = 0;
      return { ok: false, broken: 0, records: [], error: DISCONNECTED };
    }
  }

  // 동시에 여러 조회가 들어와도 폴더 스캔을 한 번만 수행한다.
  function snapshot() {
    if (cacheTtlMs > 0 && lastSnap?.ok && (Date.now() - lastSnapAt) < cacheTtlMs) {
      return Promise.resolve(lastSnap);
    }
    scanning ||= scan().finally(() => { scanning = null; });
    return scanning;
  }

  // 공유 폴더 연결 상태와 깨진 파일 수를 돌려준다.
  async function status() {
    const { records: _records, ...state } = await snapshot();
    return state;
  }

  // 검색어와 작성자 조건에 맞는 팀 지식 목록을 청크 단위로 복사해 돌려준다.
  async function list(filters = {}) {
    const { records } = await snapshot();
    const { query, authorId, limit, offset } = filters || {};
    const words = typeof query === 'string'
      ? query.trim().toLowerCase().split(/\s+/).filter(Boolean)
      : [];
    const matched = [];
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (authorId && rec.entry.authorId !== authorId) continue;
      if (!words.length || words.every((word) => rec.searchText.includes(word))) {
        matched.push(rec.entry);
      }
      if (i > 0 && (i % 1000) === 0) await yieldLoop();
    }
    const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
    const end = Number.isInteger(limit) && limit >= 0 ? start + limit : matched.length;
    const slice = matched.slice(start, end);
    const out = new Array(slice.length);
    for (let i = 0; i < slice.length; i += 1) {
      out[i] = cloneEntry(slice[i]);
      if (i > 0 && (i % CLONE_CHUNK) === 0) await yieldLoop();
    }
    return out;
  }

  // 다른 저장이 방금 만든 폴더는 충돌 없이 그대로 사용한다.
  async function mkdir(folder) {
    try {
      await retry(() => fs.mkdir(folder));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }

  // Windows 대소문자 별칭을 피하기 위해 본인 폴더 이름을 정확히 확인한다.
  async function ownDir(create) {
    await checkRoot();
    if (!isValidId(author?.id)) return null;
    if (!(await directory(knowledgeDir))) {
      if (!create) return null;
      await mkdir(knowledgeDir);
      await directory(knowledgeDir);
    }
    const folder = path.join(knowledgeDir, author.id);
    if (create) await mkdir(folder);
    const names = await retry(() => fs.readdir(knowledgeDir));
    return names.includes(author.id) && await directory(folder) ? folder : null;
  }

  // 같은 저장소의 쓰기 작업은 앞선 저장 확인이 끝난 뒤 순서대로 실행한다.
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

  // 같은 폴더의 임시 파일에 쓰고 동기화한 뒤 교체하고 다시 읽어 검증한다.
  async function save(folder, file, item) {
    const text = JSON.stringify(item, null, 2) + '\n';
    const bytes = Buffer.from(text);
    if (bytes.length > MAX_BYTES) return failure('내용이 너무 커서 저장하지 못했어. 길이를 줄여 줘.');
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
      return saved?.text === text ? { ok: true, verified: true, item } : failure(WRITE_FAILED);
    } finally {
      if (!renamed) await optional(() => retry(() => fs.unlink(temp)));
    }
  }

  // 준비된 팀 지식을 본인 폴더에만 저장하고 재읽기로 검증한다.
  async function share(prepared) {
    return mutate(async () => {
      if (prepared?.ok === false) {
        return failure((prepared.errors || []).join(' ') || '공유할 내용을 다시 확인해 줘.');
      }
      const raw = prepared && Object.hasOwn(prepared, 'item') ? prepared.item : prepared;
      if (raw?.authorId != null && raw.authorId !== author?.id) return failure(NOT_OWN);
      const p = prepare(raw);
      if (!p.ok) return failure(p.errors.join(' '));
      const folder = await ownDir(true);
      if (!folder) return failure(WRITE_FAILED);
      const file = path.join(folder, p.item.id + '.json');
      if (await optional(() => retry(() => fs.lstat(file)))) {
        return failure('같은 ID의 팀 지식이 이미 있어.');
      }
      return save(folder, file, p.item);
    });
  }

  // 본인 폴더의 실제 파일을 직접 확인해 소유자만 삭제할 수 있게 한다.
  async function withdraw(id) {
    return mutate(async () => {
      if (!isValidId(id) || !isValidId(author?.id)) return failure(NOT_OWN);
      const folder = await ownDir(false);
      if (!folder) return failure(NOT_OWN);
      const file = path.join(folder, id + '.json');
      const stat = await optional(() => retry(() => fs.lstat(file)));
      if (!stat?.isFile() || stat.size > MAX_BYTES) return failure(NOT_OWN);
      const saved = await optional(() => readSmall(file));
      const entry = saved && parseEntry(saved.text, id, author.id);
      if (!entry) return failure(NOT_OWN);
      await retry(() => fs.unlink(file));
      if (scanning) await scanning;
      cache.delete(file);
      lastSnapAt = 0;
      const gone = !(await optional(() => retry(() => fs.lstat(file))));
      return gone ? { ok: true, verified: true } : failure('팀 지식을 거두지 못했어.');
    }, '팀 지식을 거두지 못했어. 팀 폴더 상태를 확인한 뒤 다시 시도해 줘.');
  }

  return { dir: root, status, prepare, share, list, withdraw };
}

module.exports = { createKnowledge };
