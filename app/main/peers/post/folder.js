'use strict';
// 공유 폴더를 우편함으로 쓴다. 약속은 post/index.js. 명함은 peers\cards, 쪽지는 peers\box\<받는 사람> 아래에 하나씩, 맡겨 둔 묶음은 peers\shelf에 둔다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { retry, missing, pool } = require('../../ledger/storage/folder');

function createFolderPost({ dir, limits }) {
  const root = path.resolve(dir);
  const base = path.join(root, 'peers');
  const cardDir = path.join(base, 'cards');
  const boxDir = path.join(base, 'box');
  const shelfDir = path.join(base, 'shelf');
  const seen = new Map(); // 명함은 바뀐 것만 다시 읽는다

  async function realDir(folder, create = false) { // 다른 곳을 가리키는 링크로 바뀐 폴더는 쓰지 않는다
    let stat = await retry(() => fs.lstat(folder)).catch(missing);
    if (!stat && create) { await fs.mkdir(folder).catch((e) => { if (e.code !== 'EEXIST') throw e; }); stat = await fs.lstat(folder); }
    if (stat && !stat.isDirectory()) throw new Error('팀 폴더 속 우편함의 구조가 올바르지 않아.');
    return Boolean(stat);
  }
  async function here() { if (!(await retry(() => fs.stat(root)).catch(missing))?.isDirectory()) throw new Error('팀 폴더에 연결하지 못했어.'); }
  async function ready(...folders) { await here(); for (const f of [base, ...folders]) await realDir(f, true); }
  async function take(file, max) {
    const stat = await retry(() => fs.lstat(file)).catch(missing);
    if (!stat?.isFile() || stat.size > max) return null;
    return retry(() => fs.readFile(file, 'utf8')).catch(missing);
  }
  // 임시 파일에 다 쓴 뒤 이름을 바꿔, 받는 쪽이 반쪽 쪽지를 보지 않게 한다.
  async function swap(file, text, still = () => true) {
    const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    let put = false;
    try { await retry(() => fs.writeFile(temp, text, { encoding: 'utf8', flag: 'wx' })); await retry(async () => { put = still(); if (put) await fs.rename(temp, file); }); } catch (e) { await fs.rm(temp, { force: true }).catch(() => {}); throw e; }
    if (!put) { await fs.rm(temp, { force: true }).catch(() => {}); return 'later'; }
    if ((await retry(() => fs.stat(file)).catch(missing))?.size === 0) throw new Error('우편함에 적지 못했어.');
    return true;
  }
  async function keep(folder, id, text) { // 사람마다 하나인 파일. 빈 글이면 거둔다
    const file = path.join(folder, `${id}.json`);
    if (!text) { await here(); await retry(() => fs.rm(file, { force: true })); return; }
    await ready(folder);
    await swap(file, text);
  }
  return {
    id: 'folder', where: root,
    async check() { try { await here(); return { ok: true }; } catch { return { ok: false, error: '팀 폴더에 연결하지 못했어. 네트워크와 접근 권한을 확인해 줘.' }; } },
    async cards() {
      await here();
      if (!(await realDir(base)) || !(await realDir(cardDir))) return [];
      const files = (await retry(() => fs.readdir(cardDir, { withFileTypes: true }))).filter((f) => f.isFile() && /^[A-Za-z0-9_-]{1,64}\.json$/.test(f.name));
      const out = [];
      await pool(files, 16, async ({ name }) => {
        const file = path.join(cardDir, name);
        const stat = await retry(() => fs.lstat(file)).catch(missing);
        if (!stat?.isFile()) return;
        const mark = `${stat.mtimeMs}-${stat.size}`;
        if (seen.get(name)?.mark !== mark) seen.set(name, { mark, text: await take(file, limits.card) });
        const { text } = seen.get(name);
        if (text) out.push({ id: name.slice(0, -5), text });
      });
      return out;
    },
    putCard: (id, text) => keep(cardDir, id, text),
    putShelf: (id, text) => keep(shelfDir, id, text),
    shelf: (id) => take(path.join(shelfDir, `${id}.json`), limits.shelf),
    async put(to, name, text, still) {
      await ready(boxDir);
      if (!(await retry(() => fs.lstat(path.join(cardDir, `${to}.json`))).catch(missing))) return false;
      await realDir(path.join(boxDir, to), true);
      const file = path.join(boxDir, to, name);
      return (await retry(() => fs.lstat(file)).catch(missing)) ? true : swap(file, text, still);
    },
    async names(id) {
      await here();
      for (const f of [base, boxDir, path.join(boxDir, id)]) if (!(await realDir(f))) return [];
      return (await retry(() => fs.readdir(path.join(boxDir, id))).catch(missing) || []).filter((n) => !n.startsWith('.'));
    },
    read: (id, name) => take(path.join(boxDir, id, name), limits.letter),
    drop: async (id, name) => { await retry(() => fs.rm(path.join(boxDir, id, name), { force: true })); }
  };
}
module.exports = { createFolderPost };
