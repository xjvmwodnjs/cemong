'use strict';
// 팀 폴더 대신 사내 저장 서버의 게시판(board)을 선반으로 쓴다. 하는 일은 shelf.js와 같고, 약속은 specs/ledger-storage.json의 board다.
// 전에 받은 목록의 표시(mark)를 함께 보내 그대로면 아무것도 받지 않고, 바뀌었으면 달라진 글만 받는다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { isValidId } = require('./schema');
const { createShelf } = require('./shelf');
const { createView, newestFirst, failure, yieldLoop } = require('./shelf-view');
const { version } = require('../../../package.json');

const MAX_BYTES = 256 * 1024;
const ASK = 200; // 한 번에 묻는 글의 수. 답은 서버가 담을 수 있는 만큼만 온다
const NAME = /^([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{1,64})$/;
const NO_BOARD = '사내 저장소 연결에 팀 게시판(board)이 없어. 서버를 새 판으로 바꾸고 align.cmd apply를 다시 하거나, 설정에서 팀 공유 폴더를 골라 줘.';
const WRONG = '사내 저장소의 팀 게시판이 약속한 모양으로 답하지 않았어.';
const ABOUT_MS = 60000; // 팀 이름과 분류표는 자주 바뀌지 않는다

function createBoardCall(call) {
  return async (what, more = {}) => {
    let r;
    try { r = await call('board', { do: what, shelf: '', name: '', text: '', ...more }); } catch (e) { throw e.status === 404 ? new Error(NO_BOARD) : e; } // 서버가 옛 판이면 그런 길이 없다
    if (r === null || typeof r !== 'object') throw new Error(WRONG);
    return r;
  };
}

function createApiShelf({ call, root, name: shelf, author, parse, index, writeFailed, ttlMs = 0, copyFile = '', clock = () => performance.now() }) {
  const board = createBoardCall(call);
  let known = new Map(); // 이름 → { tag, item, updatedAtMs, searchText }
  let mark = '';
  let last = null;
  let lastAt = -Infinity;
  let scanning = null;
  let edits = 0; // 내가 바꾼 횟수. 바꾸기 전에 받기 시작한 목록을 방금 본 것으로 치지 않는다
  let loaded = copyFile ? null : Promise.resolve();
  let copyTimer = null;
  let writing = Promise.resolve();
  let about = null;

  const record = (tag, item) => ({ tag, item, updatedAtMs: item ? Date.parse(item.updatedAt) || 0 : 0, searchText: item ? index(item) : '' });
  const read = (name, text) => { const [, authorId, id] = NAME.exec(name); return text && Buffer.byteLength(text) <= MAX_BYTES ? parse(text, id, authorId) : null; };

  async function fetchList() {
    const tags = new Map();
    let first = '';
    for (let after = '', n = 0; ; n += 1) {
      const r = await board('list', { shelf, name: after, text: after ? '' : last ? mark : '' });
      if (r.same === true && last) return null;
      if (!Array.isArray(r.items) || typeof r.mark !== 'string' || n > 100) throw new Error(WRONG);
      if (!n) first = r.mark; else if (r.mark !== first) first = ''; // 쪽을 넘기는 사이에 바뀌었다. 다음에 처음부터 다시 받는다
      for (const x of r.items) if (Array.isArray(x) && NAME.test(x[0])) tags.set(x[0], String(x[1]));
      if (!r.next) return { tags, mark: first };
      after = String(r.next);
    }
  }
  async function fetchTexts(names, put) {
    for (let at = 0; at < names.length;) {
      const r = await board('read', { shelf, text: JSON.stringify(names.slice(at, at + ASK)) });
      if (!Array.isArray(r.items) || !r.items.length) throw new Error(WRONG);
      for (const x of r.items) { if (x?.name !== names[at]) throw new Error(WRONG); put(x.name, typeof x.text === 'string' ? x.text : ''); at += 1; } // 물은 차례대로, 담길 만큼만 온다
      await yieldLoop();
    }
  }

  async function scan() {
    const before = edits;
    await load();
    const got = await fetchList();
    if (got) {
      const next = new Map();
      const wanted = [];
      for (const [name, tag] of got.tags) { const old = known.get(name); if (old?.tag === tag) next.set(name, old); else wanted.push(name); }
      // 그 사이에 거둔 글은 빈 글로 온다. 똑같은 글이 되살아나면 목록의 표시도 같아지므로, 이번 표시는 믿지 않고 다음에 다시 받는다
      await fetchTexts(wanted, (name, text) => { if (text) next.set(name, record(got.tags.get(name), read(name, text))); else got.mark = ''; });
      const records = [...next.values()].filter((x) => x.item).sort(newestFirst);
      known = next;
      mark = got.mark;
      last = { ok: true, broken: next.size - records.length, records };
      keepCopy();
    }
    lastAt = before === edits ? clock() : -Infinity;
    return last;
  }
  // 끊겼을 때는 받아 둔 것을 버리지 않는다. 다시 이어지면 바뀐 것만 받는다.
  const lost = (e) => { lastAt = -Infinity; return { ok: false, broken: 0, records: [], error: e.message || WRONG }; };
  function snapshot() {
    if (ttlMs > 0 && last && clock() - lastAt < ttlMs) return Promise.resolve(last);
    scanning ||= scan().catch(lost).finally(() => { scanning = null; });
    return scanning;
  }

  // 사본에는 우리가 읽어서 확인한 글만 담는다. 앱 버전이나 저장소가 다르면 쓰지 않는다.
  function load() {
    loaded ||= (async () => {
      try {
        const saved = JSON.parse(await fs.readFile(copyFile, 'utf8'));
        if (saved.version === version && saved.root === root) for (const [name, tag, item] of saved.items) known.set(name, record(tag, item));
      } catch { known.clear(); /* 사본이 없거나 깨졌으면 서버에서 새로 받는다 */ }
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
      await fs.mkdir(path.dirname(copyFile), { recursive: true });
      await fs.writeFile(temp, JSON.stringify({ version, root, items: [...known].filter(([, x]) => x.item).map(([name, x]) => [name, x.tag, x.item]) }));
      await fs.rename(temp, copyFile);
    } catch { await fs.rm(temp, { force: true }).catch(() => {}); }
  }

  const nameOf = (id) => `${author.id}/${id}`;
  const one = async (id) => { let text = ''; await fetchTexts([nameOf(id)], (_n, t) => { text = t; }); return text; };
  const forget = () => { edits += 1; lastAt = -Infinity; };
  const view = createView({ snapshot, writeFailed });
  return {
    ...view, root, snapshot,
    // 이하는 폴더 선반과 같은 이름으로 같은 일을 한다. 본인 것인지는 서버도 로그인으로 확인한다.
    ownDir: async () => (isValidId(author?.id) ? author.id : null),
    async own(id) {
      if (!isValidId(id) || !isValidId(author?.id)) return null;
      const text = await one(id);
      const item = text && parse(text, id, author.id);
      return item ? { folder: author.id, item } : null;
    },
    exists: async (_folder, id) => Boolean(await one(id)),
    async save(_folder, item, tooBig) {
      const text = `${JSON.stringify(item, null, 2)}\n`;
      if (Buffer.byteLength(text) > MAX_BYTES) return failure(tooBig);
      try { await board('put', { shelf, name: nameOf(item.id), text }); } catch (e) { return failure(e.status === 403 ? `${writeFailed} (${e.message})` : e.message || writeFailed); } finally { forget(); }
      return await one(item.id) === text ? { ok: true, verified: true } : failure(writeFailed);
    },
    async remove({ item }) {
      try { await board('drop', { shelf, name: nameOf(item.id) }); } finally { forget(); }
      return !(await one(item.id));
    },
    // 서버 담당이 둔 팀 이름과 분류표(team.json의 글)
    async team() {
      if (!about || clock() - about.at > ABOUT_MS) about = { at: clock(), text: String((await board('about')).team || '') };
      return about.text;
    },
    async drop() { clearTimeout(copyTimer); copyTimer = null; await writing; if (copyFile) await fs.rm(copyFile, { force: true }).catch(() => {}); },
    idle: async () => { await scanning; }
  };
}
// 설정이 가리키는 자리의 선반. call이 있으면 저장 서버, 없으면 팀 폴더
const openShelf = (o) => (o.call ? createApiShelf(o) : createShelf(o));
module.exports = { openShelf, createBoardCall, NO_BOARD };
