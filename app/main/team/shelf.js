'use strict';
// 팀 폴더의 선반 하나(issues 또는 knowledge). 사람마다 폴더가 하나씩 있고, 그 안에 <번호>.json이 하나씩 있다.
// 파일이 수천 개여도 볼 때마다 다 확인하지 않는다. 저장은 늘 임시 파일을 바꿔 넣는 방식이라 폴더의 고친 시각이 함께 바뀌므로,
// 폴더 시각이 그대로면 그 안은 그대로라고 본다. 그렇지 않은 저장소를 만나면(가끔 뒤에서 전부 확인하다 알게 된다) 늘 전부 확인한다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { isValidId } = require('./schema');
const { version } = require('../../../package.json');

const MAX_BYTES = 256 * 1024;
const READERS = 16;
const YIELD_EVERY = 64;
const SETTLE_MS = 3000; // 같은 시각을 이만큼 떨어져 두 번 봐야 믿는다. 저장소마다 시각의 눈금이 다르다
const OLD_MS = 86400000; // 하루 넘게 안 바뀐 폴더는 PC와 서버의 시계가 조금 달라도 한 번에 믿는다
const SWEEP_MS = 10 * 60000; // 뒤에서 전부 다시 확인하는 간격
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EAGAIN', 'EMFILE', 'ENFILE']);
const DISCONNECTED = '팀 폴더에 연결하지 못했어. 공유 폴더 연결과 접근 권한을 확인해 줘.';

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

// 다른 저장 작업이 방금 만든 폴더는 그대로 사용한다.
async function mkdir(folder) {
  try {
    await retry(() => fs.mkdir(folder));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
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
        if (offset === stat.size) break; // 한 칸 더 달라고 했는데 딱 이만큼이면 끝까지 읽은 것이다
      }
      if (offset !== stat.size) return null;
      return { stat, text: buffer.toString('utf8', 0, offset) };
    } finally {
      await handle.close();
    }
  });
}

// 정해진 수만큼 나란히 처리한다. 하나라도 실패하면 모두 끝난 뒤 연결 실패로 알린다.
async function pool(items, run) {
  let next = 0;
  const workers = Array.from({ length: Math.min(items.length, READERS) }, async () => {
    for (let done = 1; next < items.length; done += 1) {
      await run(items[next++]);
      if (done % YIELD_EVERY === 0) await yieldLoop();
    }
  });
  if ((await Promise.allSettled(workers)).some((r) => r.status === 'rejected')) throw new Error(DISCONNECTED);
}

// 호출부에서 바로 표시할 수 있게 성공 여부와 확인 결과를 함께 반환한다.
const failure = (error) => ({ ok: false, verified: false, error });

