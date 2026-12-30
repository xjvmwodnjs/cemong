'use strict';
// 공유 폴더 저장소. 약속은 storage/index.js의 표를 따른다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { withFileLock } = require('./folder-lock');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { parseName, isValidId } = { ...require('../log'), ...require('../schema') };

const RETRY = new Set(['EBUSY', 'EPERM', 'EAGAIN', 'EMFILE', 'ENFILE']);
async function retry(run) { // 백신이나 다른 PC가 잠깐 잡고 있을 때
  for (let n = 0; ; n += 1) { try { return await run(); } catch (error) { if (n === 3 || !RETRY.has(error.code)) throw error; await delay(30 * (n + 1)); } }
}
const missing = (error) => { if (error.code === 'ENOENT') return null; throw error; };
const tagOf = (stat) => `${Math.round(stat.mtimeMs)}-${stat.size}`;
async function pool(items, size, run) {
  let next = 0;
  const work = async () => { while (next < items.length) await run(items[next++]); };
  const done = await Promise.allSettled(Array.from({ length: Math.min(size, items.length) }, work));
  const bad = done.find((r) => r.status === 'rejected');
  if (bad) throw bad.reason;
}

function createFolderStorage({ dir }) {
  const root = path.resolve(dir);
  const base = path.join(root, 'ledger');
  const log = path.join(base, 'log');
  const fileOf = (name) => { if (!parseName(name)) throw new Error('파일 이름이 올바르지 않아.'); return path.join(log, ...name.split('/')); };
  // 하위 폴더가 다른 곳을 가리키는 링크로 바뀌어 있으면 쓰지 않는다.
  async function realDir(folder, create) {
    let stat = await retry(() => fs.lstat(folder)).catch(missing);
    if (!stat && create) { await fs.mkdir(folder).catch((e) => { if (e.code !== 'EEXIST') throw e; }); stat = await fs.lstat(folder); }
    if (stat && !stat.isDirectory()) throw new Error('저장소 폴더의 구조가 올바르지 않아.');
    return Boolean(stat);
  }
  async function prepare(name) {
    if (!(await retry(() => fs.stat(root))).isDirectory()) throw new Error('팀 폴더에 연결하지 못했어.');
    for (const folder of [base, log, path.dirname(fileOf(name))]) await realDir(folder, true);
  }
  const statOf = (file) => retry(() => fs.lstat(file)).catch(missing);
  async function readFrom(file, from) {
    const handle = await retry(() => fs.open(file, 'r'));
    try {
      const { size } = await handle.stat();
      const buffer = Buffer.alloc(Math.max(0, size - from));
      let at = 0;
      while (at < buffer.length) { const { bytesRead } = await handle.read(buffer, at, buffer.length - at, from + at); if (!bytesRead) break; at += bytesRead; }
      return buffer.subarray(0, at);
    } finally { await handle.close(); }
  }
  async function write(file, bytes, flags) {
    const handle = await retry(() => fs.open(file, flags));
    try { await handle.writeFile(bytes); await retry(() => handle.sync()); } finally { await handle.close(); }
  }
  async function swap(file, bytes, still = async () => true) { // 임시 파일에 다 쓴 뒤 바꿔치기해서, 읽는 쪽이 반쪽 파일을 보지 않게 한다. still은 바꾸기 직전에 한 번 더 묻는 것
    const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    try {
      await write(temp, bytes, 'wx');
      if (!(await still())) { await fs.rm(temp, { force: true }); return false; }
      await retry(() => fs.rename(temp, file));
      return true;
    } catch (error) { await fs.rm(temp, { force: true }).catch(() => {}); throw error; }
  }

  return {
    id: 'folder', where: root,
    async check() {
      try { return (await retry(() => fs.stat(root))).isDirectory() ? { ok: true } : { ok: false, error: '팀 폴더를 찾지 못했어.' }; } catch { return { ok: false, error: '팀 폴더에 연결하지 못했어. 네트워크와 접근 권한을 확인해 줘.' }; }
    },
    async list({ from = '' } = {}) {
      await fs.stat(root); // 끊긴 폴더를 "빈 저장소"로 착각하지 않게 한다
      if (!(await realDir(base)) || !(await realDir(log))) return [];
      const out = [];
      const authors = (await retry(() => fs.readdir(log, { withFileTypes: true }))).filter((d) => d.isDirectory() && isValidId(d.name));
      await pool(authors, 16, async (d) => {
        for (const file of await retry(() => fs.readdir(path.join(log, d.name))).catch(missing) || []) {
          const name = `${d.name}/${file}`;
          const p = parseName(name);
          if (!p || p.month < from) continue;
          const stat = await statOf(path.join(log, d.name, file));
          if (stat?.isFile()) out.push({ name, size: stat.size, tag: tagOf(stat) });
        }
      });
      return out;
    },
    async read(name, from = 0) { return readFrom(fileOf(name), from); },
    async append(name, bytes, at) {
      await prepare(name);
      const file = fileOf(name);
      return withFileLock(file, retry, async () => {
        const stat = await statOf(file);
        if (stat && !stat.isFile()) throw new Error('저장소 파일이 올바르지 않아.');
        if ((stat?.size || 0) !== at) return { ok: false, moved: true, size: stat?.size || 0 };
        await write(file, bytes, 'a');
        const after = await fs.stat(file);
        return { ok: after.size === at + bytes.length, size: after.size, tag: tagOf(after) };
      });
    },
    async replace(name, bytes, tag) {
      await prepare(name);
      const file = fileOf(name);
      return withFileLock(file, retry, async () => {
        const same = async () => { const stat = await statOf(file); return Boolean(stat) && tagOf(stat) === tag; };
        if (!(await same()) || !(await swap(file, bytes, same))) return { ok: false, moved: true };
        const after = await fs.stat(file);
        return { ok: true, size: after.size, tag: tagOf(after) };
      });
    },
    // 팀 전체가 함께 보는 설정 한 장(ledger.json). 없으면 null.
    async readInfo() {
      const file = path.join(base, 'ledger.json');
      const stat = await statOf(file);
      if (!stat?.isFile() || stat.size > 64 * 1024) return null;
      return (await readFrom(file, 0)).toString('utf8').replace(/^\uFEFF/, '');
    },
    async writeInfo(text) { await fs.stat(root); await realDir(base, true); await swap(path.join(base, 'ledger.json'), Buffer.from(text)); return { ok: true }; }
  };
}
module.exports = { createFolderStorage, retry, missing, pool };
