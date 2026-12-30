'use strict';
// 과제 장부를 디스크에 둔다. 약속은 specs/ledger-storage.json. 파일마다 한 줄로 세워 "크기 확인과 붙이기"가 갈라지지 않게 한다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const NAME = /^([A-Za-z0-9_-]{1,64})\/(\d{4}-(?:0[1-9]|1[0-2]))\.jsonl$/;
const OWNED = ['log', 'issues', 'knowledge']; // 사람마다 폴더가 있는 곳
const TEMP = /^\.[0-9a-f-]{36}\.tmp$/;
const FILE_MAX = 8 * 1024 * 1024; // 한 사람의 한 달치. 내용을 지울 때는 파일을 통째로 주고받으므로 한 요청에 담길 만큼만 쌓는다
const tagOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 32);
const missing = (e) => { if (e.code === 'ENOENT') return null; throw e; };
const fault = (status, message, more) => Object.assign(new Error(message), { status, more });
// Windows는 폴더 이름의 대소문자를 가리지 않고 con 같은 이름을 쓸 수 없다. 그대로 두면 ABC라는 번호로 abc의 파일에 쓸 수 있다.
const folderOf = (id) => { const s = id.replace(/[A-Z]/g, (c) => `~${c.toLowerCase()}`); return /^(con|prn|aux|nul|com\d|lpt\d)$/.test(s) ? `${s}~` : s; };
const idOf = (folder) => folder.replace(/~$/, '').replace(/~([a-z])/g, (_, c) => c.toUpperCase());
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE']);
// 파일이 많을 때 여럿을 함께 살핀다. 하나씩 하면 백신이 살피는 시간이 파일 수만큼 쌓인다.
async function each(list, run, wide = 16) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(wide, list.length) }, async () => { while (next < list.length) { const i = next; next += 1; out[i] = await run(list[i]); } }));
  return out;
}
async function retry(run) { // 백신이나 백업 프로그램이 잠깐 잡고 있을 때
  for (let n = 0; ; n += 1) { try { return await run(); } catch (e) { if (n === 4 || !BUSY.has(e.code)) throw e; await new Promise((r) => { setTimeout(r, 40 * (n + 1)); }); } }
}
async function sync(folder) { // 새 이름이 디스크에 남게 한다. Windows는 폴더를 이렇게 열 수 없어 넘어간다
  try { const h = await fs.open(folder, 'r'); try { await h.sync(); } finally { await h.close(); } } catch { /* 지원하지 않는 곳 */ }
}
async function swap(file, bytes) {
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    const h = await fs.open(temp, 'wx');
    try { await h.writeFile(bytes); await h.sync(); } finally { await h.close(); }
    await retry(() => fs.rename(temp, file));
    await sync(path.dirname(file));
  } catch (e) { await fs.rm(temp, { force: true }).catch(() => {}); throw e; }
}