// parse(글, 번호, 작성자): 올바른 항목이거나 null. index(항목): 찾을 때 쓸 글.
// ttlMs 안에 다시 물으면 방금 본 것을 준다. copyFile이 있으면 읽은 결과를 내 PC에도 두어, 다음에 켰을 때 바뀐 것만 읽는다.
function createShelf({ dir, name, author, parse, index, writeFailed, ttlMs = 0, copyFile = '', clock = () => performance.now() }) {
  const root = dir ? path.resolve(dir) : null;
  const base = root && path.join(root, name);
  const folders = new Map(); // 작성자 → { mtime, seenAt, settled, broken, files: Map(번호 → 읽은 것) }
  let loaded = copyFile ? null : Promise.resolve();
  let scanning = null;
  let sweeping = null;
  let last = null;
  let lastAt = -Infinity;
  let sweptAt = -Infinity;
  let doubt = false; // 폴더 시각을 믿을 수 없는 저장소
  let pending = Promise.resolve();
  let copyTimer = null;
  let edits = 0; // 내가 바꾼 횟수. 바꾸기 전에 훑기 시작한 결과를 방금 본 것으로 치지 않는다
  let turn = 0; // 훑기 시작한 차례. 먼저 시작해 늦게 끝난 결과가 더 새로운 것을 덮지 않게 한다
  let born = null; // 선반 폴더가 만들어진 때. 같은 경로에 다른 팀 폴더가 연결되면 읽어 둔 것을 버린다
  let writing = Promise.resolve();

  // 공유 루트는 연결된 폴더여야 하므로 저장 시에도 새로 만들지 않는다.
  async function checkRoot() {
    if (!root || !(await retry(() => fs.stat(root))).isDirectory()) throw new Error(DISCONNECTED);
  }

  // young: 시각을 초 단위로만 적는 저장소에서 방금 고쳐진 파일. 바로 뒤에 또 고쳐도 시각이 같을 수 있어 다음에 한 번 더 읽는다.
  const record = (stat, item) => ({ young: stat.mtimeMs % 1000 === 0 && Date.now() - stat.mtimeMs < SETTLE_MS, mtime: stat.mtimeMs, ctime: stat.ctimeMs, size: stat.size, item, updatedAtMs: item ? Date.parse(item.updatedAt) || 0 : 0, searchText: item ? index(item) : '' });

  // 파일의 수정 시각·변경 시각·크기가 같으면 전에 읽은 결과를 다시 쓴다.
  async function readOne({ folder, id, authorId, known, plain }) {
    const file = path.join(folder.path, `${id}.json`);
    let entry = known?.files.get(id);
    let stat = null;
    if (entry || !plain) { // 처음 보는 평범한 파일은 어차피 열어서 확인하므로 왕복을 한 번 줄인다
      stat = await optional(() => retry(() => fs.lstat(file)));
      if (!stat) return;
      if (!stat.isFile()) { folder.broken += 1; return; }
      if (stat.size > MAX_BYTES) return;
    }
    if (!entry || entry.young || entry.mtime !== stat.mtimeMs || entry.ctime !== stat.ctimeMs || entry.size !== stat.size) {
      const data = await optional(() => readSmall(file));
      if (!data) return;
      const item = parse(data.text, id, authorId);
      if (!entry || JSON.stringify(entry.item) !== JSON.stringify(item)) folder.changed = true;
      entry = record(data.stat, item);
    }
    folder.files.set(id, entry);
    if (!entry.item) folder.broken += 1;
  }

  async function scan(full) {
    const before = edits;
    const mine = turn += 1;
    await checkRoot();
    const shelf = await optional(() => retry(() => fs.lstat(base)));
    if (shelf && !shelf.isDirectory()) throw new Error('팀 폴더의 구조가 올바르지 않아.');
    if (shelf && shelf.birthtimeMs !== born) { if (born !== null) { folders.clear(); last = null; } born = shelf.birthtimeMs; }
    const names = shelf
      ? (await retry(() => fs.readdir(base, { withFileTypes: true }))).filter((d) => d.isDirectory() && isValidId(d.name)).map((d) => d.name) : [];
    const checked = new Map();
    const files = [];
    let skipped = 0;
    await pool(names, async (authorId) => {
      const folder = { turn: mine, path: path.join(base, authorId), mtime: 0, seenAt: clock(), settled: false, broken: 0, files: new Map(), changed: false };
      const stat = await optional(() => retry(() => fs.lstat(folder.path)));
      if (!stat?.isDirectory()) return;
      const known = folders.get(authorId);
      const same = known?.mtime === stat.mtimeMs;
      if (same && known.settled && !full) { skipped += 1; return; }
      folder.mtime = stat.mtimeMs;
      if (same) folder.seenAt = known.seenAt;
      folder.quiet = (same && clock() - known.seenAt >= SETTLE_MS) || Date.now() - stat.mtimeMs > OLD_MS;
      for (const file of await optional(() => retry(() => fs.readdir(folder.path, { withFileTypes: true }))) || []) {
        if (!file.name.endsWith('.json')) continue;
        const id = file.name.slice(0, -5);
        if (isValidId(id)) files.push({ folder, id, authorId, known, plain: file.isFile() }); else folder.broken += 1;
      }
      checked.set(authorId, folder);
    });
    await pool(files, readOne);
    await checkRoot();
    let changed = !last;
    const here = new Set(names);
    for (const [authorId, known] of folders) if (!here.has(authorId) && known.turn < mine) { folders.delete(authorId); changed = true; }
    for (const [authorId, folder] of checked) {
      const known = folders.get(authorId);
      if (known?.turn > mine) continue;
      const moved = folder.changed || !known || known.files.size !== folder.files.size || known.broken !== folder.broken;
      if (moved && known?.settled && known.mtime === folder.mtime) doubt = true; // 시각은 그대로인데 안이 바뀌었다
      folder.settled = folder.quiet && !folder.broken; // 쓰다 만 파일이 있으면 다 써질 때까지 계속 본다
      folders.set(authorId, folder);
      if (moved) changed = true;
    }
    if (!skipped) sweptAt = clock();
    if (changed) {
      let broken = 0;
      const records = [];
      for (const folder of folders.values()) { broken += folder.broken; for (const entry of folder.files.values()) if (entry.item) records.push(entry); }
      records.sort((a, b) => (b.updatedAtMs - a.updatedAtMs) || a.item.id.localeCompare(b.item.id) || a.item.authorId.localeCompare(b.item.authorId));
      last = { ok: true, broken, records };
      keepCopy();
    }
    lastAt = before === edits ? clock() : -Infinity;
    return last;
  }
  // 끊겼을 때는 읽어 둔 것을 버리지 않는다. 다시 이어진 직후 전부 새로 읽는 일을 막는다.
  const lost = () => { lastAt = -Infinity; return { ok: false, broken: 0, records: [], error: DISCONNECTED }; };

  // 목록과 상태를 함께 물어도 공유 폴더를 한 번만 훑는다.
  function snapshot() {
    if (ttlMs > 0 && last && clock() - lastAt < ttlMs) return Promise.resolve(last);
    scanning ||= load().then(() => scan(doubt)).catch(lost).finally(() => { scanning = null; sweepLater(); });
    return scanning;
  }
  // 건너뛴 폴더가 있으면 가끔 뒤에서 전부 확인한다. 기다리는 사람은 없다.
  function sweepLater() {
    if (doubt || sweeping || !last || clock() - sweptAt < SWEEP_MS) return;
    sweeping = delay(ttlMs ? 5000 : 0, null, { ref: false }).then(() => scan(true)).catch(lost).finally(() => { sweeping = null; });
  }

  // 사본은 우리가 읽어서 확인한 항목만 담는다. 앱 버전이나 팀 폴더가 다르면 쓰지 않는다.
  function load() {
    loaded ||= (async () => {
      try {
        const saved = JSON.parse(await fs.readFile(copyFile, 'utf8'));
        if (saved.version !== version || saved.root !== root) return;
        born = saved.born;
        for (const [authorId, f] of saved.folders) {
          const files = new Map(f.files.map(([id, mtime, ctime, size, item]) => [id, record({ mtimeMs: mtime, ctimeMs: ctime, size }, item)]));
          folders.set(authorId, { turn: 0, path: path.join(base, authorId), mtime: f.mtime, seenAt: clock(), settled: f.settled, broken: f.broken, files });
        }
      } catch { folders.clear(); /* 사본이 없거나 깨졌으면 팀 폴더에서 새로 읽는다 */ }
    })();
    return loaded;
  }
  function keepCopy() {
    if (!copyFile || copyTimer) return;
    copyTimer = setTimeout(() => { copyTimer = null; writing = writing.then(writeCopy); }, 3000);
    copyTimer.unref?.();
  }
  async function writeCopy() {
    const temp = `${copyFile}.tmp`;
    try {
      const saved = { version, root, born, folders: [...folders].map(([id, f]) => [id, { mtime: f.mtime, settled: f.settled, broken: f.broken, files: [...f.files].filter(([, e]) => e.item).map(([n, e]) => [n, e.young ? null : e.mtime, e.ctime, e.size, e.item]) }]) };
      await fs.mkdir(path.dirname(copyFile), { recursive: true });
      await fs.writeFile(temp, JSON.stringify(saved));
      await fs.rename(temp, copyFile);
    } catch { await fs.rm(temp, { force: true }).catch(() => {}); }
  }

  // 방금 바꾼 폴더는 다음에 볼 때 반드시 다시 읽는다.
  async function forget(id) {
    edits += 1;
    if (scanning) await scanning;
    const folder = folders.get(author.id);
    if (folder) { folder.files.delete(id); folder.settled = false; folder.mtime = NaN; folder.broken = -1; folder.turn = turn += 1; }
    lastAt = -Infinity;
  }

  // 본인 폴더의 정확한 이름을 확인해 Windows의 대소문자 별칭을 피한다.
  async function ownDir(create) {
    await checkRoot();
    if (!isValidId(author?.id)) return null;
    if (!(await directory(base))) {
      if (!create) return null;
      await mkdir(base);
      await directory(base);
    }
    const folder = path.join(base, author.id);
    if (create) await mkdir(folder);
    const names = await retry(() => fs.readdir(base));
    return names.includes(author.id) && await directory(folder) ? folder : null;
  }

  // 쓰기 전에는 읽어 둔 것을 건너뛰고 실제 파일의 소유권을 확인한다.
  async function own(id) {
    if (!isValidId(id) || !isValidId(author?.id)) return null;
    const folder = await ownDir(false);
    if (!folder) return null;
    const file = path.join(folder, `${id}.json`);
    const stat = await optional(() => retry(() => fs.lstat(file)));
    if (!stat?.isFile() || stat.size > MAX_BYTES) return null;
    const saved = await optional(() => readSmall(file));
    const item = saved && parse(saved.text, id, author.id);
    return item ? { folder, file, item } : null;
  }

  // 한 선반의 동시 수정은 앞 작업의 저장을 확인한 다음 처리한다.
  function mutate(run, message = writeFailed) {
    const result = pending.then(async () => { try { return await run(); } catch { return failure(message); } });
    pending = result;
    return result;
  }

  // 같은 폴더의 임시 파일을 동기화한 뒤 교체하고 실제 저장 내용을 검사한다.
  async function save(folder, item, tooBig) {
    const file = path.join(folder, `${item.id}.json`);
    const text = JSON.stringify(item, null, 2) + '\n';
    const bytes = Buffer.from(text);
    if (bytes.length > MAX_BYTES) return failure(tooBig);
    const temp = path.join(folder, '.' + randomUUID() + '.tmp');
    const handle = await retry(() => fs.open(temp, 'wx'));
    let renamed = false;
    try {
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const { bytesWritten } = await retry(() => handle.write(bytes, offset, bytes.length - offset, offset));
          if (!bytesWritten) throw new Error(writeFailed);
          offset += bytesWritten;
        }
        await retry(() => handle.sync());
      } finally {
        await handle.close();
      }
      await retry(() => fs.rename(temp, file));
      renamed = true;
      await forget(item.id);
      const saved = await readSmall(file);
      return saved?.text === text ? { ok: true, verified: true } : failure(writeFailed);
    } finally {
      if (!renamed) await optional(() => retry(() => fs.unlink(temp)));
    }
  }
  const exists = async (folder, id) => Boolean(await optional(() => retry(() => fs.lstat(path.join(folder, `${id}.json`)))));
  async function remove({ file, item }) {
    await retry(() => fs.unlink(file));
    await forget(item.id);
    return !(await optional(() => retry(() => fs.lstat(file))));
  }

  return {
    root, checkRoot, snapshot, ownDir, own, mutate, save, exists, remove,
    // 연결 실패도 화면에서 안내할 수 있는 값으로 돌려준다.
    async status() { const { records: _records, ...state } = await snapshot(); return state; },
    // 맞는 것만 골라 사본으로 준다. 받은 쪽이 고쳐도 읽어 둔 것은 그대로다.
    async pick(fits, copy, { limit, offset } = {}) {
      const { records } = await snapshot();
      const matched = [];
      for (let i = 0; i < records.length; i += 1) {
        if (fits(records[i].item, records[i].searchText)) matched.push(records[i].item);
        if (i % 1000 === 999) await yieldLoop();
      }
      const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
      const slice = matched.slice(start, Number.isInteger(limit) && limit >= 0 ? start + limit : matched.length);
      for (let i = 0; i < slice.length; i += 1) { slice[i] = copy(slice[i]); if (i % 1000 === 999) await yieldLoop(); }
      return slice;
    },
    // 내 PC에 둔 사본을 지운다.
    async drop() { clearTimeout(copyTimer); copyTimer = null; await writing; if (copyFile) await fs.rm(copyFile, { force: true }).catch(() => {}); },
    // 시험에서 뒤에서 하던 확인이 끝나기를 기다린다.
    idle: async () => { await scanning; await sweeping; }
  };
}

module.exports = { createShelf, readSmall, retry, optional, failure, MAX_BYTES };
