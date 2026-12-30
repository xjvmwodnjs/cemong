'use strict';
/* 동료 CE몽끼리 주고받는 봉한 쪽지를 맡아 두는 우편함. 길은 POST /mail 하나이고, 무엇을 할지는 do에 적는다(약속: specs/ledger-storage.json의 mail).
   글은 앱이 받는 사람의 열쇠로 봉해서 오므로 서버는 내용을 모른다. 명함은 post/cards, 쪽지는 post/box/<받는 사람>, 꺼져 있을 때 볼 묶음은 post/shelf에 둔다. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { fault, folderOf, idOf, missing, retry, swap, each, TEMP } = require('./store');

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const LETTER = /^([A-Za-z0-9_-]{1,64})\.([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.json$/;
const MAX = { card: 32 * 1024, letter: 64 * 1024, shelf: 1024 * 1024 };
const MOST = 2000; // 한 사람의 칸에 쌓아 두는 쪽지의 수. 고장 난 프로그램이 디스크를 채우지 못하게 한다
const PAGE = 900000; // 명함을 한 번에 돌려주는 바이트. 따옴표가 늘어나도 응답이 2MB를 넘지 않는다
const KEEP_DAYS = 30; // 앱은 2주 지난 쪽지를 스스로 거둔다. 그래도 남은 것(더 쓰지 않는 PC)은 서버가 치운다
const DAY = 86400000;

const idText = (v) => { if (typeof v !== 'string' || !ID.test(v)) throw fault(400, '사람 번호가 올바르지 않음'); return v; };
const letter = (v) => { const m = LETTER.exec(String(v)); if (!m) throw fault(400, '쪽지 이름이 올바르지 않음'); return { from: m[1], file: `${folderOf(m[1])}.${m[2]}.json` }; };
const small = (v, max) => { if (typeof v !== 'string') throw fault(400, '글이 올바르지 않음'); if (Buffer.byteLength(v) > max) throw fault(413, '너무 큼'); return v; };
// 디스크의 이름을 앱이 쓰는 이름으로. 서버가 만들지 않은 파일이면 빈 글
const nameOf = (file) => { const m = /^([a-z0-9_~-]+)\.([0-9a-f-]{36})\.json$/.exec(file); const name = m ? `${idOf(m[1])}.${m[2]}.json` : ''; return LETTER.test(name) && letter(name).file === file ? name : ''; };

function createPost({ dir, inLine, now = () => new Date() }) {
  const base = path.join(dir, 'post');
  const [cards, box, shelf] = ['cards', 'box', 'shelf'].map((n) => path.join(base, n));
  const one = (folder, id) => path.join(folder, `${folderOf(id)}.json`);
  const boxOf = (id) => path.join(box, folderOf(id));
  const list = async (folder) => (await fs.readdir(folder).catch(missing)) || [];
  const take = (file) => retry(() => fs.readFile(file, 'utf8')).catch(missing);
  let swept = 0;

  async function keep(folder, id, text) { // 사람마다 하나인 파일. 빈 글이면 거둔다
    if (!text) { await retry(() => fs.rm(one(folder, id), { force: true })); return; }
    await fs.mkdir(folder, { recursive: true });
    await swap(one(folder, id), Buffer.from(text, 'utf8'));
  }
  async function sweep() { // 하루에 한 번, 오래된 쪽지와 쓰다 만 임시 파일을 치운다
    swept = +now();
    for (const folder of [cards, shelf, ...(await list(box)).map((f) => path.join(box, f))]) {
      const letters = path.dirname(folder) === box;
      await each(await list(folder), async (f) => {
        const file = path.join(folder, f);
        const old = swept - ((await fs.stat(file).catch(() => null))?.mtimeMs ?? swept);
        if (TEMP.test(f) ? old > DAY : letters && old > KEEP_DAYS * DAY) await fs.rm(file, { force: true }).catch(() => {});
      });
      if (letters) await fs.rmdir(folder).catch(() => {}); // 빈 칸만 지워진다
    }
  }
  // writing(id, run): 요청한 사람이 이 번호의 주인인지 보고 한다. owns(id): 주인인지만 본다
  const routes = {
    async cards({ name }) {
      const after = String(name || '');
      const ids = (await list(cards)).map((f) => idOf(f.replace(/\.json$/, ''))).filter((id) => ID.test(id) && id > after).sort((a, b) => (a < b ? -1 : 1));
      const items = [];
      let bytes = 0;
      for (const id of ids) {
        const text = await take(one(cards, id));
        if (!text) continue;
        bytes += Buffer.byteLength(text);
        if (items.length && bytes > PAGE) return { items, next: items.at(-1).id };
        items.push({ id, text });
      }
      return { items };
    },
    card: ({ id, text }, { writing }) => { small(text, MAX.card); return writing(idText(id), async () => { await keep(cards, id, text); return { ok: true }; }); },
    shelf: ({ id, text }, { writing }) => { small(text, MAX.shelf); return writing(idText(id), async () => { await keep(shelf, id, text); return { ok: true }; }); },
    open: async ({ id }) => ({ text: (await take(one(shelf, idText(id)))) || '' }),
    // 보낸 사람 번호는 쪽지 이름에 있다. 남의 이름으로는 넣지 못한다.
    put({ id, name, text }, { writing }) {
      const { from, file } = letter(name);
      idText(id);
      if (!small(text, MAX.letter)) throw fault(400, '빈 쪽지');
      // 세어 보고 넣는 동안에는 이 칸에 한 사람씩. 여럿이 함께 넣어도 상한을 넘지 않는다. 늘 보낸 사람의 줄 → 받는 칸의 줄 차례로 선다
      return writing(from, () => inLine(`box:${folderOf(id)}`, async () => {
        if (!(await fs.stat(one(cards, id)).catch(missing))) throw fault(409, '우편함을 거둔 사람');
        const there = await list(boxOf(id));
        if (there.includes(file)) return { ok: true }; // 답을 못 받아 다시 보낸 것
        if (there.length >= MOST) throw fault(429, '받는 사람의 칸이 가득 참');
        await fs.mkdir(boxOf(id), { recursive: true });
        await swap(path.join(boxOf(id), file), Buffer.from(text, 'utf8'));
        return { ok: true };
      }));
    },
    names: ({ id }, { writing }) => writing(idText(id), async () => ({ items: (await list(boxOf(id))).map(nameOf).filter(Boolean) })),
    read({ id, name }, { writing }) { const { file } = letter(name); return writing(idText(id), async () => ({ text: (await take(path.join(boxOf(id), file))) || '' })); },
    async drop({ id, name }, { owns }) { // 받은 사람이 읽고 치우거나, 보낸 사람이 거둔다
      const { from, file } = letter(name);
      if (!owns(idText(id)) && !owns(from)) throw fault(403, '다른 사람의 쪽지');
      await retry(() => fs.rm(path.join(boxOf(id), file), { force: true }));
      return { ok: true };
    }
  };
  return {
    async run(body, who) {
      if (typeof body.do !== 'string' || !Object.hasOwn(routes, body.do)) throw fault(400, 'do가 올바르지 않음');
      if (+now() - swept > DAY) await sweep().catch(() => {});
      return routes[body.do](body, who);
    }
  };
}
module.exports = { createPost, MAX, MOST, KEEP_DAYS };