function createStore({ dir, perPage = 1000 }) {
  const log = path.join(dir, 'log');
  const infoFile = path.join(dir, 'info.json');
  const queues = new Map();
  const known = new Map(); // 이름 → { mtime, size, tag }. 바뀌지 않은 파일은 다시 읽지 않는다
  const fileOf = (name) => { if (!NAME.test(String(name))) throw fault(400, '파일 이름이 올바르지 않음'); const [id, file] = name.split('/'); return path.join(log, folderOf(id), file); };

  // 같은 이름의 일은 하나씩 한다. 앞의 일이 실패해도 뒤의 일은 이어진다.
  function inLine(name, run) {
    const before = queues.get(name) || Promise.resolve();
    const mine = before.catch(() => {}).then(run);
    const tail = mine.catch(() => {}).finally(() => { if (queues.get(name) === tail) queues.delete(name); });
    queues.set(name, tail);
    return mine;
  }

  async function describe(name) {
    const file = fileOf(name);
    const stat = await fs.lstat(file).catch(missing);
    if (!stat) { known.delete(name); return null; }
    if (!stat.isFile()) throw fault(500, '저장 폴더의 구조가 올바르지 않음');
    const old = known.get(name);
    if (old && old.mtime === stat.mtimeMs && old.size === stat.size) return old;
    const now = { mtime: stat.mtimeMs, size: stat.size, tag: tagOf(await fs.readFile(file)) };
    known.set(name, now);
    return now;
  }

  return {
    dir, inLine,
    // 쓰다 만 임시 파일을 치우고, 쓸 수 있는 곳인지 확인한다.
    async open() {
      await fs.mkdir(log, { recursive: true });
      for (const folder of [dir, ...(await fs.readdir(log, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => path.join(log, d.name))]) {
        for (const f of await fs.readdir(folder)) if (TEMP.test(f)) await retry(() => fs.rm(path.join(folder, f), { force: true })).catch(() => {}); // 못 치워도 켜는 데는 지장이 없다
      }
      const probe = path.join(dir, `.${randomUUID()}.tmp`);
      await fs.writeFile(probe, 'ok');
      await fs.rm(probe);
    },
    async list({ from = '', page = '' }) {
      const folders = (await fs.readdir(log, { withFileTypes: true })).filter((d) => d.isDirectory() && folderOf(idOf(d.name)) === d.name); // 서버가 만들지 않은 폴더는 뺀다
      const names = (await each(folders, async (d) => (await fs.readdir(path.join(log, d.name)).catch(missing) || []).map((f) => NAME.exec(`${idOf(d.name)}/${f}`)).filter((m) => m && m[2] >= from).map((m) => m[0]))).flat();
      names.sort((a, b) => (a < b ? -1 : 1));
      // 쪽 표시는 번호가 아니라 마지막으로 준 이름이다. 읽는 사이에 파일이 늘어도 빠지지 않는다.
      const start = page ? names.findIndex((n) => n > page) : 0;
      const mine = start < 0 ? [] : names.slice(start, start + perPage);
      const items = (await each(mine, async (name) => { const d = await inLine(name, () => describe(name)); return d && { name, size: d.size, tag: d.tag }; })).filter(Boolean);
      return { items, ...(start >= 0 && start + perPage < names.length ? { next: mine.at(-1) } : {}) };
    },
    read: (name, from, limit) => inLine(name, async () => {
      const d = await describe(name);
      if (!d) throw fault(404, '없는 파일');
      const size = Math.max(0, Math.min(limit, d.size - from));
      const h = await fs.open(fileOf(name), 'r');
      try {
        const buffer = Buffer.alloc(size + 1); // 한 바이트 더 읽어 글자 가운데서 잘리는지 본다
        const { bytesRead } = await h.read(buffer, 0, size + 1, from);
        let end = Math.min(size, bytesRead);
        while (end > 0 && end < bytesRead && (buffer[end] & 0xc0) === 0x80) end -= 1;
        return { text: buffer.toString('utf8', 0, end), size: d.size, tag: d.tag }; // tag로 나눠 읽는 사이에 바뀐 것을 알아본다
      } finally { await h.close(); }
    }),
    append: (name, at, text) => inLine(name, async () => {
      const file = fileOf(name);
      const size = (await describe(name))?.size || 0;
      if (size !== at) throw fault(409, '크기가 다름', { size });
      const bytes = Buffer.from(text, 'utf8');
      if (size + bytes.length > FILE_MAX) throw fault(413, '한 달치 파일이 너무 큼');
      const before = at ? await fs.readFile(file) : Buffer.alloc(0);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const h = await retry(() => fs.open(file, 'a'));
      known.delete(name);
      try {
        try { await h.writeFile(bytes); await h.sync(); } catch (e) { await h.truncate(at).catch(() => {}); throw e; } // 디스크가 차서 반만 적혔으면 되돌린다
      } finally { await h.close(); }
      if (!at) await sync(path.dirname(file));
      return { size: at + bytes.length, tag: tagOf(Buffer.concat([before, bytes])) }; // 이미 적었으니 다시 읽다가 실패해 오류로 답하는 일이 없게 가진 것으로 셈한다
    }),
    replace: (name, tag, text) => inLine(name, async () => {
      const now = await describe(name);
      if (!now || now.tag !== tag) throw fault(409, 'tag가 다름');
      const bytes = Buffer.from(text, 'utf8');
      known.delete(name);
      await swap(fileOf(name), bytes); // 예전 내용은 어디에도 남기지 않는다
      return { size: bytes.length, tag: tagOf(bytes) };
    }),
    drop: (name) => inLine(name, async () => { known.delete(name); await retry(() => fs.rm(fileOf(name), { force: true })); }),
    // 이 사람 번호에 내용이 하나라도 있는지. 팀 게시판에 올린 글도 친다
    async holds(id) {
      for (const base of OWNED) {
        const folder = path.join(dir, base, folderOf(id));
        for (const f of await fs.readdir(folder).catch(missing) || []) if ((await fs.stat(path.join(folder, f)).catch(missing))?.size) return true;
      }
      return false;
    },
    // 내용이 있는 사람 번호 모두
    async owners() {
      const ids = new Set();
      for (const base of OWNED) for (const d of (await fs.readdir(path.join(dir, base)).catch(missing)) || []) { const id = idOf(d); if (folderOf(id) === d && !ids.has(id) && await this.holds(id)) ids.add(id); }
      return ids;
    },
    async *all() { let page = ''; do { const r = await this.list({ page }); yield* r.items; page = r.next || ''; } while (page); },
    readInfo: () => inLine('info', async () => (await fs.readFile(infoFile, 'utf8').catch(missing)) || ''),
    writeInfo: (text) => inLine('info', () => swap(infoFile, Buffer.from(text, 'utf8')))
  };
}
module.exports = { createStore, NAME, FILE_MAX, TEMP, fault, folderOf, idOf, missing, retry, swap, each };
