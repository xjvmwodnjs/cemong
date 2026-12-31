'use strict';
/* 팀 게시판: 이슈와 팀 지식을 팀 폴더 대신 서버에 둔다. 길은 POST /board 하나이고, 무엇을 할지는 do에 적는다(약속: specs/ledger-storage.json의 board).
   디스크의 모양은 팀 공유 폴더와 같다: issues/<사람>/<번호>.json, knowledge/<사람>/<번호>.json, team.json, releases/. 뒤의 둘은 서버 담당이 둔다(releases는 release.cmd가 만든다). */
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fault, folderOf, idOf, missing, retry, swap, each, TEMP } = require('./store');

const SHELVES = ['issues', 'knowledge'];
const NAME = /^([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{1,64})$/;
const ITEM_MAX = 256 * 1024;
const MOST = 5000; // 한 사람이 한 선반에 올려 두는 수
const PER_PAGE = 5000; // 이름과 지문만 주므로 한 번에 많이 준다
const ASK = 500; // 한 번에 달라고 할 수 있는 글의 수
const PAGE = 900000;
const PART = 700000; // 새 판의 파일을 한 번에 주는 바이트. base64로 늘어나도 응답이 2MB를 넘지 않는다
const RESCAN = 5 * 60000; // 서버 담당이 폴더에서 직접 지우거나 되돌린 것도 이 안에는 보인다
const sha = (v, n) => createHash('sha256').update(v).digest('hex').slice(0, n);

const shelfOf = (v) => { if (!SHELVES.includes(v)) throw fault(400, '선반 이름이 올바르지 않음'); return v; };
const nameOf = (v) => { const m = NAME.exec(String(v)); if (!m) throw fault(400, '글 이름이 올바르지 않음'); return { owner: m[1], id: m[2] }; };
// 서버가 만들 수 없는 이름의 폴더와 파일은 보지 않는다
const known = (disk) => { const id = idOf(disk); return /^[A-Za-z0-9_-]{1,64}$/.test(id) && folderOf(id) === disk ? id : ''; };

function createBoard({ dir, clock = () => performance.now() }) {
  const seen = new Map(SHELVES.map((s) => [s, { at: -Infinity, turn: 0, list: null, files: new Map(), busy: null, busyTurn: -1 }]));
  const fileOf = (shelf, { owner, id }) => path.join(dir, shelf, folderOf(owner), `${folderOf(id)}.json`);
  const take = (file) => retry(() => fs.readFile(file, 'utf8')).catch(missing);

  async function scan(shelf, s) {
    const [turn, base] = [s.turn, path.join(dir, shelf)];
    const people = ((await fs.readdir(base, { withFileTypes: true }).catch(missing)) || []).filter((d) => d.isDirectory() && known(d.name));
    const all = (await each(people, async (d) => ((await fs.readdir(path.join(base, d.name)).catch(missing)) || [])
      .filter((f) => f.endsWith('.json') && known(f.slice(0, -5))).map((f) => ({ name: `${known(d.name)}/${known(f.slice(0, -5))}`, file: path.join(base, d.name, f) })))).flat();
    const files = new Map();
    await each(all, async ({ name, file }) => {
      const stat = await fs.lstat(file).catch(missing);
      if (!stat?.isFile() || stat.size > ITEM_MAX) return;
      const old = s.files.get(name);
      const mark = `${stat.mtimeMs}-${stat.size}-${stat.ino}`;
      const tag = old?.mark === mark ? old.tag : sha((await fs.readFile(file).catch(missing)) || '', 16);
      files.set(name, { mark, tag });
    });
    const list = [...files].map(([name, f]) => [name, f.tag]).sort(([a], [b]) => (a < b ? -1 : 1));
    s.files = files;
    s.list = { items: list, mark: sha(list.map((x) => x.join(' ')).join('\n'), 32) };
    s.at = turn === s.turn ? clock() : -Infinity; // 살피는 사이에 바뀌었으면 다음에 다시 본다
    return s.list;
  }
  // 같은 때 여럿이 물어도 한 번만 살핀다. 살피는 사이에 바뀐 것이 있으면 뒤에 온 사람은 새로 살핀다.
  function listing(shelf) {
    const s = seen.get(shelf);
    if (s.list && clock() - s.at < RESCAN) return s.list;
    if (s.busy && s.busyTurn === s.turn) return s.busy;
    const run = (s.busy || Promise.resolve()).catch(() => {}).then(() => scan(shelf, s));
    [s.busy, s.busyTurn] = [run, s.turn];
    run.catch(() => {}).finally(() => { if (s.busy === run) s.busy = null; });
    return run;
  }
  const touched = (shelf) => { const s = seen.get(shelf); s.turn += 1; s.at = -Infinity; };

  const routes = {
    // text에 전에 받은 mark를 적어 보내면, 그대로일 때 목록 대신 same만 준다
    async list({ shelf, name, text }) {
      const { items, mark } = await listing(shelfOf(shelf));
      if (!name && text && text === mark) return { mark, same: true };
      const start = name ? items.findIndex(([n]) => n > name) : 0;
      const mine = start < 0 ? [] : items.slice(start, start + PER_PAGE);
      return { mark, items: mine, ...(start >= 0 && start + PER_PAGE < items.length ? { next: mine.at(-1)[0] } : {}) };
    },
    // text는 이름 목록(JSON). 앞에서부터 한 번에 담길 만큼만 주므로 나머지는 다시 묻는다. 없는 글은 빈 글로 준다
    async read({ shelf, text }) {
      shelfOf(shelf);
      let names;
      try { names = JSON.parse(text); } catch { names = null; }
      if (!Array.isArray(names) || !names.length || names.length > ASK) throw fault(400, '이름 목록이 올바르지 않음');
      const files = names.map((n) => ({ name: n, file: fileOf(shelf, nameOf(n)) }));
      const items = [];
      let bytes = 0;
      for (let i = 0; i < files.length; i += 16) {
        for (const x of await each(files.slice(i, i + 16), async ({ name, file }) => ({ name, text: (await take(file)) || '' }))) {
          bytes += Buffer.byteLength(x.text);
          if (items.length && bytes > PAGE) return { items };
          items.push(x);
        }
      }
      return { items };
    },
    put({ shelf, name, text }, { writing }) {
      const at = nameOf(name);
      shelfOf(shelf);
      if (typeof text !== 'string' || !text) throw fault(400, '글이 올바르지 않음');
      if (Buffer.byteLength(text) > ITEM_MAX) throw fault(413, '너무 큼');
      return writing(at.owner, async () => {
        const file = fileOf(shelf, at);
        const there = (await fs.readdir(path.dirname(file)).catch(missing)) || [];
        if (there.length >= MOST && !there.includes(path.basename(file))) throw fault(409, '올려 둔 글이 너무 많음');
        await fs.mkdir(path.dirname(file), { recursive: true });
        try { await swap(file, Buffer.from(text, 'utf8')); } finally { touched(shelf); }
        return { ok: true };
      });
    },
    drop({ shelf, name }, { writing }) {
      const at = nameOf(name);
      shelfOf(shelf);
      return writing(at.owner, async () => { try { await retry(() => fs.rm(fileOf(shelf, at), { force: true })); } finally { touched(shelf); } return { ok: true }; });
    },
    // 서버 담당이 손으로 둔 팀 이름·분류표와 새 버전 소식
    async about() {
      const read = async (...at) => { const text = await take(path.join(dir, ...at)); return text && Buffer.byteLength(text) <= ITEM_MAX ? text.replace(/^\uFEFF/, '') : ''; };
      return { team: await read('team.json'), release: await read('releases', 'latest.json') };
    },
    // 새 판의 파일을 text 바이트부터 한 조각. name은 지문이다. 없는 파일은 size 0으로 답한다. 누가 받았는지는 적지 않는다
    async part({ name, text }) {
      if (typeof name !== 'string' || !/^[0-9a-f]{64}$/.test(name)) throw fault(400, '파일 이름이 올바르지 않음');
      if (typeof text !== 'string' || !/^\d{1,12}$/.test(text)) throw fault(400, '숫자가 올바르지 않음');
      const file = await retry(() => fs.open(path.join(dir, 'releases', 'files', `${name}.gz`), 'r')).catch(missing);
      if (!file) return { size: 0, data: '' };
      try {
        const [{ size }, at] = [await file.stat(), Number(text)];
        const buf = Buffer.alloc(Math.min(PART, Math.max(0, size - at)));
        const n = buf.length ? (await file.read(buf, 0, buf.length, at)).bytesRead : 0;
        return { size, data: buf.toString('base64', 0, n) };
      } finally { await file.close(); }
    }
  };
  return {
    async run(body, who) {
      if (typeof body.do !== 'string' || !Object.hasOwn(routes, body.do)) throw fault(400, 'do가 올바르지 않음');
      return routes[body.do](body, who);
    },
    async tidy() { // 켤 때 쓰다 만 임시 파일을 치운다
      for (const shelf of SHELVES) for (const p of (await fs.readdir(path.join(dir, shelf)).catch(missing)) || []) for (const f of await fs.readdir(path.join(dir, shelf, p)).catch(() => [])) if (TEMP.test(f)) await fs.rm(path.join(dir, shelf, p, f), { force: true }).catch(() => {});
    }
  };
}
// 팀 공유 폴더의 이슈와 팀 지식을 모은다. 폴더 이름이 사람 번호, 파일 이름이 글 번호다. 앱이 읽지 못할 만큼 큰 파일은 뺀다
async function gather(from) {
  const out = [];
  for (const shelf of SHELVES) {
    for (const d of (await fs.readdir(path.join(from, shelf), { withFileTypes: true }).catch(missing)) || []) {
      for (const f of d.isDirectory() ? await fs.readdir(path.join(from, shelf, d.name)) : []) {
        if (!f.endsWith('.json') || !NAME.test(`${d.name}/${f.slice(0, -5)}`)) continue;
        const bytes = await fs.readFile(path.join(from, shelf, d.name, f));
        if (bytes.length && bytes.length <= ITEM_MAX) out.push({ at: [shelf, folderOf(d.name), `${folderOf(f.slice(0, -5))}.json`], bytes });
      }
    }
  }
  for (const at of [['team.json'], ['releases', 'latest.json']]) {
    const bytes = await fs.readFile(path.join(from, ...at)).catch(missing);
    if (at[0] === 'releases' && bytes?.includes('"sealed"')) continue; // release.cmd가 내보낸 것은 파일과 한 벌이다. 옮긴 뒤 새 자리로 다시 내보낸다
    if (bytes?.length && bytes.length <= ITEM_MAX) out.push({ at, bytes });
  }
  return out;
}
const OURS = [...SHELVES.map((s) => [s]), ['team.json'], ['releases', 'latest.json']];
const isEmpty = async (dir) => { for (const at of OURS.slice(0, 2)) if (((await fs.readdir(path.join(dir, ...at)).catch(missing)) || []).length) return false; return true; };
async function place(dir, items) {
  await each(items, async ({ at, bytes }) => { const file = path.join(dir, ...at); await fs.mkdir(path.dirname(file), { recursive: true }); await swap(file, bytes); });
}
const clear = async (dir) => { for (const at of OURS) await retry(() => fs.rm(path.join(dir, ...at), { recursive: true, force: true })); };
module.exports = { createBoard, gather, isEmpty, place, clear, SHELVES, ITEM_MAX, NAME };
