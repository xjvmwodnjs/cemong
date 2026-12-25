'use strict';
// 옛 문서(doc, xls, ppt, hwp)와 아웃룩 메일(msg)이 함께 쓰는 그릇(OLE 복합 문서). 파일 하나 안에 폴더와 파일이 들어 있는 모양이다.
const MAGIC = 'd0cf11e0a1b11ae1';
const NONE = 0xfffffffa; // 이 위로는 빈 자리나 끝을 뜻하는 번호

const isCfb = (b) => b.length > 512 && b.subarray(0, 8).toString('hex') === MAGIC;

function openCfb(b) {
  const size = 1 << b.readUInt16LE(30); const mini = 1 << b.readUInt16LE(32); const cutoff = b.readUInt32LE(56);
  if (![512, 4096].includes(size) || mini !== 64) throw new Error('문서 그릇이 깨졌어.');
  const total = Math.ceil(b.length / size);
  const sector = (n) => { const at = (n + 1) * size; if (at >= b.length) throw new Error('문서 그릇이 깨졌어.'); return b.subarray(at, at + size); };
  // 어느 칸이 어느 칸으로 이어지는지 적은 표
  const places = [];
  for (let i = 0; i < 109; i += 1) { const n = b.readUInt32LE(76 + i * 4); if (n < NONE) places.push(n); }
  for (let n = b.readUInt32LE(68), left = b.readUInt32LE(72); n < NONE && left > 0; left -= 1) {
    const s = sector(n); for (let i = 0; i < size / 4 - 1; i += 1) { const v = s.readUInt32LE(i * 4); if (v < NONE) places.push(v); }
    n = s.readUInt32LE(size - 4);
  }
  if (places.length > total) throw new Error('문서 그릇이 깨졌어.');
  const fat = Buffer.concat(places.map(sector));
  function chain(first, table, take, most) {
    const parts = [];
    for (let n = first; n < NONE; n = n * 4 + 4 <= table.length ? table.readUInt32LE(n * 4) : NONE) { parts.push(take(n)); if (parts.length > most) throw new Error('문서 그릇이 돌고 있어.'); }
    return Buffer.concat(parts);
  }
  const big = (first) => chain(first, fat, sector, total);
  const list = big(b.readUInt32LE(48)); const entries = [];
  for (let at = 0; at + 128 <= list.length; at += 128) {
    const length = list.readUInt16LE(at + 64);
    entries.push({ name: list.toString('utf16le', at, at + Math.max(0, Math.min(64, length) - 2)), type: list[at + 66], left: list.readUInt32LE(at + 68), right: list.readUInt32LE(at + 72), child: list.readUInt32LE(at + 76), first: list.readUInt32LE(at + 116), size: list.readUInt32LE(at + 120) });
  }
  const root = entries[0]; if (!root) throw new Error('문서 그릇이 비어 있어.');
  const miniFat = big(b.readUInt32LE(60)); const small = big(root.first);
  const files = new Map(); const folders = new Set(['']); const seen = new Set();
  const todo = [[root.child, '']];
  while (todo.length) {
    const [i, at] = todo.pop(); const e = entries[i];
    if (!e || seen.has(i) || !e.type) continue;
    seen.add(i); todo.push([e.left, at], [e.right, at]);
    if (e.type === 1) { folders.add(at + e.name); todo.push([e.child, `${at}${e.name}/`]); } else if (e.type === 2) files.set(at + e.name, e);
  }
  function read(name) {
    const e = files.get(name); if (!e) return null;
    const all = e.size < cutoff ? chain(e.first, miniFat, (n) => small.subarray(n * 64, n * 64 + 64), small.length / 64 + 1) : big(e.first);
    return all.subarray(0, e.size);
  }
  return { names: [...files.keys()], folders: [...folders], has: (name) => files.has(name), read };
}
module.exports = { isCfb, openCfb };
