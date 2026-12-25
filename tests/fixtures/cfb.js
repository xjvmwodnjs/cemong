'use strict';
// 옛 문서 그릇(OLE 복합 문서)을 메모리에서 만든다. { 'WordDocument': 바이트, '폴더/파일': 바이트 }
const SIZE = 512; const END = 0xfffffffe; const FREE = 0xffffffff;

function cfb(files) {
  const nodes = [{ name: 'Root Entry', type: 5, kids: [] }];
  const folder = (at) => { if (!at) return nodes[0]; const cut = at.lastIndexOf('/'); const up = folder(at.slice(0, Math.max(0, cut))); const name = at.slice(cut + 1); let own = up.kids.find((n) => n.name === name); if (!own) { own = { name, type: 1, kids: [] }; up.kids.push(own); nodes.push(own); } return own; };
  for (const [name, value] of Object.entries(files)) { const cut = name.lastIndexOf('/'); const node = { name: name.slice(cut + 1), type: 2, kids: [], data: Buffer.from(value) }; folder(name.slice(0, Math.max(0, cut))).kids.push(node); nodes.push(node); }
  const fat = []; const body = [];
  const put = (data) => { if (!data.length) return END; const first = fat.length; const n = Math.ceil(data.length / SIZE); for (let i = 0; i < n; i += 1) { fat.push(i === n - 1 ? END : first + i + 1); body.push(Buffer.concat([data.subarray(i * SIZE, i * SIZE + SIZE)], SIZE)); } return first; };
  for (const n of nodes) n.first = n.data ? put(n.data) : END;
  const list = Buffer.alloc(Math.ceil(nodes.length / 4) * SIZE);
  const next = new Map(); for (const n of nodes) n.kids.forEach((k, i) => next.set(k, n.kids[i + 1]));
  nodes.forEach((n, i) => {
    const at = i * 128; const id = (x) => (x ? nodes.indexOf(x) : FREE);
    list.write(n.name, at, 'utf16le'); list.writeUInt16LE(n.name.length * 2 + 2, at + 64); list[at + 66] = n.type;
    list.writeUInt32LE(FREE, at + 68); list.writeUInt32LE(id(next.get(n)), at + 72); list.writeUInt32LE(id(n.kids[0]), at + 76);
    list.writeUInt32LE(n.first, at + 116); list.writeUInt32LE(n.data?.length || 0, at + 120);
  });
  const listAt = put(list); let tables = 1; while (tables * 128 < fat.length + tables) tables += 1;
  const fatAt = fat.length; for (let i = 0; i < tables; i += 1) fat.push(0xfffffffd);
  const table = Buffer.alloc(tables * SIZE, 0xff); fat.forEach((v, i) => table.writeUInt32LE(v, i * 4));
  const head = Buffer.alloc(SIZE, 0xff); head.fill(0, 0, 76); head.write('d0cf11e0a1b11ae1', 'hex');
  head.writeUInt16LE(3, 26); head.writeUInt16LE(0xfffe, 28); head.writeUInt16LE(9, 30); head.writeUInt16LE(6, 32); head.writeUInt32LE(tables, 44);
  head.writeUInt32LE(listAt, 48); head.writeUInt32LE(0, 56); head.writeUInt32LE(END, 60); head.writeUInt32LE(END, 68); // 작은 파일 칸은 쓰지 않는다
  for (let i = 0; i < tables; i += 1) head.writeUInt32LE(fatAt + i, 76 + i * 4);
  return Buffer.concat([head, ...body, table]);
}
module.exports = { cfb };
